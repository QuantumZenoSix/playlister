/**
 * Your Spotify listening history, from a Spotify data download, for Stats. Spotify has two:
 *
 * - "Account data" (the past year): StreamingHistory_music_0.json, _1.json, … (older downloads:
 *   StreamingHistory0.json), in the "Spotify Account Data" folder:
 *     [{ "endTime": "2024-03-01 18:23", "artistName", "trackName", "msPlayed" }]
 *   endTime is when the track stopped, in UTC, to the minute.
 * - "Extended streaming history" (since you signed up): Streaming_History_Audio_2019-2021_0.json, …
 *   (older downloads: endsong_0.json), in "Spotify Extended Streaming History":
 *     [{ "ts": "2024-03-01T18:23:41Z", "ms_played", "master_metadata_track_name",
 *        "master_metadata_album_artist_name", "master_metadata_album_album_name", "spotify_track_uri",
 *        "reason_end", "incognito_mode", "ip_addr", "conn_country", "platform", … }]
 *   ts is when the track stopped, in UTC.
 *
 * You pick the zip Spotify sends (my_spotify_data.zip), or any history file in it (the other
 * history files beside it are read too). Files are told apart by what's in them, not their names.
 *
 * Each stream becomes a play in plays.csv (source spotify) with its time, length, title, artist and
 * album, and the library track it is, when there is one. Nothing else is kept (the IP address,
 * country, device… are ignored). Like Playlister's own plays, a stream counts once 30 seconds were
 * heard (or it played to its end); podcasts, audiobooks, videos and private-session plays are left out.
 *
 * Imported plays have ids from what they are, "spx-…" (extended) or "spa-…" (account data), so
 * picking the same file again adds nothing, and they can be removed again in one go. A play that
 * is already there another way (the same stream in both downloads, or played in Playlister through
 * Spotify, which Spotify also counts) is recognised by the track and the time it played, and kept
 * once.
 */
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { norm } from './spotify.js';
import { HttpError, unzipLimited } from './util.js';

export const IMPORTED = /^sp[ax]-/;
const MIN_MS = 30_000;
const MAX_FILES = 200;

/** History files by name (a pick of one of them brings its siblings). Podcasts and videos aren't music. */
const HISTORY_NAME = /^(streaming_?history|endsong)[^/\\]*\.json$/i;
const NOT_MUSIC_NAME = /podcast|video|audiobook/i;

const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 20);
const nameOf = (p) => p.split(/[\\/]/).pop();

/**
 * The history in the picked files: zips (their history files) and JSON files (and the history
 * files beside them). → { files: [{ name, kind, streams }], ignored: [{ name, why }], streams }
 */
export async function readSpotifyHistory(paths) {
  const picked = [...new Set((Array.isArray(paths) ? paths : [paths]).map((p) => String(p ?? '').trim()).filter(Boolean))];
  if (!picked.length) throw new HttpError(400, 'Choose my_spotify_data.zip, or the history files inside it');

  // What to read: [{ name, read: () => text }]
  const sources = [];
  const seen = new Set();
  const add = (key, name, read) => {
    if (seen.has(key)) return;
    seen.add(key);
    sources.push({ name, read });
  };
  for (const p of picked) {
    if (!path.isAbsolute(p)) throw new HttpError(400, `Expected a full path: ${p}`);
    const st = await fsp.stat(p).catch(() => null);
    if (!st?.isFile()) throw new HttpError(404, `File not found: ${nameOf(p)}`);
    if (/\.zip$/i.test(p)) {
      let buf;
      try {
        buf = new Uint8Array(await fsp.readFile(p));
        // First only the names (nothing unpacked), then one file at a time, so a big download
        // never has to fit in memory all at once.
        const names = [];
        unzipSync(buf, { filter: (f) => (HISTORY_NAME.test(nameOf(f.name)) && !NOT_MUSIC_NAME.test(nameOf(f.name)) && names.push(f.name), false) });
        if (!names.length) throw new HttpError(400, noHistoryIn(nameOf(p)));
        for (const n of names.sort(byNumber)) {
          add(`${p}\n${n}`, `${nameOf(p)} › ${nameOf(n)}`, () => strFromU8(unzipLimited(buf, (x) => x === n)[n]));
        }
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(400, `${nameOf(p)} isn’t a zip Playlister can open (${err.message})`);
      }
    } else {
      const dir = path.dirname(p);
      const siblings = HISTORY_NAME.test(nameOf(p)) ? (await fsp.readdir(dir).catch(() => [])).filter((n) => HISTORY_NAME.test(n) && !NOT_MUSIC_NAME.test(n)) : [];
      for (const n of [nameOf(p), ...siblings.sort(byNumber)]) {
        const f = path.join(dir, n);
        add(f, n, () => fsp.readFile(f, 'utf8'));
      }
    }
  }
  if (sources.length > MAX_FILES) throw new HttpError(400, `That’s ${sources.length} files: pick at most ${MAX_FILES}`);

  const files = [];
  const ignored = [];
  const streams = [];
  for (const s of sources) {
    let data;
    try {
      data = JSON.parse(await s.read());
    } catch {
      ignored.push({ name: s.name, why: 'isn’t a JSON file Playlister can read' });
      continue;
    }
    const parsed = parseHistory(data);
    if (!parsed) {
      ignored.push({ name: s.name, why: Array.isArray(data?.playlists) ? 'has your playlists, not what you played' : 'isn’t Spotify listening history' });
      continue;
    }
    files.push({ name: s.name, kind: parsed.kind, streams: parsed.streams.length });
    for (const x of parsed.streams) streams.push(x);
  }
  if (!files.length) {
    const why = ignored.length === 1 ? `${ignored[0].name} ${ignored[0].why}` : 'None of these files are Spotify listening history';
    throw new HttpError(400, `${why}. Pick my_spotify_data.zip, or StreamingHistory_music_0.json or a Streaming_History_Audio_….json file from inside it.`);
  }
  return { files, ignored, streams };
}

