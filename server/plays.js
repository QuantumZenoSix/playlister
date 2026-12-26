/**
 * What you've listened to in Playlister: data/plays.csv, one row per play (a track heard for at
 * least half a minute, or half of a shorter one), for Stats. It sits beside the library, not in
 * it: it only ever grows, so new plays are appended rather than rewriting the file, and loading the
 * library never has to read it.
 *
 * The page sends each play when it ends (and again after a crash or a closed tab, from what it kept
 * in the browser), so the same play can arrive twice: plays have ids, and a later copy only counts
 * if it heard more of the track. The track's title, artist, album and playlist are kept with each
 * play, so history outlives tracks you delete (and a Start over).
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseCsv, stringifyCsv } from './csv.js';
import { HttpError, fileSig, isObject, writeAtomic } from './util.js';

export const PLAY_COLUMNS = ['id', 'played_at', 'seconds', 'source', 'track_id', 'title', 'artist', 'album', 'playlist_id', 'playlist'];
const SOURCES = new Set(['spotify', 'youtube', 'bandcamp', 'soundcloud', 'local']);
const DAY = 86_400_000;

/** Plays from CSV text: { id → play }, the longest copy of each. */
export function parsePlays(text) {
  const [header, ...rows] = parseCsv(text);
  const out = new Map();
  if (!header) return out;
  const col = Object.fromEntries(header.map((h, i) => [h.trim(), i]));
  for (const r of rows) {
    const get = (k) => (col[k] == null ? '' : (r[col[k]] ?? ''));
    const p = clean({ id: get('id'), played_at: get('played_at'), seconds: get('seconds'), source: get('source'), track_id: get('track_id'), title: get('title'), artist: get('artist'), album: get('album'), playlist_id: get('playlist_id'), playlist: get('playlist') });
    if (p && !(out.get(p.id)?.seconds >= p.seconds)) out.set(p.id, p);
  }
  return out;
}

const text = (v, max = 300) => String(v ?? '').trim().slice(0, max);

/** A valid play (or null): { id, played_at (ISO), at (ms), seconds, source, track_id, title, … }. */
export function clean(p) {
  if (!isObject(p)) return null;
  const id = text(p.id, 64);
  const at = Date.parse(p.played_at);
  const seconds = Math.round(Number(p.seconds));
  if (!/^[\w-]{6,64}$/.test(id) || !Number.isFinite(at) || at > Date.now() + DAY || !(seconds > 0 && seconds <= 86_400)) return null;
  return {
    id,
    played_at: new Date(at).toISOString(),
    at,
    seconds,
    source: SOURCES.has(p.source) ? p.source : '',
    track_id: text(p.track_id, 64),
    title: text(p.title),
    artist: text(p.artist),
    album: text(p.album),
    playlist_id: text(p.playlist_id, 64),
    playlist: text(p.playlist),
  };
}

const line = (p) => stringifyCsv([PLAY_COLUMNS.map((c) => p[c])]);

export function createPlays(dataDir) {
  const file = path.join(dataDir, 'plays.csv');
  let cache = null; // { sig, plays: Map, lines }
  let queue = Promise.resolve();

  async function load() {
    const sig = await fileSig(file);
    if (cache?.sig !== sig) {
      const raw = sig ? await fsp.readFile(file, 'utf8') : '';
      const plays = parsePlays(raw);
      cache = { sig, plays, lines: Math.max(0, raw.split('\n').length - 2), sorted: null };
    }
    return cache;
  }

  /** Every play, oldest first (kept until the plays change: don't change it). */
  async function all() {
    const current = await load();
    return (current.sorted ??= [...current.plays.values()].sort((a, b) => a.at - b.at));
  }

  const writeAll = (plays) =>
    writeAtomic(file, stringifyCsv([PLAY_COLUMNS, ...[...plays.values()].sort((a, b) => a.at - b.at).map((p) => PLAY_COLUMNS.map((c) => p[c]))]));

  /** Runs fn after any save in progress (saves happen one at a time); a failed save forgets the cache. */
  function queued(fn) {
    const run = queue.then(fn).catch((err) => {
      cache = null;
      throw err;
    });
    queue = run.catch(() => {});
    return run;
  }

  /** Saves plays: [{ id, played_at, seconds, source, track_id, title, artist, album, playlist_id, playlist }]. → { saved } */
  function record(list) {
    if (!Array.isArray(list)) throw new HttpError(400, 'Expected { plays: [...] }');
    return queued(async () => {
      const current = await load();
      const fresh = [];
      for (const p of list.slice(0, 500).map(clean)) {
        if (!p || current.plays.get(p.id)?.seconds >= p.seconds) continue;
        current.plays.set(p.id, p);
        fresh.push(p);
      }
      if (!fresh.length) return { saved: 0 };
      current.sorted = null;
      // Rewritten in full only when longer copies of earlier plays have piled up; else appended.
      if (current.lines + fresh.length > current.plays.size * 1.25 + 50) {
        await writeAll(current.plays);
        current.lines = current.plays.size;
      } else {
        const header = current.sig ? '' : stringifyCsv([PLAY_COLUMNS]);
        await fsp.mkdir(dataDir, { recursive: true });
        await fsp.appendFile(file, header + fresh.map(line).join(''));
        current.lines += fresh.length;
      }
      current.sig = await fileSig(file);
      return { saved: fresh.length };
    });
  }

  /**
   * Changes plays in bulk (an import, a removal): fn(plays: Map id → play) changes the map and
   * returns { changed, … }; when changed, the file is written anew. → what fn returned
   */
  function rewrite(fn) {
    return queued(async () => {
      const current = await load();
      const result = await fn(current.plays);
      if (result?.changed) {
        current.sorted = null;
        await writeAll(current.plays);
        current.lines = current.plays.size;
        current.sig = await fileSig(file);
      }
      return result;
    });
  }

  /** Adds the plays in a backup's plays.csv (merged: plays you have stay). → { saved } */
  function merge(csvText) {
    const incoming = parsePlays(csvText);
    return rewrite((plays) => {
      let saved = 0;
      for (const p of incoming.values()) {
        if (plays.get(p.id)?.seconds >= p.seconds) continue;
        plays.set(p.id, p);
        saved++;
      }
      return { changed: saved > 0, saved };
    });
  }

  async function raw() {
    return fsp.readFile(file).catch(() => null);
  }

  return { file, all, record, rewrite, merge, raw };
}

