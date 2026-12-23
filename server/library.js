/**
 * The library service: what the API can do, on top of the CSV database (db.js), the music
 * folder (files.js), the Spotify importer (spotify.js), YouTube (youtube.js) and link lookups
 * (links.js).
 *
 * The Spotify export is only read when setting up (or starting over). After that, the app's own
 * files in the data folder are the source of truth.
 */
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { createDb, emptyDb, parseTable, TABLES } from './db.js';
import * as files from './files.js';
import { bandcampUrl, linkDetails, spotifyTrackId, spotifyUrl } from './links.js';
import { ExportError, metaKey, readSpotifyExport } from './spotify.js';
import { pickVideo, searchYouTube, videoId, watchUrl } from './youtube.js';
import { HttpError, expandHome, isInside, isObject, sleep, tildify, writeAtomic } from './util.js';

const LINK_SOURCES = new Set(['youtube', 'bandcamp', 'youtube_music', 'soundcloud', 'apple_music', 'tidal', 'deezer']);
const CORE = new Set(TABLES.tracks.columns);
const DETAILS = ['title', 'artist', 'album', 'duration'];
/** How a track got into the library; `spotify` (the export) is the only locked one. */
const ADDED_VIA = new Set(['local', 'youtube', 'bandcamp', 'spotify_link', 'manual']);

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const today = () => new Date().toISOString().slice(0, 10);
const oneLine = (v) => String(v ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
const nameOf = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const linkColumns = (columns) =>
  columns.filter((c) => c === 'youtube' || c === 'bandcamp' || (!CORE.has(c) && (LINK_SOURCES.has(c) || /_(url|link)$/.test(c))));

function newId(taken, bytes = 6) {
  let id;
  do id = crypto.randomBytes(bytes).toString('hex');
  while (taken.has(id));
  taken.add(id);
  return id;
}

function addColumns(table, cols) {
  for (const c of cols) {
    if (table.columns.includes(c)) continue;
    table.columns.push(c);
    for (const r of table.rows) r[c] ??= '';
  }
}

const blankRow = (table) => Object.fromEntries(table.columns.map((c) => [c, '']));

/** "3:45" / "1:02:03" / "225" → "225" (seconds), "" for blank. */
function toSeconds(v) {
  const s = oneLine(v);
  if (!s) return '';
  if (!/^\d+(:\d{1,2}){0,2}$/.test(s)) throw new HttpError(400, 'Length should look like 3:45');
  return String(s.split(':').reduce((acc, n) => acc * 60 + Number(n), 0));
}

/** Rewrites one playlist's rows in playlist_tracks, keeping them where they were in the file. */
function rewritePlaylist(entries, playlistId, fn) {
  const own = entries.rows.filter((e) => e.playlist_id === playlistId);
  const first = entries.rows.findIndex((e) => e.playlist_id === playlistId);
  const others = entries.rows.filter((e) => e.playlist_id !== playlistId);
  others.splice(first < 0 ? others.length : first, 0, ...fn(own));
  entries.rows = others;
}

// ── The sidebar tree: folders and playlists ordered together under a parent ──

const order = (row) => (row.position === '' || row.position == null ? Infinity : Number(row.position));

/** Folders and playlists directly inside `parent` ('' = top level), in sidebar order. */
function children(d, parent) {
  return [
    ...d.folders.rows.filter((f) => (f.parent_id || '') === parent).map((row) => ({ kind: 'folder', row })),
    ...d.playlists.rows.filter((p) => (p.folder_id || '') === parent).map((row) => ({ kind: 'playlist', row })),
  ].sort((a, b) => order(a.row) - order(b.row) || collator.compare(a.row.name, b.row.name));
}

const renumber = (list) => list.forEach((item, i) => (item.row.position = String(i)));
const parentOf = (item) => (item.kind === 'folder' ? item.row.parent_id : item.row.folder_id) || '';
function setParent(item, parent) {
  if (item.kind === 'folder') item.row.parent_id = parent;
  else item.row.folder_id = parent;
}

function findItem(d, kind, id) {
  const row = (kind === 'folder' ? d.folders : d.playlists).rows.find((r) => r.id === id);
  if (!row) throw new HttpError(404, kind === 'folder' ? 'Folder not found' : 'Playlist not found');
  return { kind, row };
}

function checkFolder(d, id) {
  if (id && !d.folders.rows.some((f) => f.id === id)) throw new HttpError(404, 'Folder not found');
  return id || '';
}

export function createLibrary({ root, dataDir, musicDir: defaultMusicDir }) {
  const db = createDb(dataDir);
  files.useIndexCache(path.join(dataDir, '.cache', 'music-index.json'));
  const settingsPath = path.join(dataDir, 'settings.json');
  const backupsDir = path.join(dataDir, 'backups');
  const abs = (p) => path.resolve(root, expandHome(String(p).trim()));
  /** How paths are shown/saved: relative to the project if inside it, else `~/…`. */
  const portable = (p) => (isInside(root, p) && p !== root ? path.relative(root, p) : tildify(p));

  // ── Settings ───────────────────────────────────────────────────────────
  async function readSettings() {
    try {
      const data = JSON.parse(await fsp.readFile(settingsPath, 'utf8'));
      return isObject(data) ? data : {};
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn(`[playlister] Ignoring unreadable ${settingsPath}: ${err.message}`);
      return {};
    }
  }

  async function writeSettings(patch) {
    const next = { ...(await readSettings()), ...patch };
    await writeAtomic(settingsPath, JSON.stringify(next, null, 2) + '\n');
  }

  async function config() {
    const settings = await readSettings();
    const musicDir =
      typeof settings.musicDir === 'string' && settings.musicDir.trim() ? abs(settings.musicDir) : defaultMusicDir;
    return { musicDir, settings };
  }

  async function requireDb() {
    const data = await db.load();
    if (!data) throw new HttpError(409, 'Set up your library first');
    return data;
  }

  async function musicDirOrThrow() {
    const { musicDir } = await config();
    const st = await fsp.stat(musicDir).catch(() => null);
    if (!st?.isDirectory()) throw new HttpError(400, 'Choose your music folder in Settings first');
    return musicDir;
  }

  // ── Field cleaning ─────────────────────────────────────────────────────
  function cleanDetails(input, { partial }) {
    const out = {};
    for (const k of DETAILS) if (Object.hasOwn(input, k)) out[k] = k === 'duration' ? toSeconds(input[k]) : oneLine(input[k]);
    if ((!partial || 'title' in out) && !out.title) throw new HttpError(400, 'Give the track a title');
    return out;
  }

  function cleanSources(input, columns, musicDir) {
    const out = {};
    for (const [k, raw] of Object.entries(input)) {
      const v = oneLine(raw);
      if (k === 'local') out.local = v ? files.toStoredLocal(musicDir, v) : '';
      else if (k === 'youtube') {
        const id = videoId(v);
        if (v && !id) throw new HttpError(400, 'That YouTube link doesn’t look right');
        out.youtube = id ? watchUrl(id) : '';
      } else if (k === 'spotify') {
        const id = spotifyTrackId(v);
        if (v && !id) throw new HttpError(400, 'That Spotify link doesn’t look like a track link');
        out.spotify = id ? spotifyUrl(id) : '';
      } else if (k === 'bandcamp') {
        const url = bandcampUrl(v);
        if (v && !url) throw new HttpError(400, 'That Bandcamp link doesn’t look right');
        out.bandcamp = url ?? '';
      } else if (LINK_SOURCES.has(k) || linkColumns(columns).includes(k)) out[k] = v;
    }
    return out;
  }

  /** New track rows from `items` (details + links); returns their ids. */
  function insertTracks(d, items, musicDir) {
    const taken = new Set(d.tracks.rows.map((t) => t.id));
    const rows = items.map((input) => {
      if (!isObject(input)) throw new HttpError(400, 'Expected track objects');
      const details = cleanDetails(input, { partial: false });
      const sources = cleanSources(input, d.tracks.columns, musicDir);
      addColumns(d.tracks, Object.keys(sources));
      const origin = ADDED_VIA.has(input.origin)
        ? input.origin
        : sources.local
          ? 'local'
          : sources.youtube
            ? 'youtube'
            : sources.bandcamp
              ? 'bandcamp'
              : sources.spotify
                ? 'spotify_link'
                : 'manual';
      return { ...details, ...sources, id: newId(taken), origin, added_at: today() };
    });
    for (const r of rows) d.tracks.rows.push({ ...blankRow(d.tracks), ...r });
    return rows.map((r) => r.id);
  }

  function appendToPlaylist(d, playlistId, ids, { skipPresent = true } = {}) {
    let added = 0;
    rewritePlaylist(d.entries, playlistId, (own) => {
      const present = new Set(own.map((e) => e.track_id));
      for (const t of ids) {
        if (skipPresent && present.has(t)) continue;
        present.add(t);
        own.push({ playlist_id: playlistId, track_id: t, added_at: today() });
        added++;
      }
      return own;
    });
    return added;
  }

  /** The track in the library that already uses this local file / link, if any. */
  function existingFor(rows, musicDir, t) {
    const vid = t.youtube && videoId(t.youtube);
    const sid = t.spotify && spotifyTrackId(t.spotify);
    const bc = t.bandcamp && bandcampUrl(t.bandcamp);
    const local = t.local && files.toStoredLocal(musicDir, t.local);
    const row = rows.find(
      (r) =>
        (local && r.local && files.toStoredLocal(musicDir, r.local) === local) ||
        (vid && r.youtube && videoId(r.youtube) === vid) ||
        (sid && r.spotify && spotifyTrackId(r.spotify) === sid) ||
        (bc && r.bandcamp && bandcampUrl(r.bandcamp) === bc),
    );
    return row ? { id: row.id, title: row.title, artist: row.artist } : null;
  }

  // ── Backups ────────────────────────────────────────────────────────────
  async function backupZip() {
    const raw = await db.rawFiles();
    if (!raw['tracks.csv']) throw new HttpError(409, 'There’s nothing to back up yet');
    const data = await db.load();
    const { settings } = await config();
    const entries = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, new Uint8Array(v)]));
    entries['settings.json'] = strToU8(JSON.stringify(settings, null, 2) + '\n');
    entries['manifest.json'] = strToU8(
      JSON.stringify(
        {
          app: 'playlister',
          version: 2,
          created_at: new Date().toISOString(),
          tracks: data?.tracks.rows.length ?? 0,
          playlists: data?.playlists.rows.length ?? 0,
          folders: data?.folders.rows.length ?? 0,
        },
        null,
        2,
      ) + '\n',
    );
    return zipSync(entries, { level: 6, mtime: new Date() });
  }

  const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, '').replace(/[:T]/g, '-');

  /** Saves a backup into data/backups/ (done automatically before anything destructive). */
  async function saveBackup(reason) {
    const file = path.join(backupsDir, `playlister-${stamp()}-${reason}.zip`);
    await writeAtomic(file, await backupZip());
    return file;
  }

  // ── Spotify import helpers ─────────────────────────────────────────────
  async function readExport(file) {
    try {
      return await readSpotifyExport(abs(file));
    } catch (err) {
      if (err instanceof ExportError) throw new HttpError(400, err.message);
      throw err;
    }
  }

  const exportSummary = (exp) => ({
    files: exp.files,
    playlists: exp.playlists.length,
    tracks: exp.tracks.length,
    localTracks: exp.tracks.filter((t) => !t.spotify).length,
    entries: exp.playlists.reduce((n, p) => n + p.items.length, 0),
    skipped: exp.skipped,
  });

  /** Copies local files and links from the old library onto matching tracks of the new one. */
  function carryLinks(oldTracks, newTracks) {
    const byId = new Map(oldTracks.rows.map((r) => [r.id, r]));
    const byMeta = new Map();
    for (const r of oldTracks.rows) byMeta.set(metaKey(r), byMeta.has(metaKey(r)) ? null : r);
    const cols = ['local', ...linkColumns(oldTracks.columns)];
    addColumns(newTracks, cols);
    let kept = 0;
    for (const t of newTracks.rows) {
      const old = byId.get(t.id) ?? byMeta.get(metaKey(t));
      if (!old) continue;
      let any = false;
      for (const c of cols) {
        if (old[c] && !t[c]) {
          t[c] = old[c];
          any = true;
        }
      }
      if (any) kept++;
    }
    return kept;
  }

  // ── YouTube lookups (one background job at a time) ─────────────────────
  let job = null;
  const jobView = () =>
    job && {
      id: job.id,
      kind: job.kind,
      playlistId: job.playlistId,
      label: job.label,
      total: job.total,
      done: job.done,
      found: job.found,
      missed: job.missed,
      failed: job.failed,
      saved: job.saved,
      status: job.status,
      error: job.error,
    };

  async function runYouTube(j, todo) {
    const pending = new Map();
    const flush = async () => {
      if (!pending.size) return;
      const batch = new Map(pending);
      pending.clear();
      await db.mutate(['tracks'], (d) => {
        for (const r of d.tracks.rows) if (batch.has(r.id) && !r.youtube) r.youtube = batch.get(r.id);
      });
      j.saved += batch.size;
    };
    let failures = 0;
    try {
      for (const t of todo) {
        if (j.cancel) break;
        try {
          const best = pickVideo(await searchYouTube(`${t.artist} ${files.coreTitle(t.title)}`.trim()), t);
          if (best) {
            pending.set(t.id, watchUrl(best.id));
            j.found++;
          } else j.missed++;
          failures = 0;
        } catch (err) {
          j.failed++;
          if (++failures >= 5) throw new Error(`YouTube searches keep failing (${err.message})`);
        }
        j.done++;
        if (pending.size >= 10) await flush();
        await sleep(300 + Math.random() * 300); // be gentle
      }
      await flush();
      j.status = j.cancel ? 'cancelled' : 'done';
    } catch (err) {
      await flush().catch(() => {});
      j.status = 'error';
      j.error = err.message;
    }
  }

  return {
    config,

    /** Index the music folder in the background so the first search/auto-link is quick. */
    async warm() {
      const { musicDir } = await config();
      if ((await fsp.stat(musicDir).catch(() => null))?.isDirectory()) files.warmIndex(musicDir);
    },

    async snapshot() {
      const { musicDir, settings } = await config();
      const data = await db.load();
      const musicStat = await fsp.stat(musicDir).catch(() => null);
      const info = {
        initialized: Boolean(data),
        musicDir: tildify(musicDir),
        musicDirFound: Boolean(musicStat?.isDirectory()),
        dataDir: portable(dataDir),
        dataPath: tildify(dataDir),
        library: settings.library ?? null,
      };
      if (!data) return { tracks: [], playlists: [], folders: [], sources: ['spotify', 'youtube', 'bandcamp', 'local'], info };

      const known = new Set(data.tracks.rows.map((t) => t.id));
      const folderIds = new Set(data.folders.rows.map((f) => f.id));
      const lists = data.playlists.rows.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        folderId: folderIds.has(p.folder_id) ? p.folder_id : '',
        position: order(p),
        ids: [],
      }));
      const listById = new Map(lists.map((l) => [l.id, l]));
      const member = new Map();
      for (const e of data.entries.rows) {
        const l = listById.get(e.playlist_id);
        if (!l || !known.has(e.track_id)) continue;
        l.ids.push(e.track_id);
        let set = member.get(e.track_id);
        if (!set) member.set(e.track_id, (set = new Set()));
        set.add(l.id);
      }
      const folders = data.folders.rows.map((f) => ({
        id: f.id,
        name: f.name,
        parentId: folderIds.has(f.parent_id) && f.parent_id !== f.id ? f.parent_id : '',
        position: order(f),
      }));
      const links = linkColumns(data.tracks.columns);
      const tracks = await Promise.all(
        data.tracks.rows.map(async (r) => {
          const t = {
            id: r.id,
            title: r.title,
            artist: r.artist,
            album: r.album,
            duration: r.duration,
            origin: r.origin || 'manual',
            locked: r.origin === 'spotify',
            spotify: r.spotify,
            local: r.local,
            added_at: r.added_at,
            playlists: [...(member.get(r.id) ?? [])],
          };
          for (const c of links) t[c] = r[c];
          t.local_status = r.local ? await files.localStatus(musicDir, r.local) : null;
          return t;
        }),
      );
      return { tracks, playlists: lists, folders, sources: ['spotify', ...links, 'local'], info };
    },

    // ── Setup, start over, backups ───────────────────────────────────────
    async inspectSpotify(file) {
      if (!oneLine(file)) throw new HttpError(400, 'Choose your Playlist1.json file');
      return exportSummary(await readExport(file));
    },

    async setup(input) {
      if (!isObject(input)) throw new HttpError(400, 'Expected a JSON object');
      const current = await db.load();
      if (current && input.reset !== true) throw new HttpError(409, 'Your library is already set up');

      const next = emptyDb();
      let info;
      if (input.source === 'spotify') {
        const exp = await readExport(input.file ?? '');
        next.tracks.rows = exp.tracks.map((t) => ({ ...blankRow(next.tracks), ...t, origin: 'spotify' }));
        const taken = new Set();
        const sorted = [...exp.playlists].sort((a, b) => collator.compare(a.name, b.name));
        sorted.forEach((p, i) => {
          const id = newId(taken, 4);
          next.playlists.rows.push({ id, name: p.name, description: p.description, folder_id: '', position: String(i), created_at: today() });
          for (const it of p.items) next.entries.rows.push({ playlist_id: id, track_id: it.id, added_at: it.added_at });
        });
        const kept = input.keepLinks && current ? carryLinks(current.tracks, next.tracks) : 0;
        info = { source: 'spotify', at: new Date().toISOString(), ...exportSummary(exp), kept };
      } else if (input.source === 'empty') {
        info = { source: 'empty', at: new Date().toISOString() };
      } else {
        throw new HttpError(400, 'Choose how to set up: from a Spotify export or empty');
      }

      if (job?.status === 'running') job.cancel = true;
      const backup = current ? await saveBackup('before-start-over') : null;
      await db.replace(next);
      await writeSettings({ library: info });
      return { ...info, backup: backup && portable(backup) };
    },

    backupZip,
    backupName: () => `playlister-backup-${stamp()}.zip`,

    async restore(buffer) {
      let zip;
      try {
        zip = unzipSync(new Uint8Array(buffer));
      } catch {
        throw new HttpError(400, 'That isn’t a valid zip file');
      }
      const find = (name) => {
        if (zip[name]) return zip[name];
        const key = Object.keys(zip).find((k) => k.endsWith(`/${name}`) && !k.startsWith('__MACOSX'));
        return key ? zip[key] : null;
      };
      const t = find('tracks.csv');
      const p = find('playlists.csv');
      if (!t || !p) throw new HttpError(400, 'That zip isn’t a Playlister backup (no tracks.csv / playlists.csv inside)');
      const table = (name, file) => {
        const buf = find(file);
        return buf ? parseTable(name, strFromU8(buf)) : emptyDb()[name];
      };
      const next = {
        tracks: parseTable('tracks', strFromU8(t)),
        playlists: parseTable('playlists', strFromU8(p)),
        entries: table('entries', 'playlist_tracks.csv'),
        folders: table('folders', 'folders.csv'),
      };
      if (next.tracks.rows.some((r) => !r.id) || next.playlists.rows.some((r) => !r.id)) {
        throw new HttpError(400, 'That backup looks damaged (rows without ids)');
      }

      if (job?.status === 'running') job.cancel = true;
      const backup = (await db.load()) ? await saveBackup('before-restore') : null;
      await db.replace(next);

      let saved = {};
      try {
        saved = JSON.parse(strFromU8(find('settings.json')));
      } catch {}
      const patch = { library: { ...(isObject(saved.library) ? saved.library : {}), restoredAt: new Date().toISOString() } };
      if (typeof saved.musicDir === 'string' && saved.musicDir.trim()) {
        const st = await fsp.stat(abs(saved.musicDir)).catch(() => null);
        if (st?.isDirectory()) patch.musicDir = saved.musicDir;
      }
      await writeSettings(patch);
      return {
        tracks: next.tracks.rows.length,
        playlists: next.playlists.rows.length,
        backup: backup && portable(backup),
      };
    },

    async saveSettings(input) {
      if (!isObject(input)) throw new HttpError(400, 'Expected a JSON object');
      if (input.musicDir != null) {
        if (!oneLine(input.musicDir)) throw new HttpError(400, 'Choose a music folder');
        const dir = abs(input.musicDir);
        const st = await fsp.stat(dir).catch(() => null);
        if (!st?.isDirectory()) throw new HttpError(400, `Folder not found: ${tildify(dir)}`);
        await writeSettings({ musicDir: portable(dir) });
        files.invalidateIndex();
        files.warmIndex(dir);
      }
      return { ok: true };
    },

    // ── Tracks ───────────────────────────────────────────────────────────
    /** One track: { title, artist, …, playlistId? }. */
    async createTrack(input) {
      if (!isObject(input)) throw new HttpError(400, 'Expected a JSON object');
      const { musicDir } = await config();
      const playlistId = input.playlistId ? String(input.playlistId) : null;
      return db.mutate(['tracks', 'entries'], (d) => {
        if (playlistId) findItem(d, 'playlist', playlistId);
        const [id] = insertTracks(d, [input], musicDir);
        if (playlistId) appendToPlaylist(d, playlistId, [id], { skipPresent: false });
        return { id };
      });
    },

    /**
     * Several at once: items are new tracks or { existingId }. With a playlistId they're all
     * appended to it in order (tracks already in it are skipped).
     */
    async createTracks(input) {
      const items = Array.isArray(input?.items) ? input.items : null;
      if (!items?.length) throw new HttpError(400, 'No tracks given');
      const { musicDir } = await config();
      const playlistId = input.playlistId ? String(input.playlistId) : null;
      return db.mutate(['tracks', 'entries'], (d) => {
        if (playlistId) findItem(d, 'playlist', playlistId);
        const known = new Set(d.tracks.rows.map((t) => t.id));
        const fresh = items.filter((it) => !it?.existingId);
        const newIds = insertTracks(d, fresh, musicDir);
        let k = 0;
        const ids = items.map((it) => (it?.existingId ? String(it.existingId) : newIds[k++])).filter((id) => known.has(id) || newIds.includes(id));
        const added = playlistId ? appendToPlaylist(d, playlistId, ids) : 0;
        return { created: newIds.length, added, ids };
      });
    },

    async updateTrack(id, input) {
      if (!isObject(input)) throw new HttpError(400, 'Expected a JSON object');
      const { musicDir } = await config();
      return db.mutate(['tracks'], (d) => {
        const row = d.tracks.rows.find((t) => t.id === id);
        if (!row) throw new HttpError(404, 'Track not found');
        const details = cleanDetails(input, { partial: true });
        const sources = cleanSources(input, d.tracks.columns, musicDir);
        if (row.origin === 'spotify') {
          const changed = Object.entries(details).some(([k, v]) => v !== row[k]) || ('spotify' in sources && sources.spotify !== row.spotify);
          if (changed) throw new HttpError(403, 'Tracks imported from Spotify can’t be edited (their local file and other links can).');
        }
        addColumns(d.tracks, Object.keys(sources));
        Object.assign(row, details, sources);
        return { ok: true };
      });
    },

    async deleteTracks(input) {
      const ids = new Set(Array.isArray(input?.ids) ? input.ids.map(String) : []);
      if (!ids.size) throw new HttpError(400, 'No tracks given');
      return db.mutate(['tracks', 'entries'], (d) => {
        const before = d.tracks.rows.length;
        d.tracks.rows = d.tracks.rows.filter((t) => !ids.has(t.id));
        d.entries.rows = d.entries.rows.filter((e) => !ids.has(e.track_id));
        return { deleted: before - d.tracks.rows.length };
      });
    },

    async localFile(id) {
      const { musicDir } = await config();
      const row = (await db.load())?.tracks.rows.find((t) => t.id === id);
      return row?.local ? files.resolveLocal(musicDir, row.local) : null;
    },

    async localMatches(id) {
      const { musicDir } = await config();
      const track = (await requireDb()).tracks.rows.find((t) => t.id === id);
      if (!track) throw new HttpError(404, 'Track not found');
      const [start, matches] = await Promise.all([files.guessFolder(musicDir, track), files.suggestFiles(musicDir, track)]);
      return { start, files: matches };
    },

    /** Suggested details (from tags or the path) for one or more local files. */
    async inspectLocal(paths) {
      const list = (Array.isArray(paths) ? paths : [paths]).map(String).filter(Boolean);
      if (!list.length) throw new HttpError(400, 'No files given');
      const { musicDir } = await config();
      const rows = (await db.load())?.tracks.rows ?? [];
      const out = new Array(list.length);
      let next = 0;
      const worker = async () => {
        while (next < list.length) {
          const i = next++;
          try {
            const d = await files.readDetails(musicDir, list[i]);
            out[i] = { ...d, existing: existingFor(rows, musicDir, d) };
          } catch (err) {
            if (!(err instanceof HttpError)) throw err;
            out[i] = { local: list[i], error: err.message };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, list.length) }, worker));
      return out;
    },

    /** Details for a Spotify/YouTube/Bandcamp link (a track, or every track of an album/playlist). */
    async inspectLink(url) {
      if (!oneLine(url)) throw new HttpError(400, 'Paste a link');
      const { musicDir } = await config();
      const result = await linkDetails(oneLine(url));
      const rows = (await db.load())?.tracks.rows ?? [];
      return { ...result, tracks: result.tracks.map((t) => ({ ...t, existing: existingFor(rows, musicDir, t) })) };
    },

    /** Files dropped from the desktop → the matching files in the music folder. */
    async matchDropped(input) {
      const items = Array.isArray(input?.files) ? input.files.slice(0, 500) : null;
      if (!items) throw new HttpError(400, 'No files given');
      return { files: await files.matchDropped(await musicDirOrThrow(), items) };
    },

    // ── Playlists ────────────────────────────────────────────────────────
    async createPlaylist(input) {
      const name = nameOf(input?.name);
      if (!name) throw new HttpError(400, 'Give the playlist a name');
      return db.mutate(['playlists', 'folders'], (d) => {
        const parent = checkFolder(d, input.folderId);
        const id = newId(new Set(d.playlists.rows.map((p) => p.id)), 4);
        const row = { ...blankRow(d.playlists), id, name, description: oneLine(input.description), folder_id: parent, created_at: today() };
        d.playlists.rows.push(row);
        const sibs = children(d, parent).filter((s) => s.row !== row);
        const at = Number.isInteger(input.index) ? Math.max(0, Math.min(input.index, sibs.length)) : sibs.length;
        sibs.splice(at, 0, { kind: 'playlist', row });
        renumber(sibs);
        return { id };
      });
    },

    async updatePlaylist(id, input) {
      if (!isObject(input)) throw new HttpError(400, 'Expected a JSON object');
      return db.mutate(['playlists'], (d) => {
        const p = findItem(d, 'playlist', id).row;
        if ('name' in input) {
          const name = nameOf(input.name);
          if (!name) throw new HttpError(400, 'Give the playlist a name');
          p.name = name;
        }
        if ('description' in input) p.description = oneLine(input.description);
        return { ok: true };
      });
    },

    async deletePlaylists(input) {
      const ids = new Set(Array.isArray(input?.ids) ? input.ids.map(String) : []);
      if (!ids.size) throw new HttpError(400, 'No playlists given');
      return db.mutate(['playlists', 'entries'], (d) => {
        const before = d.playlists.rows.length;
        d.playlists.rows = d.playlists.rows.filter((p) => !ids.has(p.id));
        d.entries.rows = d.entries.rows.filter((e) => !ids.has(e.playlist_id));
        return { deleted: before - d.playlists.rows.length };
      });
    },

    async duplicatePlaylist(id) {
      return db.mutate(['playlists', 'entries', 'folders'], (d) => {
        const src = findItem(d, 'playlist', id).row;
        const newPid = newId(new Set(d.playlists.rows.map((p) => p.id)), 4);
        const row = { ...src, id: newPid, name: `${src.name} (copy)`, created_at: today() };
        d.playlists.rows.push(row);
        const parent = src.folder_id || '';
        const sibs = children(d, parent).filter((s) => s.row !== row);
        sibs.splice(sibs.findIndex((s) => s.row === src) + 1, 0, { kind: 'playlist', row });
        renumber(sibs);
        const entries = d.entries.rows.filter((e) => e.playlist_id === id).map((e) => ({ ...e, playlist_id: newPid }));
        d.entries.rows.push(...entries);
        return { id: newPid };
      });
    },

    /** Appends tracks; ones already in the playlist are skipped. */
    async addToPlaylist(id, input) {
      const ids = Array.isArray(input?.trackIds) ? input.trackIds.map(String) : null;
      if (!ids?.length) throw new HttpError(400, 'No tracks given');
      return db.mutate(['entries'], (d) => {
        findItem(d, 'playlist', id);
        const known = new Set(d.tracks.rows.map((t) => t.id));
        return { added: appendToPlaylist(d, id, ids.filter((t) => known.has(t))) };
      });
    },

    /**
     * Replaces a playlist's tracks (reorder, remove, undo). `from` is the list the change was based
     * on; if the playlist has changed since, nothing is saved.
     */
    async setEntries(id, input) {
      const ids = Array.isArray(input?.trackIds) ? input.trackIds.map(String) : null;
      if (!ids) throw new HttpError(400, 'No tracks given');
      return db.mutate(['entries'], (d) => {
        findItem(d, 'playlist', id);
        const known = new Set(d.tracks.rows.map((t) => t.id));
        rewritePlaylist(d.entries, id, (own) => {
          if (Array.isArray(input.from)) {
            const current = own.filter((e) => known.has(e.track_id)).map((e) => e.track_id);
            if (current.join('\n') !== input.from.map(String).join('\n')) {
              throw new HttpError(409, 'The playlist changed in the meantime. Refresh and try again.');
            }
          }
          const pool = new Map();
          for (const e of own) {
            if (!pool.has(e.track_id)) pool.set(e.track_id, []);
            pool.get(e.track_id).push(e);
          }
          return ids
            .filter((t) => known.has(t))
            .map((t) => pool.get(t)?.shift() ?? { playlist_id: id, track_id: t, added_at: today() });
        });
        return { ok: true };
      });
    },

    // ── Folders and the sidebar order ────────────────────────────────────
    async createFolder(input) {
      const name = nameOf(input?.name);
      if (!name) throw new HttpError(400, 'Give the folder a name');
      return db.mutate(['folders', 'playlists'], (d) => {
        const parent = checkFolder(d, input.parentId);
        const id = 'f' + newId(new Set(d.folders.rows.map((f) => f.id)), 4);
        const row = { ...blankRow(d.folders), id, name, parent_id: parent, created_at: today() };
        d.folders.rows.push(row);
        const sibs = children(d, parent).filter((s) => s.row !== row);
        const at = Number.isInteger(input.index) ? Math.max(0, Math.min(input.index, sibs.length)) : sibs.length;
        sibs.splice(at, 0, { kind: 'folder', row });
        renumber(sibs);
        return { id };
      });
    },

    async updateFolder(id, input) {
      const name = nameOf(input?.name);
      if (!name) throw new HttpError(400, 'Give the folder a name');
      return db.mutate(['folders'], (d) => {
        findItem(d, 'folder', id).row.name = name;
        return { ok: true };
      });
    },

    /** Deletes a folder; what was inside moves up to where the folder was. */
    async deleteFolder(id) {
      return db.mutate(['folders', 'playlists'], (d) => {
        const folder = findItem(d, 'folder', id);
        const parent = parentOf(folder);
        const sibs = children(d, parent);
        const inside = children(d, id);
        for (const item of inside) setParent(item, parent);
        sibs.splice(sibs.findIndex((s) => s.row === folder.row), 1, ...inside);
        renumber(sibs);
        d.folders.rows = d.folders.rows.filter((f) => f.id !== id);
        return { moved: inside.length };
      });
    },

    /** Moves playlists/folders into `parentId` ('' = top level) at `index`, keeping their order. */
    async moveItems(input) {
      const items = Array.isArray(input?.items) ? input.items : null;
      if (!items?.length) throw new HttpError(400, 'Nothing to move');
      return db.mutate(['folders', 'playlists'], (d) => {
        const parent = checkFolder(d, input.parentId);
        const moving = items.map((it) => findItem(d, it?.kind === 'folder' ? 'folder' : 'playlist', String(it?.id)));
        for (const item of moving) {
          if (item.kind !== 'folder') continue;
          for (let p = parent; p; p = d.folders.rows.find((f) => f.id === p)?.parent_id || '') {
            if (p === item.row.id) throw new HttpError(400, 'A folder can’t go inside itself');
          }
        }
        const oldParents = new Set(moving.map(parentOf));
        const sibs = children(d, parent);
        let at = Number.isInteger(input.index) ? input.index : sibs.length;
        // Items moving within the same parent shift the target index when they sat before it.
        at -= sibs.slice(0, Math.max(0, at)).filter((s) => moving.some((m) => m.row === s.row)).length;
        const rest = sibs.filter((s) => !moving.some((m) => m.row === s.row));
        for (const item of moving) setParent(item, parent);
        rest.splice(Math.max(0, Math.min(at, rest.length)), 0, ...moving);
        renumber(rest);
        for (const p of oldParents) if (p !== parent) renumber(children(d, p));
        return { ok: true };
      });
    },

    /** Sorts a folder's contents (or the top level): folders first, then playlists, A–Z. */
    async sortFolder(input) {
      return db.mutate(['folders', 'playlists'], (d) => {
        const parent = checkFolder(d, input?.parentId);
        const sorted = children(d, parent).sort(
          (a, b) => (a.kind === b.kind ? collator.compare(a.row.name, b.row.name) : a.kind === 'folder' ? -1 : 1),
        );
        renumber(sorted);
        return { ok: true };
      });
    },

    // ── Bulk auto-link ───────────────────────────────────────────────────
    async autoLinkPreview(input) {
      const musicDir = await musicDirOrThrow();
      const data = await requireDb();
      const want = Array.isArray(input?.trackIds) ? new Set(input.trackIds.map(String)) : null;
      const rows = [];
      for (const r of data.tracks.rows) {
        if (want && !want.has(r.id)) continue;
        if (r.local && (await files.localStatus(musicDir, r.local)) === 'ok') continue;
        rows.push(r);
      }
      const result = await files.autoLink(musicDir, rows);
      const byId = new Map(rows.map((r) => [r.id, r]));
      return {
        checked: rows.length,
        ...result,
        links: result.links.map((l) => {
          const r = byId.get(l.id);
          return { ...l, title: r.title, artist: r.artist, album: r.album };
        }),
      };
    },

    async autoLinkApply(input) {
      const links = Array.isArray(input?.links) ? input.links : null;
      if (!links) throw new HttpError(400, 'No links given');
      const { musicDir } = await config();
      return db.mutate(['tracks'], (d) => {
        const byId = new Map(d.tracks.rows.map((r) => [r.id, r]));
        let linked = 0;
        for (const l of links) {
          const row = byId.get(String(l?.id));
          const local = files.toStoredLocal(musicDir, oneLine(l?.local));
          if (!row || !local) continue;
          row.local = local;
          linked++;
        }
        return { linked };
      });
    },

    // ── YouTube ──────────────────────────────────────────────────────────
    /** Finds YouTube links for a playlist's tracks ({ playlistId }) or any tracks ({ trackIds, label }). */
    async startYouTube(input) {
      if (job?.status === 'running') throw new HttpError(409, `Already finding YouTube links for ${job.label}`);
      const data = await requireDb();
      let want;
      let label;
      let playlistId = null;
      if (input?.playlistId) {
        const playlist = findItem(data, 'playlist', String(input.playlistId)).row;
        playlistId = playlist.id;
        label = `“${playlist.name}”`;
        want = new Set(data.entries.rows.filter((e) => e.playlist_id === playlistId).map((e) => e.track_id));
      } else if (Array.isArray(input?.trackIds)) {
        want = new Set(input.trackIds.map(String));
        label = `${want.size} selected ${want.size === 1 ? 'track' : 'tracks'}`;
      } else throw new HttpError(400, 'Which tracks?');
      const todo = data.tracks.rows
        .filter((t) => want.has(t.id) && !t.youtube && t.title)
        .map((t) => ({ id: t.id, title: t.title, artist: t.artist }));
      job = {
        id: crypto.randomUUID(),
        kind: 'youtube',
        playlistId,
        label,
        total: todo.length,
        done: 0,
        found: 0,
        missed: 0,
        failed: 0,
        saved: 0,
        status: 'running',
        error: '',
        cancel: false,
      };
      runYouTube(job, todo);
      return jobView();
    },

    job: jobView,

    cancelJob() {
      if (job?.status === 'running') job.cancel = true;
      return jobView();
    },

    // ── Music folder ─────────────────────────────────────────────────────
    async browse(opts) {
      return files.browse((await config()).musicDir, opts);
    },

    async searchFiles(q) {
      return files.searchFiles((await config()).musicDir, q);
    },
  };
}