const noHistoryIn = (zip) =>
  `${zip} has no listening history in it. It’s in the Account data download (StreamingHistory_music_0.json) and the Extended streaming history download (Streaming_History_Audio_….json).`;

/** "…_2.json" before "…_10.json". */
function byNumber(a, b) {
  const num = (s) => Number(/(\d+)\.json$/i.exec(s)?.[1] ?? 0);
  return a.replace(/\d+\.json$/i, '').localeCompare(b.replace(/\d+\.json$/i, '')) || num(a) - num(b);
}

/**
 * One file's streams, or null if it isn't listening history:
 * { kind: 'account' | 'extended', streams: [{ kind, end, ms, title, artist, album, sid, done, private }] }
 * (title is '' for podcast episodes, audiobooks and videos).
 */
export function parseHistory(data) {
  if (!Array.isArray(data)) return null;
  const first = data.find((x) => x && typeof x === 'object');
  if (!first) return data.length ? null : { kind: 'account', streams: [] };
  const str = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
  if ('ts' in first && 'ms_played' in first) {
    const streams = [];
    for (const x of data) {
      const end = Date.parse(x?.ts);
      const ms = Number(x?.ms_played);
      if (!Number.isFinite(end) || !(ms >= 0)) continue;
      streams.push({
        kind: 'extended',
        end,
        ms,
        title: str(x.master_metadata_track_name),
        artist: str(x.master_metadata_album_artist_name),
        album: str(x.master_metadata_album_album_name),
        sid: /^spotify:track:([0-9A-Za-z]{22})$/.exec(x.spotify_track_uri ?? '')?.[1] ?? '',
        done: x.reason_end === 'trackdone',
        private: x.incognito_mode === true,
      });
    }
    return { kind: 'extended', streams };
  }
  if ('endTime' in first && 'msPlayed' in first) {
    const streams = [];
    for (const x of data) {
      // "2024-03-01 18:23" (UTC)
      const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/.exec(str(x?.endTime));
      const end = m ? Date.parse(`${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}Z`) : NaN;
      const ms = Number(x?.msPlayed);
      if (!Number.isFinite(end) || !(ms >= 0)) continue;
      let title = str(x.trackName);
      let artist = str(x.artistName);
      if (title === 'Unknown Track' && artist === 'Unknown Artist') title = artist = '';
      streams.push({ kind: 'account', end, ms, title, artist, album: '', sid: '', done: false, private: false });
    }
    return { kind: 'account', streams };
  }
  return null;
}

/**
 * Plays from streams, matched to library tracks (rows: [{ id, title, artist, spotify }]).
 * → { plays, counts: { streams, short, private, other } }
 */
