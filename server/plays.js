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
const SOURCES = new Set(['spotify', 'youtube', 'bandcamp', 'local']);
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
function clean(p) {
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
      cache = { sig, plays, lines: Math.max(0, raw.split('\n').length - 2) };
    }
    return cache;
  }

  /** Every play, oldest first. */
  async function all() {
    return [...(await load()).plays.values()].sort((a, b) => a.at - b.at);
  }

  /** Saves plays: [{ id, played_at, seconds, source, track_id, title, artist, album, playlist_id, playlist }]. → { saved } */
  function record(list) {
    if (!Array.isArray(list)) throw new HttpError(400, 'Expected { plays: [...] }');
    const run = queue.then(async () => {
      const current = await load();
      const fresh = [];
      for (const p of list.slice(0, 500).map(clean)) {
        if (!p || current.plays.get(p.id)?.seconds >= p.seconds) continue;
        current.plays.set(p.id, p);
        fresh.push(p);
      }
      if (!fresh.length) return { saved: 0 };
      // Rewritten in full only when longer copies of earlier plays have piled up; else appended.
      if (current.lines + fresh.length > current.plays.size * 1.25 + 50) {
        await writeAtomic(file, stringifyCsv([PLAY_COLUMNS, ...[...current.plays.values()].sort((a, b) => a.at - b.at).map((p) => PLAY_COLUMNS.map((c) => p[c]))]));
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
    queue = run.catch(() => {});
    return run;
  }

  /** Adds the plays in a backup's plays.csv (merged: plays you have stay). */
  async function merge(csvText) {
    return record([...parsePlays(csvText).values()]);
  }

  async function raw() {
    return fsp.readFile(file).catch(() => null);
  }

  return { file, all, record, merge, raw };
}

// ── Summaries for Stats ───────────────────────────────────────────────────

const PERIODS = { week: 7, month: 30, year: 365, all: Infinity };

/** Local date parts in time zone `tz` (offsets looked up once per hour of plays). */
function localClock(tz) {
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  } catch {
    fmt = new Intl.DateTimeFormat('en-US', { hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  }
  const offsets = new Map();
  const offsetAt = (ms) => {
    const hour = Math.floor(ms / 3_600_000);
    let off = offsets.get(hour);
    if (off === undefined) {
      const at = hour * 3_600_000;
      const parts = Object.fromEntries(fmt.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
      off = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute) - at;
      offsets.set(hour, off);
    }
    return off;
  };
  // The local wall-clock time as if it were UTC: getUTC* then read local fields.
  return (ms) => new Date(ms + offsetAt(ms));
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
  const bySource = { spotify: 0, youtube: 0, bandcamp: 0, local: 0 };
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

  // Days in a row with a play, up to today (or yesterday, if nothing yet today).
  const playedDays = new Set(plays.map((p) => dayKey(local(p.at))));
  let streak = 0;
  for (let i = playedDays.has(dayKey(today)) ? 0 : 1; playedDays.has(dayKey(local(now - i * DAY))); i++) streak++;

  return {
    period,
    since: Number.isFinite(since) ? new Date(since).toISOString() : null,
    first: plays[0]?.played_at ?? null,
    totals: totals(inPeriod),
    previous: previous ? totals(previous) : null,
    tracks: top(trackKey, (p) => ({ ...trackInfo(p) })),
    artists: top((p) => p.artist.toLowerCase(), (p) => ({ name: tracks.get(p.track_id)?.artist || p.artist })),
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
      .map((p) => ({ ...trackInfo(p), at: p.played_at, seconds: p.seconds, source: p.source, playlist: p.playlist_id ? lists.get(p.playlist_id) || p.playlist : '' })),
  };
}

/** The same recording, wherever it played from: its track id, else its title and artist. */
function trackKey(p) {
  return p.track_id || `${p.title.toLowerCase()}\n${p.artist.toLowerCase()}`;
}
