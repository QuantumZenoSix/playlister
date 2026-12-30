/**
 * The library database: CSV files in the data folder.
 *
 *   tracks.csv           id,title,artist,album,duration,origin,spotify,spotify_status,local,youtube,youtube_status,bandcamp,bandcamp_status,soundcloud,soundcloud_status,art,chosen_cover,unlinked,added_at
 *   playlists.csv        id,name,description,folder_id,position,created_at,export_name
 *   playlist_tracks.csv  playlist_id,track_id,added_at     (row order = playlist order)
 *   folders.csv          id,name,parent_id,position,created_at
 *   removed.csv          kind,playlist_id,track_id,name,removed_at   (tracks/playlists you removed)
 *
 * `export_name` is a playlist's name in the Spotify export it came from (it still matches after a
 * rename). `removed.csv` lists tracks taken out of playlists (kind "track") and deleted playlists
 * (kind "playlist", by name), so importing a newer export asks before bringing them back.
 *
 * `origin` is how a track got here: spotify (the export; details locked), local, youtube,
 * bandcamp, soundcloud, spotify_link or manual. `spotify_status` is blank (not checked yet), `ok`, or why Spotify
 * won't play it here (e.g. COUNTRY_RESTRICTED). `art` is a cover image URL (from Spotify/Bandcamp);
 * `chosen_cover` is one the user picked ("Choose cover…"), shown instead and never replaced.
 * `youtube_status` is like `spotify_status` for the YouTube link: blank, `ok`, `NOT_EMBEDDABLE`
 * (its owner doesn't let it play on other sites) or `NOT_FOUND` (removed or private), and
 * `soundcloud_status` the same for the SoundCloud link (a track's page on soundcloud.com), and
 * `bandcamp_status` for the Bandcamp link: blank, `ok`, `NOT_FOUND` (the page is gone) or
 * `NO_STREAM` (the artist no longer lets it stream; see health.js, which checks links again).
 * `unlinked` lists links the user removed ("youtube:<id> local:<path>…"), never suggested again.
 * Folders nest; folders and playlists that share a parent are
 * ordered together by `position`.
 * Extra columns added by hand are kept; link columns like `apple_music` show up as sources.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseCsv, stringifyCsv } from './csv.js';
import { HttpError, fileSig, writeAtomic } from './util.js';

export const TABLES = {
  tracks: {
    file: 'tracks.csv',
    // art: the cover found for it (Spotify/Bandcamp); chosen_cover: one you picked (shown instead).
    // youtube_status: blank (not checked), ok, or why its video won't play here (NOT_EMBEDDABLE…);
    // bandcamp_status, soundcloud_status: the same for its Bandcamp and SoundCloud tracks.
    columns: [
      'id', 'title', 'artist', 'album', 'duration', 'origin', 'spotify', 'spotify_status', 'local', 'youtube', 'youtube_status',
      'bandcamp', 'bandcamp_status', 'soundcloud', 'soundcloud_status', 'art', 'chosen_cover', 'unlinked', 'added_at',
    ],
  },
  playlists: { file: 'playlists.csv', columns: ['id', 'name', 'description', 'folder_id', 'position', 'created_at', 'export_name'] },
  entries: { file: 'playlist_tracks.csv', columns: ['playlist_id', 'track_id', 'added_at'] },
  folders: { file: 'folders.csv', columns: ['id', 'name', 'parent_id', 'position', 'created_at'] },
  // What you took out (tracks from playlists, whole playlists), so a later import asks before re-adding it.
  removed: { file: 'removed.csv', columns: ['kind', 'playlist_id', 'track_id', 'name', 'removed_at'] },
};
const NAMES = Object.keys(TABLES);
export const DATA_FILES = NAMES.map((n) => TABLES[n].file);

function normalizeHeader(raw) {
  const out = [];
  raw.forEach((name, i) => {
    const base =
      String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || `column_${i + 1}`;
    let col = base;
    for (let n = 2; out.includes(col); n++) col = `${base}_${n}`;
    out.push(col);
  });
  return out;
}

/** Parses one table's CSV text; required columns come first, extras are kept after them. */
export function parseTable(name, text) {
  const rows = parseCsv(text);
  const header = rows.length ? normalizeHeader(rows[0]) : [];
  const required = TABLES[name].columns;
  const columns = [...required, ...header.filter((c) => !required.includes(c))];
  return {
    columns,
    rows: rows.slice(1).map((row) => {
      const o = Object.fromEntries(header.map((c, i) => [c, String(row[i] ?? '').trim()]));
      for (const c of columns) o[c] ??= '';
      return o;
    }),
  };
}