export function historyPlays(streams, rows) {
  const n = memo(norm);
  const bySid = new Map();
  const byName = new Map();
  const length = new Map(rows.map((r) => [r.id, Number(r.duration) || 0]));
  for (const r of rows) {
    const sid = /track\/([0-9A-Za-z]{22})/.exec(r.spotify ?? '')?.[1];
    if (sid && !bySid.has(sid)) bySid.set(sid, r.id);
    const title = n(r.title);
    if (!title) continue;
    const artists = String(r.artist ?? '');
    for (const a of new Set([artists, artists.split(/\s*,\s*|\s+&\s+|\s+(?:feat\.?|ft\.?|featuring)\s+/i)[0]])) {
      const k = `${title}|${n(a)}`;
      if (!byName.has(k)) byName.set(k, r.id);
    }
  }
  const counts = { streams: 0, short: 0, private: 0, other: 0 };
  const plays = [];
  for (const s of streams) {
    if (!s.title) {
      counts.other++;
      continue;
    }
    counts.streams++;
    if (s.private) {
      counts.private++;
      continue;
    }
    const trackId = (s.sid && bySid.get(s.sid)) || byName.get(`${n(s.title)}|${n(s.artist)}`) || '';
    // A track shorter than 30 seconds counts if it played to its end (the account data doesn't say
    // so, but the track's length in the library does).
    const done = s.done || (trackId && length.get(trackId) > 0 && s.ms >= (length.get(trackId) - 2) * 1000);
    if (s.ms < MIN_MS && !(done && s.ms >= 1000)) {
      counts.short++;
      continue;
    }
    const seconds = Math.min(86_400, Math.max(1, Math.round(s.ms / 1000)));
    plays.push({
      id: `${s.kind === 'extended' ? 'spx' : 'spa'}-${hash(`${s.end}|${s.ms}|${s.title}|${s.artist}`)}`,
      played_at: new Date(s.end - seconds * 1000).toISOString(),
      seconds,
      source: 'spotify',
      track_id: trackId,
      title: s.title,
      artist: s.artist,
      album: s.album,
      playlist_id: '',
      playlist: '',
    });
  }
  return { plays, counts };
}

/**
 * Which of `incoming` (plays from historyPlays) to add to `existing` (Map id → play, as plays.js
 * keeps them). A play already there (same id, or the same track heard at the same time, from the
 * other download or played in Playlister) isn't added again; an extended-history copy of a play
 * from the account data takes its place (it has the album, and the time to the second).
 * → { add: [play], replace: [old id], already }
 */
export function planHistory(existing, incoming) {
  const n = memo(norm);
  const keysOf = (p) => [p.track_id && `t:${p.track_id}`, `n:${n(p.title)}|${n(p.artist)}`].filter(Boolean);
  const span = (p) => {
    const at = p.at ?? Date.parse(p.played_at);
    // Account data has times to the minute (cut down): its plays may have ended up to a minute later.
    return [at, at + p.seconds * 1000 + (p.id.startsWith('spa-') ? 60_000 : 0)];
  };
  const index = new Map(); // key → [{ p, from, to }] by from
  const put = (p) => {
    const [from, to] = span(p);
    const e = { p, from, to };
    for (const k of keysOf(p)) {
      let list = index.get(k);
      if (!list) index.set(k, (list = []));
      let i = list.length;
      while (i > 0 && list[i - 1].from > from) i--;
      list.splice(i, 0, e);
    }
    return e;
  };
  for (const p of [...existing.values()].sort((a, b) => a.at - b.at)) put(p);

  const WINDOW = 6 * 3_600_000;
  const add = new Map();
  const replace = new Set();
  let already = 0;
  for (const p of [...incoming].sort((a, b) => Date.parse(a.played_at) - Date.parse(b.played_at))) {
    if (existing.has(p.id) || add.has(p.id)) {
      already++;
      continue;
    }
    const [from, to] = span(p);
    let best = null;
    let bestShare = 0.5; // at least half of the shorter one heard at the same time
    for (const k of keysOf(p)) {
      const list = index.get(k) ?? [];
      let lo = 0;
      let hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid].from < from - WINDOW) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; i < list.length && list[i].from <= to; i++) {
        const e = list[i];
        if (e.gone) continue;
        const overlap = Math.min(to, e.to) - Math.max(from, e.from);
        const share = overlap / Math.max(1, Math.min(to - from, e.to - e.from));
        if (share >= bestShare) {
          bestShare = share;
          best = e;
        }
      }
    }
    if (best) {
      if (!(best.p.id.startsWith('spa-') && p.id.startsWith('spx-'))) {
        already++;
        continue;
      }
      best.gone = true; // the account-data copy makes way for the extended one
      if (add.has(best.p.id)) add.delete(best.p.id);
      else replace.add(best.p.id);
    }
    add.set(p.id, p);
    put(p);
  }
  return { add: [...add.values()], replace: [...replace], already };
}

/** f(s), worked out once per distinct s. */
function memo(f) {
  const seen = new Map();
  return (s) => {
    const k = String(s ?? '');
    let v = seen.get(k);
    if (v === undefined) seen.set(k, (v = f(k)));
    return v;
  };
}