// ── Summaries for Stats ───────────────────────────────────────────────────

const PERIODS = { week: 7, month: 30, year: 365, all: Infinity };

/** Local date parts in time zone `tz` (offsets looked up once per day; more often on days the clocks change). */
function localClock(tz) {
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  } catch {
    fmt = new Intl.DateTimeFormat('en-US', { hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  }
  const lookUp = (at) => {
    const parts = Object.fromEntries(fmt.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute) - at;
  };
  const days = new Map(); // UTC day → its offset, or null when it changes that day
  const quarters = new Map();
  const offsetAt = (ms) => {
    const day = Math.floor(ms / DAY);
    let off = days.get(day);
    if (off === undefined) {
      const a = lookUp(day * DAY);
      off = a === lookUp((day + 1) * DAY) ? a : null;
      days.set(day, off);
    }
    if (off !== null) return off;
    // (By the quarter hour: in places like Adelaide the clocks change on the half hour in UTC.)
    const q = Math.floor(ms / 900_000);
    if (!quarters.has(q)) quarters.set(q, lookUp(q * 900_000));
    return quarters.get(q);
  };
  // The local wall-clock time as if it were UTC: getUTC* then read local fields.
  const local = (ms) => new Date(ms + offsetAt(ms));
  /** The local day, as a number (days since 1970). */
  local.day = (ms) => Math.floor((ms + offsetAt(ms)) / DAY);
  return local;
}

const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const monthKey = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;

/**
 * Listening over a period ('week' | 'month' | 'year' | 'all'), in time zone `tz`:
 * totals (and the period before, to compare), the most played tracks, artists, albums and
 * playlists, listening by source, over time, and by weekday and hour, and the latest plays.
 * `tracks` (id → { title, artist, album }) and `lists` (id → name) give current names, for things
 * renamed since they played.
 */
export function summarize(plays, { period = 'month', tz = '', now = Date.now(), tracks = new Map(), lists = new Map() } = {}) {
  const days = PERIODS[period] ?? PERIODS.month;
  const local = localClock(tz);
  const today = local(now);
  // The period starts at local midnight, `days - 1` days before today (so "week" is today + 6 days).
  const startOfToday = now - ((today.getUTCHours() * 60 + today.getUTCMinutes()) * 60_000 + today.getUTCSeconds() * 1000 + today.getUTCMilliseconds());
  const since = days === Infinity ? -Infinity : startOfToday - (days - 1) * DAY;
  const before = days === Infinity ? null : since - days * DAY;
  const inPeriod = plays.filter((p) => p.at >= since && p.at <= now + DAY);
  const previous = before == null ? null : plays.filter((p) => p.at >= before && p.at < since);

  const totals = (list) => ({
    plays: list.length,
    seconds: list.reduce((n, p) => n + p.seconds, 0),
    tracks: new Set(list.map(trackKey)).size,
    artists: new Set(list.map((p) => p.artist.toLowerCase()).filter(Boolean)).size,
  });

  const top = (keyOf, describe, n = 10) => {
    const groups = new Map();
    for (const p of inPeriod) {
      const k = keyOf(p);
      if (!k) continue;
      let g = groups.get(k);
      if (!g) groups.set(k, (g = { key: k, plays: 0, seconds: 0, last: 0, sample: p }));
      g.plays++;
      g.seconds += p.seconds;
      if (p.at >= g.last) {
        g.last = p.at;
        g.sample = p;
      }
    }
    return [...groups.values()]
      .sort((a, b) => b.plays - a.plays || b.seconds - a.seconds || b.last - a.last)
      .slice(0, n)
      .map((g) => ({ ...describe(g.sample, g.key), plays: g.plays, seconds: g.seconds }));
  };

  const trackInfo = (p) => {
    const t = tracks.get(p.track_id);
    return { id: t ? p.track_id : null, title: t?.title || p.title, artist: t?.artist || p.artist, album: t?.album || p.album };
  };

  // Over time: days for a week or month, months for a year, months (or years, past 3) for everything.
  const monthOf = (d) => d.getUTCFullYear() * 12 + d.getUTCMonth();
  const from = local(days === Infinity ? (inPeriod[0]?.at ?? now) : since);
  const to = local(now);
  const unit = days <= 31 ? 'day' : monthOf(to) - monthOf(from) > 35 ? 'year' : 'month';
  const keyOfUnit = unit === 'day' ? dayKey : unit === 'month' ? monthKey : (d) => String(d.getUTCFullYear());
  const buckets = new Map();
  const empty = () => ({ plays: 0, seconds: 0 });
  if (unit === 'day') {
    for (let i = days - 1; i >= 0; i--) buckets.set(dayKey(local(startOfToday - i * DAY + 12 * 3_600_000)), empty());
  } else if (unit === 'month') {
    for (let k = monthOf(from); k <= monthOf(to); k++) buckets.set(`${Math.floor(k / 12)}-${pad((k % 12) + 1)}`, empty());
  } else {
    for (let y = from.getUTCFullYear(); y <= to.getUTCFullYear(); y++) buckets.set(String(y), empty());
  }
  const hours = Array.from({ length: 7 }, () => Array(24).fill(0)); // [weekday Mon..Sun][hour]: seconds
  const bySource = { spotify: 0, youtube: 0, bandcamp: 0, soundcloud: 0, local: 0 };
  for (const p of inPeriod) {
    const d = local(p.at);
    const b = buckets.get(keyOfUnit(d));
    if (b) {
      b.plays++;
      b.seconds += p.seconds;
    }
    hours[(d.getUTCDay() + 6) % 7][d.getUTCHours()] += p.seconds;
    if (p.source in bySource) bySource[p.source] += p.seconds;
  }

  // Days in a row with a play, up to today (or yesterday, if nothing yet today): from the latest
  // play back, until a day without one.
  const todayNo = local.day(now);
  let streak = 0;
  for (let i = plays.length - 1, want = null; i >= 0; i--) {
    const d = local.day(plays[i].at);
    if (d > todayNo || (want !== null && d === want + 1)) continue; // (later today than now, or a day counted)
    if (want === null ? d < todayNo - 1 : d !== want) break;
    streak++;
    want = d - 1;
  }

  return {
    period,
    since: Number.isFinite(since) ? new Date(since).toISOString() : null,
    first: plays[0]?.played_at ?? null,
    totals: totals(inPeriod),
    previous: previous ? totals(previous) : null,
    tracks: top(trackKey, (p) => ({ ...trackInfo(p) })),
    // (track: one of theirs, to tell artists of the same name apart when finding their picture)
    artists: top((p) => p.artist.toLowerCase(), (p) => ({ name: tracks.get(p.track_id)?.artist || p.artist, track: tracks.get(p.track_id)?.title || p.title })),
    albums: top(
      (p) => (p.album ? `${p.album.toLowerCase()}\n${p.artist.toLowerCase()}` : ''),
      (p) => ({ name: p.album, artist: p.artist, trackId: tracks.has(p.track_id) ? p.track_id : null }),
    ),
    playlists: top(
      (p) => p.playlist_id,
      (p) => ({ id: lists.has(p.playlist_id) ? p.playlist_id : null, name: lists.get(p.playlist_id) || p.playlist || 'A deleted playlist' }),
    ),
    bySource,
    timeline: { unit, points: [...buckets].map(([key, v]) => ({ key, ...v })) },
    hours,
    streak,
    recent: plays
      .slice(-12)
      .reverse()
      .map((p) => ({
        ...trackInfo(p),
        at: p.played_at,
        seconds: p.seconds,
        source: p.source,
        playlist: p.playlist_id ? lists.get(p.playlist_id) || p.playlist : '',
        playlistId: p.playlist_id && lists.has(p.playlist_id) ? p.playlist_id : null, // (to link to it, while it's there)
      })),
  };
}

/** The same recording, wherever it played from: its track id, else its title and artist. */
function trackKey(p) {
  return p.track_id || `${p.title.toLowerCase()}\n${p.artist.toLowerCase()}`;
}