export const tableText = (t) => stringifyCsv([t.columns, ...t.rows.map((r) => t.columns.map((c) => r[c] ?? ''))]);

export const emptyDb = () =>
  Object.fromEntries(NAMES.map((n) => [n, { columns: [...TABLES[n].columns], rows: [] }]));

export function createDb(dataDir) {
  const fileOf = (name) => path.join(dataDir, TABLES[name].file);
  let cache = null;
  let queue = Promise.resolve();
  // Each table's text as last saved here, while the files are as they were left: a save that
  // changes nothing isn't written (background checks often find nothing new, and tracks.csv is
  // megabytes).
  let saved = {};

  async function readTable(name) {
    try {
      return parseTable(name, await fsp.readFile(fileOf(name), 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  /** The whole database, or null if the library hasn't been set up yet. */
  async function readAll() {
    const read = await Promise.all(NAMES.map(readTable));
    const db = Object.fromEntries(NAMES.map((n, i) => [n, read[i]]));
    if (!db.tracks || !db.playlists) return null;
    const empty = emptyDb(); // the other tables are optional
    for (const n of NAMES) db[n] ??= empty[n];
    return db;
  }

  async function load() {
    const sig = (await Promise.all(NAMES.map((n) => fileSig(fileOf(n))))).join('|');
    if (cache?.sig !== sig) {
      cache = { sig, db: await readAll() };
      saved = {}; // (changed on disk: by hand, or another Playlister)
    }
    return cache.db;
  }

  /** Whether a table (a copy, maybe changed) is still cell for cell as `was`. */
  function sameTable(t, was) {
    if (!t || !was || t.rows.length !== was.rows.length || t.columns.join('\n') !== was.columns.join('\n')) return false;
    for (let i = 0; i < t.rows.length; i++) {
      const a = t.rows[i];
      const b = was.rows[i];
      for (const c of t.columns) if (a[c] !== b[c]) return false;
    }
    return true;
  }

  /** A copy `fn` can change freely: readers of the current one keep theirs as it was. */
  const copyOf = (db) => Object.fromEntries(Object.entries(db).map(([n, t]) => [n, { columns: [...t.columns], rows: t.rows.map((r) => ({ ...r })) }]));

  /**
   * Runs `fn` on a copy (writes are serialized), then saves the named tables. The copy comes from
   * the one in memory when the files haven't changed (parsing them all again costs tens of ms on a
   * big library), and what was saved stays in memory, so the next read needn't parse it either.
   */
  function mutate(names, fn, { create = false } = {}) {
    const run = queue.then(async () => {
      const current = await load(); // (re-read if anything changed on disk, hand edits included)
      let db = current ? copyOf(current) : null;
      if (!db) {
        if (!create) throw new HttpError(409, 'Set up your library first');
        db = emptyDb();
      }
      const result = await fn(db);
      let changed = !current;
      for (const n of names) {
        // (A table whose rows are cell for cell as they were isn't written out again: most saves
        // change one table of the few they name, and a track edit, one row.)
        if (current && sameTable(db[n], current[n])) continue;
        const text = tableText(db[n]);
        if (saved[n] === text) continue;
        await writeAtomic(fileOf(n), text);
        saved[n] = text;
        changed = true;
      }
      // Nothing changed: the library in memory stays the same object, so what watches it for
      // changes (Spotify Sync, shared pages) isn't told it changed.
      if (!changed) return result;
      // In memory now: the tables just saved, and the rest as they are on disk (unchanged).
      const next = Object.fromEntries(NAMES.map((n) => [n, names.includes(n) || !current ? db[n] : current[n]]));
      const sig = (await Promise.all(NAMES.map((n) => fileSig(fileOf(n))))).join('|');
      cache = next.tracks && next.playlists ? { sig, db: next } : null;
      return result;
    });
    queue = run.catch(() => {});
    return run;
  }

  /** Replaces every table (setup, start over, restore). */
  const replace = (next) =>
    mutate(
      NAMES,
      (db) => {
        for (const n of NAMES) db[n] = next[n];
      },
      { create: true },
    );

  /** Raw file contents for a backup. */
  async function rawFiles() {
    const out = {};
    for (const n of NAMES) {
      try {
        out[TABLES[n].file] = await fsp.readFile(fileOf(n));
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
    return out;
  }

  return { load, mutate, replace, rawFiles };
}
