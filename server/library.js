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
import { strFromU8, strToU8, zipSync } from 'fflate';
import { createDb, emptyDb, parseTable, TABLES } from './db.js';
import * as files from './files.js';
import {
  bandcampDetails,
  bandcampStream,
  bandcampUrl,
  linkDetails,
  spotifyAvailability,
  spotifyTrackId,
  spotifyTrackPage,
  spotifyUrl,
} from './links.js';
import { ExportError, metaKey, norm, readSpotifyExport } from './spotify.js';
import { albumKey, sameSong, titlesAgree } from './match.js';
import { appleCovers, bandcampCovers, spotifyCovers } from './coversearch.js';
import { createLocalCopies, detectShare } from './localcopies.js';
import { createHealth, HEALTH_SOURCES, STATUS_COLUMN } from './health.js';
import { classify } from './variants.js';
import { createHostPaths } from './hostpaths.js';
import { createSharing, shareLinks } from './sharing.js';
import { createStorage, providerOf, storageConfig } from './s3.js';
import { createSync } from './spotifysync.js';
import { parseLocalUri } from './spotify.js';
import { clean as cleanPlay, createPlays, summarize } from './plays.js';
import { IMPORTED, historyPlays, planHistory, readSpotifyHistory } from './spotifyhistory.js';
import { createArtistArt, mainArtist } from './artistart.js';
import { createInboxStore, libraryIndex, suggester } from './inbox.js';
import { createGenres } from './genres.js';
import { bestSpotifyMatch, checkCredentials, findOnSpotify, searchSpotify } from './spotifyapi.js';
import { judgeVideos, pickVideo, searchYouTube, splitVideoTitle, videoId, watchUrl, youtubeEmbeddable, youtubeLength } from './youtube.js';
import { judgeBandcamp, pickBandcamp, rankBandcamp, searchBandcamp } from './bandcamp.js';
import { soundcloudCheck, soundcloudLink, soundcloudUrl } from './soundcloud.js';
import { createArtCache } from './art.js';
import * as spotifyUser from './spotifyuser.js';
import { LONG_WAIT, adoptLimits, currentLimits, fmtWait, keepLimitsIn, labelOf, liveLimits } from './limits.js';
import { HttpError, expandHome, isInside, isObject, sleep, tildify, unzipLimited, writeAtomic } from './util.js';

/** The sources a track can play from, in the usual order (also the Sources column's). */
const PLAY_SOURCES = ['spotify', 'youtube', 'bandcamp', 'soundcloud', 'local'];
const isPlayOrder = (o) => Array.isArray(o) && o.length === PLAY_SOURCES.length && PLAY_SOURCES.every((s) => o.includes(s));
/**
 * The order tracks play from their sources (Settings → Playback), or the usual one. An order saved
 * before a source was added (SoundCloud) gets it where the usual order has it: after the one before it.
 */
function playOrderOf(settings) {
  const saved = Array.isArray(settings?.playOrder) ? settings.playOrder.filter((s, i, a) => PLAY_SOURCES.includes(s) && a.indexOf(s) === i) : [];
  if (saved.length < 2) return [...PLAY_SOURCES];
  for (const [i, s] of PLAY_SOURCES.entries()) {
    if (saved.includes(s)) continue;
    const before = PLAY_SOURCES.slice(0, i).findLast((x) => saved.includes(x));
    saved.splice(before ? saved.indexOf(before) + 1 : 0, 0, s);
  }
  return saved;
}

const LINK_SOURCES = new Set(['youtube', 'bandcamp', 'soundcloud', 'youtube_music', 'apple_music', 'tidal', 'deezer']);
const CORE = new Set(TABLES.tracks.columns);
const DETAILS = ['title', 'artist', 'album', 'duration'];
/** How a track got into the library; `spotify` (the export) is the only locked one. */
const ADDED_VIA = new Set(['local', 'youtube', 'bandcamp', 'soundcloud', 'spotify_link', 'manual']);

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** Runs `fn` over `list`, `n` at a time. */
async function eachLimit(list, n, fn) {
  let next = 0;
  const worker = async () => {
    while (next < list.length) await fn(list[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, worker));
}
// (The date where Playlister runs, not in UTC: added in the evening, west of UTC, is still today.)
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const oneLine = (v) => String(v ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
const nameOf = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const linkColumns = (columns) =>
  columns.filter((c) => c === 'youtube' || c === 'bandcamp' || c === 'soundcloud' || (!CORE.has(c) && (LINK_SOURCES.has(c) || /_(url|link)$/.test(c))));

/**
 * Links the user removed (or replaced) are remembered in the track's `unlinked` column as
 * "source:key" words, so auto-link never suggests them again.
 */
function linkKey(source, value) {
  const v = String(value ?? '').trim();
  if (!v) return '';
  const key =
    source === 'youtube'
      ? videoId(v)
      : source === 'spotify'
        ? spotifyTrackId(v)
        : source === 'bandcamp'
          ? bandcampUrl(v)
          : source === 'soundcloud'
            ? soundcloudUrl(v)
            : v;
  return key ? `${source}:${encodeURIComponent(key)}` : '';
}
const unlinkedOf = (row) => new Set(String(row?.unlinked ?? '').split(' ').filter(Boolean));
const isUnlinked = (row, source, value) => unlinkedOf(row).has(linkKey(source, value));
/** The track's YouTube video won't play here (its owner doesn't allow other sites, or it's gone). */
const ytBlocked = (row) => Boolean(row?.youtube && row.youtube_status && row.youtube_status !== 'ok');
/** Likewise its SoundCloud track (gone, private, or its owner keeps it on SoundCloud). */
const scBlocked = (row) => Boolean(row?.soundcloud && row.soundcloud_status && row.soundcloud_status !== 'ok');
/** Likewise its Bandcamp track (the page is gone, or the artist no longer lets it stream). */
const bcBlocked = (row) => Boolean(row?.bandcamp && row.bandcamp_status && row.bandcamp_status !== 'ok');
/** A link of `source` that's known not to play here (YouTube's, SoundCloud's and Bandcamp's are checked). */
const linkBlocked = (row, source) =>
  source === 'youtube' ? ytBlocked(row) : source === 'soundcloud' ? scBlocked(row) : source === 'bandcamp' ? bcBlocked(row) : false;
/** The column saying whether a source's link plays here (and its link's key, to tell links apart). */
const STATUS_OF = { youtube: 'youtube_status', soundcloud: 'soundcloud_status', bandcamp: 'bandcamp_status' };
const sameLink = (source, a, b) =>
  source === 'youtube'
    ? videoId(a) === videoId(b)
    : source === 'soundcloud'
      ? soundcloudUrl(a) === soundcloudUrl(b)
      : source === 'bandcamp'
        ? bandcampUrl(a) === bandcampUrl(b)
        : a === b;
/** A verdict without one video (the track's current one, which won't play here). */
function withoutVideo(verdict, id) {
  if (!id || !verdict?.candidates?.some((c) => c.id === id)) return verdict;
  const candidates = verdict.candidates.filter((c) => c.id !== id);
  if (!candidates.length) return { kind: 'none', candidates: [] };
  return { ...verdict, kind: verdict.kind === 'clear' && verdict.candidates[0].id === id ? 'close' : verdict.kind, candidates };
}

/** The user has removed a `source` link from this track before. */
const removedBefore = (row, source) => [...unlinkedOf(row)].some((k) => k.startsWith(`${source}:`));
/** Records a link change made by the user: the old link is remembered, a re-added one forgiven. */
function noteLinkChange(row, source, before, after) {
  const set = unlinkedOf(row);
  const oldKey = linkKey(source, before);
  const newKey = linkKey(source, after);
  if (oldKey && oldKey !== newKey) set.add(oldKey);
  if (newKey) set.delete(newKey);
  row.unlinked = [...set].join(' ');
}
/** A verdict without the candidates the user removed before (a clear match that's gone is no longer clear). */
function withoutUnlinked(verdict, row, source) {
  if (!verdict?.candidates?.length || !row?.unlinked) return verdict;
  const candidates = verdict.candidates.filter((c) => !isUnlinked(row, source, c.id));
  if (!candidates.length) return { kind: 'none', candidates: [] };
  const kind = verdict.kind === 'clear' && candidates[0].id !== verdict.candidates[0].id ? 'close' : verdict.kind;
  return { ...verdict, kind, candidates };
}

const TWIN_SOURCES = ['spotify', 'youtube', 'bandcamp', 'soundcloud', 'local']; // sources a copy of a track can share

/**
 * Other copies of tracks in the library. `same(r)`: tracks with an identical link (the same Spotify
 * track, YouTube video, Bandcamp or SoundCloud track, or file) and a title that agrees, so certainly the same
 * track, followed through (A shares a link with B, B another with C). `alike(r)`: the same song by
 * title, length and artist (see sameSong), not already among `same`.
 */
function twinIndex(rows) {
  const byLink = new Map();
  const byTitle = new Map();
  const push = (map, k, r) => (map.get(k) ?? map.set(k, []).get(k)).push(r);
  for (const r of rows) {
    for (const s of TWIN_SOURCES) {
      const k = linkKey(s, r[s]);
      if (k) push(byLink, k, r);
    }
    const k = norm(r.title);
    if (k) push(byTitle, k, r);
  }
  const groups = new Map();
  const groupOf = (r) => {
    let group = groups.get(r);
    if (group) return group;
    group = [r];
    const seen = new Set(group);
    for (let i = 0; i < group.length; i++) {
      for (const s of TWIN_SOURCES) {
        for (const o of byLink.get(linkKey(s, group[i][s])) ?? []) {
          if (!seen.has(o) && titlesAgree(group[i], o)) {
            seen.add(o);
            group.push(o);
          }
        }
      }
    }
    for (const g of group) groups.set(g, group);
    return group;
  };
  return {
    same: (r) => groupOf(r).filter((o) => o !== r),
    alike: (r) => {
      const same = new Set(groupOf(r));
      return (byTitle.get(norm(r.title)) ?? []).filter((o) => !same.has(o) && sameSong(r, o));
    },
  };
}

/**
 * A pasted SoundCloud share link (on.soundcloud.com/…) becomes the link of the track it leads to
 * (cleanSources keeps tracks' own links only). → `input`, or a copy with the followed link
 */
async function withSoundCloudLink(input) {
  const v = oneLine(input?.soundcloud);
  if (!v || soundcloudUrl(v)) return input;
  const ref = await soundcloudLink(v).catch((err) => {
    if (err.status === 429) throw err;
    return null;
  });
  if (ref?.kind === 'set') throw new HttpError(400, 'That’s a SoundCloud set: link one of its tracks (a set’s link adds all its tracks from the + menu)');
  return ref ? { ...input, soundcloud: ref.url } : input;
}

/** What the page shows as a track's cover after a patch, when that changes it (see coverOf). */
function coverPatch(row, patch) {
  if (patch.art) return { cover: patch.art };
  if (patch.youtube && !row.art && !row.local) return { cover: `https://i.ytimg.com/vi/${videoId(row.youtube)}/mqdefault.jpg` };
  return {};
}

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

// Caches a backup keeps (see backupZip), in .cache: their files, and the pictures' names.
const CACHE_FILES = ['artist-genres.json', 'spotify-pages.json', 'link-checks.json', 'fill-tried.json'];
const PICTURE_FILE = { art: /^[0-9a-f]{20}\.(jpg|png|webp|gif|none)$/, 'artist-art': /^(?:[0-9a-f]{16}\.(jpg|png|webp|gif)|index\.json)$/ };
const PICTURES_MAX = 100_000_000;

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

/** Deletes playlists (noted in `removed`, so a newer Spotify export doesn't bring them back). → how many */
function dropPlaylists(d, ids) {
  const before = d.playlists.rows.length;
  for (const p of d.playlists.rows.filter((x) => ids.has(x.id))) {
    d.removed.rows = d.removed.rows.filter((r) => r.playlist_id !== p.id);
    d.removed.rows.push({ kind: 'playlist', playlist_id: p.id, track_id: '', name: p.export_name || p.name, removed_at: today() });
  }
  const parents = new Set(d.playlists.rows.filter((p) => ids.has(p.id)).map((p) => p.folder_id || ''));
  d.playlists.rows = d.playlists.rows.filter((p) => !ids.has(p.id));
  d.entries.rows = d.entries.rows.filter((e) => !ids.has(e.playlist_id));
  for (const parent of parents) renumber(children(d, parent));
  return before - d.playlists.rows.length;
}

function checkFolder(d, id) {
  if (id && !d.folders.rows.some((f) => f.id === id)) throw new HttpError(404, 'Folder not found');
  return id || '';
}

export function createLibrary({ root, dataDir, musicDir: defaultMusicDir, musicMount = null, filesMount = null, hostPaths = createHostPaths() }) {
  const db = createDb(dataDir);
  files.useIndexCache(path.join(dataDir, '.cache', 'music-index.json'));
  const settingsPath = path.join(dataDir, 'settings.json');
  const backupsDir = path.join(dataDir, 'backups');
  const plays = createPlays(dataDir);
  const inbox = createInboxStore(dataDir); // your Spotify playlist named "Playlister" (inbox.js)
  const genres = createGenres(dataDir);
  // (In a container, the music and data folders as they are on your computer: hostpaths.js. A path
  // from the page is opened as the app sees it; a path for the page is shown as you know it.)
  const hp = hostPaths;
  const abs = (p) => path.resolve(root, expandHome(hp.real(String(p).trim())));
  /** A path the page was shown, or you typed or pasted (data/… too, in a container): the one to open. */
  const fromPage = (p) => (typeof p === 'string' ? hp.real(p.trim()) : p);
  /** …for a file in the music folder, where a relative path is relative to that: only absolute or ~ ones. */
  const musicFromPage = (p) => (typeof p === 'string' && /^(\/|~|[A-Za-z]:[\\/])/.test(p.trim()) ? hp.real(p.trim()) : p);
  /** How paths are shown/saved: as on your computer (hostpaths.js), relative to the project if inside it, else `~/…`. */
  const portable = (p) => hp.hostOf(p) ?? (isInside(root, p) && p !== root ? path.relative(root, p) : tildify(p));
  /** How a path is shown: as on your computer, else with ~. */
  const shown = (p) => hp.shown(p);

  /**
   * A folder listing (files.browse) as you know it, in a container: the music folder named as on
   * your computer; anywhere else (picking a folder or a file), the paths in a mounted folder as on
   * your computer (the page sends them back so: abs and fromPage open them), and your music and the
   * library as the places to start (rather than the container's own home folder, or its empty
   * /media/cdrom and such).
   * Up from a mounted folder is the container's own top folder: where another folder you mount
   * (/downloads, say) is.
   */
  async function hostView(r, musicDir) {
    if (!hp.active || !r) return r;
    if (r.scope === 'music') {
      const name = hp.hostOf(musicDir);
      if (name && r.crumbs?.[0]) r.crumbs[0] = { ...r.crumbs[0], name: path.basename(name) || name };
      return r;
    }
    const m = (p) => (p == null ? p : (hp.hostOf(p) ?? p));
    const mount = [musicMount, dataDir, filesMount].find((d) => d && hp.hostOf(d) && (d === r.path || isInside(d, r.path)));
    let crumbs = r.crumbs;
    if (mount) {
      // From the mounted folder down, as on your computer.
      const top = hp.hostOf(mount);
      crumbs = [{ name: top, path: top }];
      let acc = mount;
      for (const part of path.relative(mount, r.path).split(path.sep).filter(Boolean)) {
        acc = path.join(acc, part);
        crumbs.push({ name: part, path: hp.hostOf(acc) });
      }
    }
    const music = musicMount && hp.hostOf(musicMount);
    const filesHost = filesMount && hp.hostOf(filesMount);
    return {
      ...r,
      path: m(r.path),
      display: mount ? hp.hostOf(r.path) : r.display,
      parent: m(r.parent),
      crumbs,
      entries: r.entries.map((e) => ({ ...e, path: m(e.path) })),
      places: r.places && [
        ...(filesHost ? [{ name: path.basename(filesHost) || filesHost, path: filesHost, icon: 'download' }] : []),
        ...(music ? [{ name: 'Your music', path: music, icon: 'folder' }] : []),
        ...(hp.hostOf(dataDir) ? [{ name: 'Library data', path: hp.hostOf(dataDir), icon: 'library' }] : []),
        ...(await Promise.all(r.places.filter((pl) => pl.icon !== 'home').map(async (pl) => ((await fsp.readdir(pl.path).catch(() => [])).length ? pl : null)))).filter(Boolean),
      ],
    };
  }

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

  // (One change at a time: two at once would each start from the same old settings, and one be lost.)
  let settingsQueue = Promise.resolve();
  function writeSettings(patch) {
    const run = settingsQueue.catch(() => {}).then(() => writeSettingsNow(patch));
    settingsQueue = run;
    return run;
  }
  async function writeSettingsNow(patch) {
    let current = {};
    try {
      const data = JSON.parse(await fsp.readFile(settingsPath, 'utf8'));
      current = isObject(data) ? data : {};
    } catch (err) {
      // (Settings it can't read aren't overwritten with only this change: your keys, music folder
      // and the rest would be gone.)
      if (err.code !== 'ENOENT') throw new HttpError(500, `Playlister can’t read its settings file (${portable(settingsPath)}: ${err.message}). Fix or remove it, then try again`);
    }
    const next = { ...current, ...patch };
    await writeAtomic(settingsPath, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 }); // (your keys are in it)
  }

  /**
   * The music folder: the one chosen in Settings (or, until then, the default). In a container,
   * your music is where the image mounts it (musicMount, /music): a folder chosen outside it (the
   * same library run without Docker, a backup from another computer) that doesn't exist in the
   * container means that one, as long as there's music in it; the setting stays as you chose it.
   * (Not a folder inside /music that's gone, nor one that's there but not answering: those show
   * as not found.) → { musicDir (the one used), chosenMusicDir (the setting, or the default), settings }
   */
  async function config() {
    const settings = await readSettings();
    const chosen = typeof settings.musicDir === 'string' && settings.musicDir.trim() ? abs(settings.musicDir) : defaultMusicDir;
    let musicDir = chosen;
    if (musicMount && !isInside(musicMount, chosen) && (await folderState(chosen)) === 'missing' && (await hasEntries(musicMount))) {
      musicDir = musicMount;
    }
    return { musicDir, chosenMusicDir: chosen, settings };
  }

  async function requireDb() {
    const data = await db.load();
    if (!data) throw new HttpError(409, 'Set up your library first');
    return data;
  }

  // ── Local copies (a music folder on a network share) ──────────────────
  // See localcopies.js: on a share, every linked file is copied to data/local-copies/ in the
  // background and played from there. settings.localCopies: 'auto' (on for a network share,
  // the default), 'always' or 'off'.
  const copies = createLocalCopies({
    dir: path.join(dataDir, 'local-copies'),
    busy: () => files.scanning(),
    onCopied: (key) =>
      db
        .load()
        .then((d) => {
          for (const r of d?.tracks.rows ?? []) if (r.local === key) publish(r.id, { local_copy: copies.has(key) });
        })
        .catch(() => {}),
  });
  let shareOf = null; // { dir, share }: is the music folder on a network share?
  const copiesMode = (settings) => (['always', 'off'].includes(settings.localCopies) ? settings.localCopies : 'auto');
  async function syncCopies() {
    const data = await db.load();
    if (!data) return;
    const { musicDir, settings } = await config();
    if (shareOf?.dir !== musicDir) {
      shareOf = { dir: musicDir, share: await detectShare(musicDir) };
      files.setScanAge(shareOf.share.remote ? 12 * 3600_000 : 10 * 60_000); // (see files.js)
    }
    const mode = copiesMode(settings);
    const on = mode === 'always' || (mode === 'auto' && shareOf.share.remote);
    const wanted = new Map();
    for (const r of data.tracks.rows) {
      const file = r.local && files.resolveLocal(musicDir, r.local);
      if (file) wanted.set(r.local, file);
    }
    await copies.sync(wanted, { on, share: shareOf.share });
  }
  let copiesTimer = 0;
  /** Looks again at what should be copied (after links change), soon. */
  function kickCopies(delay = 1500) {
    clearTimeout(copiesTimer);
    copiesTimer = setTimeout(() => syncCopies().catch(() => {}), delay);
  }

  /**
   * What's at a folder (the music folder, the one mounted in a container). On a network share even
   * this can wait seconds behind a folder scan, so answers are remembered and refreshed in the
   * background (at most once a minute).
   */
  const probes = new Map(); // `${kind} ${dir}` → { value, at, pending }: one look at a time
  async function probe(kind, dir, look) {
    const key = `${kind} ${dir}`;
    let known = probes.get(key);
    if (known && 'value' in known && Date.now() - known.at < 60_000) return known.value;
    if (!known) probes.set(key, (known = {}));
    known.pending ??= look(dir).then((value) => {
      Object.assign(known, { value, at: Date.now(), pending: null });
      return value;
    });
    return 'value' in known ? known.value : known.pending; // (stale, while the new answer comes)
  }
  /** 'ok' (a folder), 'missing' (nothing there, or not a folder) or 'error' (it didn't answer: a share away). */
  const folderState = (dir) =>
    probe('state', dir, (d) =>
      fsp.stat(d).then(
        (st) => (st.isDirectory() ? 'ok' : 'missing'),
        (err) => (err.code === 'ENOENT' || err.code === 'ENOTDIR' ? 'missing' : 'error'),
      ),
    );
  const folderFound = async (dir) => (await folderState(dir)) === 'ok';
  /** The folder has something in it. */
  const hasEntries = (dir) => probe('entries', dir, (d) => fsp.readdir(d).then((names) => names.length > 0, () => false));
  const musicDirFound = folderFound;

  async function musicDirOrThrow() {
    const { musicDir } = await config();
    if (!(await musicDirFound(musicDir))) throw new HttpError(400, 'Choose your local music folder in Settings first');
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
      if (k === 'local') out.local = v ? files.toStoredLocal(musicDir, musicFromPage(v)) : '';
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
      } else if (k === 'soundcloud') {
        // (A share link, on.soundcloud.com/…, was followed to the track before: see withSoundCloudLinks.)
        const url = soundcloudUrl(v);
        if (v && !url) throw new HttpError(400, 'That SoundCloud link doesn’t look like a track link');
        out.soundcloud = url ?? '';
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
              : sources.soundcloud
                ? 'soundcloud'
                : sources.spotify
                  ? 'spotify_link'
                  : 'manual';
      return { ...details, ...sources, id: newId(taken), origin, added_at: today() };
    });
    for (const r of rows) d.tracks.rows.push({ ...blankRow(d.tracks), ...r });
    return rows.map((r) => r.id);
  }

  // ── What you removed (removed.csv): asked about before a newer export brings it back ──
  const removalKey = (playlistId, trackId) => `${playlistId}|${trackId}`;
  function noteRemoved(d, pairs) {
    const have = new Set(d.removed.rows.filter((r) => r.kind === 'track').map((r) => removalKey(r.playlist_id, r.track_id)));
    for (const [playlistId, trackId] of pairs) {
      if (have.has(removalKey(playlistId, trackId))) continue;
      have.add(removalKey(playlistId, trackId));
      d.removed.rows.push({ kind: 'track', playlist_id: playlistId, track_id: trackId, name: '', removed_at: today() });
    }
  }
  /** Tracks (back) in a playlist aren't "removed" any more. */
  function forgetRemoved(d, playlistId, trackIds) {
    const back = new Set(trackIds);
    d.removed.rows = d.removed.rows.filter((r) => !(r.kind === 'track' && r.playlist_id === playlistId && back.has(r.track_id)));
  }

  function appendToPlaylist(d, playlistId, ids, { skipPresent = true } = {}) {
    forgetRemoved(d, playlistId, ids);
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
  /**
   * Which track in the library already uses an item's local file or links: → (t) → { id, title,
   * artist } | null. The library's files and links are read once, for all the items of a request
   * (a 500-track playlist, a folder of files), not once per item.
   */
  function existingIndex(rows, musicDir) {
    const kinds = {
      local: (v) => files.toStoredLocal(musicDir, v),
      youtube: videoId,
      spotify: spotifyTrackId,
      bandcamp: bandcampUrl,
      soundcloud: soundcloudUrl,
    };
    const maps = Object.fromEntries(Object.keys(kinds).map((k) => [k, new Map()]));
    for (const r of rows) {
      for (const [k, keyOf] of Object.entries(kinds)) {
        const key = r[k] && keyOf(r[k]);
        if (key && !maps[k].has(key)) maps[k].set(key, r); // (the first one, as listed)
      }
    }
    return (t) => {
      for (const [k, keyOf] of Object.entries(kinds)) {
        const row = t[k] && maps[k].get(keyOf(t[k]));
        if (row) return { id: row.id, title: row.title, artist: row.artist };
      }
      return null;
    };
  }

  // ── Backups ────────────────────────────────────────────────────────────
  // A backup holds everything needed to get back to exactly where you were on a clean install:
  // the library CSVs, settings (incl. the Spotify API key unless left out), unreviewed auto-link
  // matches, the music-folder scan, and the page's own preferences (sidebar width, open folders…).
  const indexFile = path.join(dataDir, '.cache', 'music-index.json');

  async function backupZip({ prefs = null, includeSecrets = true } = {}) {
    const raw = await db.rawFiles();
    if (!Object.keys(raw).length) throw new HttpError(409, 'There’s nothing to back up yet');
    const data = await db.load();
    const { settings } = await config();
    const entries = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, new Uint8Array(v)]));
    const { spotifyApi, spotifyUser: account, password, shareStorage, ...withoutSecret } = settings;
    const json = (v) => strToU8(JSON.stringify(v, null, 2) + '\n');
    // (Never the password: who may sign in belongs to the install, and a restore doesn't change it.)
    void password;
    entries['settings.json'] = json(includeSecrets ? { ...withoutSecret, spotifyApi, spotifyUser: account, shareStorage } : withoutSecret);
    if (job?.proposals?.some((p) => !p.linked)) {
      const { cancel, ...rest } = job;
      entries['autolink-review.json'] = json({ ...rest, status: rest.status === 'running' ? 'cancelled' : rest.status });
    }
    if (Object.values(memory).some((list) => Object.keys(list).length)) entries['autolink-memory.json'] = json(memory);
    const scan = await fsp.readFile(indexFile).catch(() => null);
    if (scan) entries['music-index.json'] = new Uint8Array(scan);
    const history = await plays.raw();
    if (history) entries['plays.csv'] = new Uint8Array(history);
    const inboxCsv = await inbox.raw();
    if (inboxCsv) entries['inbox.csv'] = new Uint8Array(inboxCsv);
    const healthCsv = await health.raw();
    if (healthCsv) entries['link-health.csv'] = new Uint8Array(healthCsv);
    const backupLinks = await health.rawBackups();
    if (backupLinks) entries['backup-links.json'] = strToU8(backupLinks);
    const shared = await sharing.raw();
    if (shared) entries['shares.json'] = strToU8(shared);
    const synced = await sync.raw();
    if (synced) entries['spotify-sync.json'] = strToU8(synced);
    // What took fetching, one thing at a time and some slowly: artists' genres, Spotify's pages
    // behind the clickable names, when each link was last checked, lookups that found nothing, and
    // (up to 100 MB) local files' covers and artists' pictures. A restore puts them back, so they
    // aren't fetched all over again. (Pictures go in as they are: they don't compress.)
    for (const name of CACHE_FILES) {
      const buf = await fsp.readFile(path.join(dataDir, '.cache', name)).catch(() => null);
      if (buf) entries[`cache/${name}`] = new Uint8Array(buf);
    }
    const pictures = [];
    let pictureBytes = 0;
    for (const sub of ['art', 'artist-art']) {
      for (const name of await fsp.readdir(path.join(dataDir, '.cache', sub)).catch(() => [])) {
        const file = path.join(dataDir, '.cache', sub, name);
        const st = await fsp.stat(file).catch(() => null);
        if (st?.isFile() && PICTURE_FILE[sub].test(name)) {
          pictures.push([`cache/${sub}/${name}`, file]);
          pictureBytes += st.size;
        }
      }
    }
    // The waits services asked for (Spotify, YouTube, Bandcamp…): a restore on this same computer
    // can take them back, so it doesn't ask again too soon (and get made to wait longer).
    const waits = liveLimits();
    if (waits) entries['limits.json'] = json(waits);
    const picturesIncluded = pictureBytes <= PICTURES_MAX;
    if (picturesIncluded) {
      for (const [key, file] of pictures) {
        const buf = await fsp.readFile(file).catch(() => null);
        if (buf) entries[key] = [new Uint8Array(buf), { level: 0 }];
      }
    }
    if (isObject(prefs)) entries['ui-prefs.json'] = json(prefs);
    entries['manifest.json'] = json({
      app: 'playlister',
      version: 3,
      created_at: new Date().toISOString(),
      tracks: data?.tracks.rows.length ?? 0,
      playlists: data?.playlists.rows.length ?? 0,
      folders: data?.folders.rows.length ?? 0,
      spotifyApiIncluded: Boolean(includeSecrets && spotifyApi),
      shareStorageIncluded: Boolean(includeSecrets && shareStorage),
      // (Over 100 MB of covers and artists' pictures: left out, fetched again after a restore.)
      picturesIncluded,
      files: Object.keys(entries).sort(),
    });
    return zipSync(entries, { level: 6, mtime: new Date() });
  }

  const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, '').replace(/[:T]/g, '-');

  // ── Storage (for Stats) ────────────────────────────────────────────────
  /** Files and bytes under a folder (none if it isn't there). */
  async function folderUse(dir) {
    let files = 0;
    let bytes = 0;
    const entries = await fsp.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (!e.isFile()) continue;
      const st = await fsp.stat(path.join(e.parentPath ?? e.path, e.name)).catch(() => null);
      if (st) {
        files++;
        bytes += st.size;
      }
    }
    return { files, bytes };
  }
  const sizeOf = async (file) => (await fsp.stat(file).catch(() => null))?.size ?? 0;

  /** What Playlister keeps on this computer, and the music folder's last scan. (Kept for half a minute.) */
  let storageSeen = null;
  async function storageUse() {
    if (storageSeen && Date.now() - storageSeen.at < 30_000) return storageSeen.value;
    const { musicDir } = await config();
    const cacheDir = path.join(dataDir, '.cache');
    const [library, history, settingsBytes, copied, covers, cache, backups, st, scan, found] = await Promise.all([
      Promise.all(Object.values(TABLES).map((t) => sizeOf(path.join(dataDir, t.file)))).then((s) => s.reduce((a, b) => a + b, 0)),
      sizeOf(plays.file),
      sizeOf(path.join(dataDir, 'settings.json')),
      folderUse(path.join(dataDir, 'local-copies', 'files')),
      Promise.all([folderUse(path.join(cacheDir, 'art')), folderUse(path.join(cacheDir, 'artist-art'))]).then(([a, b]) => ({ files: a.files + b.files, bytes: a.bytes + b.bytes })),
      folderUse(cacheDir),
      folderUse(backupsDir),
      fsp.statfs(dataDir).catch(() => null),
      files.indexInfo(musicDir),
      musicDirFound(musicDir),
    ]);
    const value = {
      dataPath: shown(dataDir),
      library: library + settingsBytes,
      plays: history,
      copies: copied,
      covers,
      cache: { files: cache.files - covers.files, bytes: cache.bytes - covers.bytes }, // (besides covers and artist pictures)
      backups,
      free: st ? st.bavail * st.bsize : null,
      disk: st ? st.blocks * st.bsize : null,
      music: { path: shown(musicDir), found, files: scan?.files ?? null, scannedAt: scan?.at ? new Date(scan.at).toISOString() : null, remote: Boolean(copies.view().remote) },
    };
    storageSeen = { at: Date.now(), value };
    return value;
  }

  /** Saves a backup into data/backups/ (done automatically before anything destructive). */
  /**
   * Your Spotify listening history ({ files: [paths] }, see spotifyhistory.js) into the play log; with
   * `dryRun`, only what it would add. → { files, ignored, streams, plays, short, private, other,
   *   first, last, added, already, seconds, matched }
   */
  async function addSpotifyHistory(input, { dryRun = false } = {}) {
    if (!isObject(input)) throw new HttpError(400, 'Expected a JSON object');
    const { files, ignored, streams } = await readSpotifyHistory((Array.isArray(input.files) ? input.files : [input.files]).map(fromPage));
    const { plays: found, counts } = historyPlays(streams, (await db.load())?.tracks.rows ?? []);
    const valid = found.map(cleanPlay).filter(Boolean);
    const { changed, ...summary } = await plays.rewrite((current) => {
      const plan = planHistory(current, valid);
      if (!dryRun) {
        for (const id of plan.replace) current.delete(id);
        for (const p of plan.add) current.set(p.id, cleanPlay(p));
      }
      const fresh = plan.add.length - plan.replace.length; // (a replaced play was there already)
      let first = Infinity;
      let last = -Infinity;
      for (const p of valid) {
        first = Math.min(first, p.at);
        last = Math.max(last, p.at);
      }
      return {
        changed: !dryRun && plan.add.length > 0,
        files,
        ignored,
        streams: counts.streams,
        plays: valid.length,
        short: counts.short,
        private: counts.private,
        other: counts.other,
        first: valid.length ? new Date(first).toISOString() : null,
        last: valid.length ? new Date(last).toISOString() : null,
        added: fresh,
        already: plan.already + plan.replace.length,
        seconds: plan.add.reduce((n, p) => n + p.seconds, 0),
        matched: plan.add.filter((p) => p.track_id).length,
      };
    });
    return summary;
  }

  /** Of these plays, the ones added from Spotify's history: { plays, first, last } */
  function importedFrom(history) {
    const out = { plays: 0, first: null, last: null };
    for (const p of history) {
      if (!IMPORTED.test(p.id)) continue;
      out.plays++;
      out.first ??= p.played_at;
      out.last = p.played_at;
    }
    return out;
  }

  async function saveBackup(reason) {
    const file = path.join(backupsDir, `playlister-${stamp()}-${reason}.zip`);
    await writeAtomic(file, await backupZip({ includeSecrets: true }), { mode: 0o600 }); // (with your keys)
    return file;
  }

  // ── Spotify import helpers ─────────────────────────────────────────────
  /**
   * What importing an export into the current library would do: new playlists, tracks missing
   * from existing ones, and what you removed before (asked about separately). Playlists match by
   * the name they had in the export (then by name); tracks by id, Spotify link, then
   * title/artist/album.
   */
  async function planImport(file) {
    if (!oneLine(file)) throw new HttpError(400, 'Choose my_spotify_data.zip or Playlist1.json');
    const exp = await readExport(file);
    const data = await requireDb();
    const byId = new Map(data.tracks.rows.map((r) => [r.id, r]));
    const bySpotify = new Map();
    const byMeta = new Map();
    for (const r of data.tracks.rows) {
      const sid = spotifyTrackId(r.spotify);
      if (sid && !bySpotify.has(sid)) bySpotify.set(sid, r.id);
      if (!byMeta.has(metaKey(r))) byMeta.set(metaKey(r), r.id);
    }
    const trackInfo = new Map(); // export track id → its details (for new tracks and the summary)
    const resolve = (t) => {
      const sid = spotifyTrackId(t.spotify);
      const id = byId.has(t.id) ? t.id : (sid && bySpotify.get(sid)) || (!sid && byMeta.get(metaKey(t))) || t.id;
      trackInfo.set(id, byId.get(id) ?? t);
      return id;
    };
    const exportTracks = new Map(exp.tracks.map((t) => [t.id, t]));
    const inPlaylist = new Map();
    for (const e of data.entries.rows) {
      if (!inPlaylist.has(e.playlist_id)) inPlaylist.set(e.playlist_id, new Set());
      inPlaylist.get(e.playlist_id).add(e.track_id);
    }
    const removedTracks = new Set(data.removed.rows.filter((r) => r.kind === 'track').map((r) => removalKey(r.playlist_id, r.track_id)));
    const deletedNames = new Set(data.removed.rows.filter((r) => r.kind === 'playlist').map((r) => r.name));
    const plan = { newPlaylists: [], updates: [], removedBefore: [], deletedPlaylists: [], unchanged: 0, matchedNames: [], trackInfo, synced: 0 };
    // (Playlists Spotify Sync keeps up to date are left alone: it's newer than any export.)
    const synced = new Set(data.playlists.rows.filter((x) => sync.isSynced(x.id)).map((x) => x.id));
    const syncedNames = new Set(data.playlists.rows.filter((x) => synced.has(x.id)).map((x) => x.name.toLowerCase()));
    // (Each export playlist matches a different one here: two named "Mix" are two playlists.)
    const claimed = new Set();
    const free = (x) => !claimed.has(x.id);
    for (const p of exp.playlists) {
      const items = p.items.map((it) => ({ id: resolve(exportTracks.get(it.id)), added_at: it.added_at }));
      const match =
        data.playlists.rows.find((x) => free(x) && x.export_name === p.name) ??
        data.playlists.rows.find((x) => free(x) && !x.export_name && x.name === p.name) ??
        data.playlists.rows.find((x) => free(x) && x.name === p.name);
      if (match) claimed.add(match.id);
      if ((match && synced.has(match.id)) || (!match && syncedNames.has(p.name.toLowerCase()))) {
        plan.synced++;
        continue;
      }
      if (!match) {
        (deletedNames.has(p.name) ? plan.deletedPlaylists : plan.newPlaylists).push({ name: p.name, description: p.description, items });
        continue;
      }
      plan.matchedNames.push([match.id, p.name]);
      const have = inPlaylist.get(match.id) ?? new Set();
      const seen = new Set();
      const add = [];
      const removed = [];
      for (const it of items) {
        if (have.has(it.id) || seen.has(it.id)) continue;
        seen.add(it.id);
        (removedTracks.has(removalKey(match.id, it.id)) ? removed : add).push(it);
      }
      if (add.length) plan.updates.push({ playlistId: match.id, name: match.name, items: add });
      if (removed.length) plan.removedBefore.push({ playlistId: match.id, name: match.name, items: removed });
      if (!add.length && !removed.length) plan.unchanged++;
    }
    const applied = [...plan.newPlaylists, ...plan.updates].flatMap((p) => p.items.map((it) => it.id));
    plan.newTrackCount = new Set(applied.filter((id) => !byId.has(id))).size;
    return { exp, plan };
  }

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
    newest: exp.newest || null,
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

  // ── Spotify Web API credentials (optional; for Spotify auto-link) ──────
  // Settings → Spotify API, kept in settings.json (and in backups, with their credentials).
  async function spotifyCreds() {
    const { settings } = await config();
    const saved = isObject(settings.spotifyApi) ? settings.spotifyApi : null;
    return saved?.clientId && saved?.clientSecret ? { clientId: String(saved.clientId), clientSecret: String(saved.clientSecret) } : null;
  }

  // ── Your Spotify account (optional; for "add what I'm playing") ────────
  let access = null; // { accessToken, expiresAt }
  const logins = new Map(); // state → { redirectUri, origin, at }
  async function accountToken() {
    const creds = await spotifyCreds();
    const saved = (await readSettings()).spotifyUser;
    if (!creds || !saved?.refreshToken) throw new HttpError(409, 'Connect your Spotify account in Settings first');
    if (access && access.expiresAt > Date.now()) return access.accessToken;
    const t = await spotifyUser.refreshAccess(creds, saved.refreshToken);
    access = { accessToken: t.accessToken, expiresAt: t.expiresAt };
    if (t.refreshToken !== saved.refreshToken) await writeSettings({ spotifyUser: { ...saved, refreshToken: t.refreshToken } });
    return access.accessToken;
  }

  // ── The inbox: your Spotify playlist named "Playlister" (inbox.js) ──────
  // Checked a little after start, then every half hour, and each time you open Home. In the
  // background, the playlist's tracks are read again only when Spotify says it changed (its
  // snapshot_id); opening Home reads them every time, because the snapshot_id in Spotify's list of
  // your playlists can lag behind tracks you've just added.
  const INBOX_NAME = 'playlister';
  const inboxMetaFile = path.join(dataDir, '.cache', 'spotify-inbox.json');
  let inboxMeta = null; // { userId, found, playlistId, name, public, snapshot, total, checkedAt, error }
  let inboxCheck = null;
  const loadInboxMeta = async () => (inboxMeta ??= await fsp.readFile(inboxMetaFile, 'utf8').then(JSON.parse, () => ({})));
  /** Another Spotify account (or none): its access token and where its inbox playlist is go. */
  async function forgetAccount() {
    access = null;
    inboxMeta = {};
    await writeAtomic(inboxMetaFile, '{}').catch(() => {});
  }
  async function saveInboxMeta(patch) {
    inboxMeta = { ...(await loadInboxMeta()), ...patch };
    await writeAtomic(inboxMetaFile, JSON.stringify(inboxMeta)).catch(() => {});
  }

  /** Which playlists each track is in: track id → [playlist ids]. */
  function listsByTrack(data) {
    const out = new Map();
    const ids = new Set((data?.playlists.rows ?? []).map((p) => p.id));
    for (const e of data?.entries.rows ?? []) {
      if (!ids.has(e.playlist_id)) continue;
      const l = out.get(e.track_id);
      if (!l) out.set(e.track_id, [e.playlist_id]);
      else if (!l.includes(e.playlist_id)) l.push(e.playlist_id);
    }
    return out;
  }

  /** Reads the inbox playlist on Spotify and notes the tracks not seen before. */
  function checkInbox({ force = false } = {}) {
    inboxCheck ??= (async () => {
      await loadInboxMeta();
      try {
        const token = await accountToken();
        if (!inboxMeta.userId) await saveInboxMeta({ userId: (await spotifyUser.me(token))?.id ?? '' });
        const named = (await spotifyUser.myPlaylists(token)).filter((p) => p.name.trim().toLowerCase() === INBOX_NAME);
        const pl = named.find((p) => p.owner === inboxMeta.userId);
        if (!pl) return await saveInboxMeta({ found: false, followedOnly: named.length > 0, checkedAt: Date.now(), error: '', reconnect: false });
        if (!force && pl.id === inboxMeta.playlistId && pl.snapshot && pl.snapshot === inboxMeta.snapshot) {
          return await saveInboxMeta({ found: true, checkedAt: Date.now(), error: '', reconnect: false });
        }
        const items = await spotifyUser.playlistTracks(token, pl.id);
        const fresh = await recordInbox(items);
        await saveInboxMeta({ found: true, followedOnly: false, playlistId: pl.id, name: pl.name, public: pl.public, snapshot: pl.snapshot, total: items.length, lastNew: fresh, checkedAt: Date.now(), error: '', reconnect: false });
      } catch (err) {
        // (Not connected isn't an error: Home says how to set it up.)
        const refused = err.status === 403 || err.status === 401;
        await saveInboxMeta({
          checkedAt: Date.now(),
          reconnect: refused,
          error:
            err.status === 409
              ? ''
              : refused
                ? 'Spotify didn’t let Playlister read your playlists. Connect your account again, and allow it.'
                : err.message,
        });
      }
    })().finally(() => {
      inboxCheck = null;
    });
    return inboxCheck;
  }
  const inboxStart = setTimeout(() => checkInbox().catch(() => {}), 15_000);
  const inboxEvery = setInterval(() => checkInbox().catch(() => {}), 30 * 60_000);
  inboxStart.unref?.();
  inboxEvery.unref?.();

  /** Notes tracks of the inbox playlist not seen before: already in a playlist, or a task. → how many */
  async function recordInbox(items) {
    const data = await db.load();
    const find = libraryIndex(data?.tracks.rows ?? []);
    const inLists = listsByTrack(data);
    const now = new Date().toISOString();
    const { added } = await inbox.change((rows) => {
      let n = 0;
      for (const it of items) {
        if (rows.has(it.id)) continue; // (seen before: whatever became of it stands)
        const t = find({ spotify_id: it.id, title: it.title, artist: it.artist });
        const pl = (t && inLists.get(t.id)) || [];
        rows.set(it.id, {
          spotify_id: it.id,
          title: it.title,
          artist: it.artist,
          album: it.album,
          duration: it.duration ? String(it.duration) : '',
          art: it.art,
          added_at: it.addedAt,
          seen_at: now,
          status: pl.length ? 'already' : 'pending',
          track_id: t?.id ?? '',
          playlist_ids: pl.join(' '),
          handled_at: pl.length ? now : '',
        });
        n++;
      }
      return { changed: n > 0, added: n };
    });
    return added;
  }

  /** Tasks you've done another way (put the track into a playlist yourself) count as done. */
  async function settleInbox() {
    const data = await db.load();
    if (!data) return inbox.load();
    // (Nothing waiting: nothing to settle, and no need to index the whole library to find out.)
    const before = await inbox.load();
    if (![...before.values()].some((r) => r.status === 'pending')) return before;
    const byId = new Map(data.tracks.rows.map((r) => [r.id, r]));
    const find = libraryIndex(data.tracks.rows);
    const inLists = listsByTrack(data);
    await inbox.change((rows) => {
      let changed = false;
      const now = new Date().toISOString();
      for (const r of rows.values()) {
        if (r.status !== 'pending') continue;
        const t = byId.get(r.track_id) ?? find(r);
        const pl = t ? inLists.get(t.id) : null;
        if (pl?.length) Object.assign(r, { status: 'already', track_id: t.id, playlist_ids: pl.join(' '), handled_at: now });
        else if ((t?.id ?? '') === r.track_id) continue;
        else r.track_id = t?.id ?? '';
        changed = true;
      }
      return { changed };
    });
    return inbox.load();
  }

  /** Where Home's inbox stands: set up, found, checked, and how many tracks are waiting. */
  async function inboxSummary() {
    const [meta, settings, rows] = await Promise.all([loadInboxMeta(), readSettings(), settleInbox()]);
    const counts = { pending: 0, already: 0, added: 0, dismissed: 0 };
    const waiting = [];
    for (const r of rows.values()) {
      counts[r.status]++;
      if (r.status === 'pending') waiting.push(r);
    }
    waiting.sort((a, b) => String(b.added_at).localeCompare(String(a.added_at)));
    return {
      keySet: Boolean(await spotifyCreds()),
      connected: Boolean(settings.spotifyUser?.refreshToken),
      found: Boolean(meta.found),
      followedOnly: Boolean(meta.followedOnly),
      name: meta.name ?? '',
      public: meta.public !== false,
      playlistUrl: meta.playlistId ? `https://open.spotify.com/playlist/${meta.playlistId}` : '',
      total: meta.total ?? 0,
      checkedAt: meta.checkedAt ? new Date(meta.checkedAt).toISOString() : null,
      checking: Boolean(inboxCheck),
      error: meta.error ?? '',
      reconnect: Boolean(meta.reconnect),
      counts,
      waiting: waiting.slice(0, 6).map((r) => ({ id: r.spotify_id, title: r.title, artist: r.artist, art: r.art })),
    };
  }

  // ── Auto-link for YouTube / Spotify (one background job at a time) ─────
  // The job searches the platform for each track and collects proposals; nothing is saved until
  // the user reviews them. Proposals are kept in .cache/ so a restart doesn't lose them.
  // Candidates look the same for both: { id, title, sub, seconds, thumb, by }.
  const reviewFile = path.join(dataDir, '.cache', 'autolink-review.json');
  keepLimitsIn(path.join(dataDir, '.cache', 'limits.json')); // waits services asked for survive restarts
  const covers = createArtCache(path.join(dataDir, '.cache', 'art')); // local files' cover art
  const artists = createArtistArt({
    dir: path.join(dataDir, '.cache', 'artist-art'),
    tracks: async () => (await db.load())?.tracks.rows ?? [],
    musicDir: async () => (await config()).musicDir,
    trackPage: (sid) => trackPage(sid),
  });
  let job = null;
  const counts = (list) => {
    const c = { clear: 0, veryclose: 0, close: 0, weak: 0 };
    for (const p of list) if (!p.linked) c[p.kind]++;
    return c;
  };
  const jobView = () =>
    job && {
      id: job.id,
      kind: 'link',
      source: job.source,
      playlistId: job.playlistId,
      label: job.label,
      total: job.total,
      done: job.done,
      none: job.none,
      fine: job.fine ?? 0,
      reused: job.reused ?? 0,
      failed: job.failed,
      pending: job.proposals.filter((p) => !p.linked).length,
      linked: job.proposals.filter((p) => p.linked).length,
      ...counts(job.proposals),
      status: job.status,
      error: job.error,
      waiting: waitingView(job.waiting),
      unsearched: job.unsearched ?? 0,
      copies: job.copies ?? 0, // matches from other copies of the song in the library
      blocked: waitingView(job.blocked),
    };

  const saveReview = () => {
    if (!job) return writeAtomic(reviewFile, 'null').catch(() => {});
    const { cancel, ...rest } = job;
    return writeAtomic(reviewFile, JSON.stringify(rest)).catch(() => {});
  };

  /**
   * Picks up unreviewed matches saved before a restart. Also done again later while there are
   * none: when the dev server restarts, the old library may save them after the new one started.
   */
  let reviewSig = '';
  async function pickUpReview() {
    if (job) return;
    const st = await fsp.stat(reviewFile).catch(() => null);
    const sig = st ? `${st.mtimeMs}:${st.size}` : '';
    if (!sig || sig === reviewSig) return;
    reviewSig = sig;
    const saved = await fsp.readFile(reviewFile, 'utf8').then(JSON.parse, () => null);
    if (!job && saved?.proposals?.some((p) => !p.linked)) {
      job = { ...saved, status: saved.status === 'running' ? 'cancelled' : saved.status, cancel: false };
    }
  }
  pickUpReview();

  // ── Remembered search results (per platform, per track) ───────────────
  // Every auto-link search result (found or not) is kept for 30 days, so running auto-link again,
  // or opening a playlist (quiet YouTube linking), reuses it instead of searching again. It's
  // keyed on the track's details: editing a title/artist/album searches afresh.
  const memoryFile = path.join(dataDir, '.cache', 'autolink-memory.json');
  const MEMORY_MS = 30 * 24 * 3600_000;
  let memory = {}; // { [source]: { [trackId]: { key, at, kind, candidates } } }
  let memoryTimer = null;
  const memoKey = (source, t) =>
    [t.artist, t.title, t.album, source === 'spotify' ? (spotifyTrackId(t.spotify) ?? '') : '']
      .map((x) => String(x ?? '').trim().toLowerCase())
      .join('|');

  function recall(source, t) {
    const m = memory[source]?.[t.id];
    return m && m.key === memoKey(source, t) && Date.now() - m.at < MEMORY_MS ? m : null;
  }
  function remember(source, t, verdict) {
    (memory[source] ??= {})[t.id] = { key: memoKey(source, t), at: Date.now(), kind: verdict.kind, candidates: verdict.candidates ?? [] };
    saveMemorySoon();
  }
  /** A verdict without what this track can't use: links its user removed, and its own link that won't play here. */
  function usableFor(verdict, t, source) {
    const v = withoutUnlinked(verdict, t, source);
    if (source === 'youtube') return ytBlocked(t) ? withoutVideo(v, videoId(t.youtube)) : v;
    if (source === 'bandcamp') return bcBlocked(t) ? withoutVideo(v, bandcampUrl(t.bandcamp)) : v;
    return withoutVideo(v, spotifyTrackId(t.spotify));
  }
  /**
   * What a search for another copy of the song (`twins`, see twinIndex) found, for a track that
   * wasn't searched itself: one search does for every copy. `since`: only searches from then on.
   * "Nothing found" only counts for a copy that would be searched with the same words.
   */
  function recallTwin(source, t, twins, since = 0) {
    if (source === 'spotify' && t.spotify && !t.spotify_status) return null; // (its own link is checked first)
    for (const o of twins) {
      const m = recall(source, o);
      if (!m || m.at < since) continue;
      if (!m.candidates.length) {
        if (norm(o.title) === norm(t.title) && norm(o.artist) === norm(t.artist)) return m;
        continue;
      }
      const v = usableFor(m, t, source);
      if (!v.candidates.length) continue;
      if (norm(o.album) === norm(t.album)) return v;
      // (On another album: "same album" was about the copy searched for.)
      return { ...v, candidates: v.candidates.map((c) => ({ ...c, by: (c.by ?? []).filter((x) => x !== 'album' && x !== 'same album') })) };
    }
    return null;
  }
  const forgotten = new Set(); // `source|id` forgotten since the last save (so a merge doesn't bring them back)
  function forget(source, ids) {
    for (const id of ids) {
      delete memory[source]?.[id];
      forgotten.add(`${source}|${id}`);
    }
    saveMemorySoon();
  }
  /**
   * Saves the remembered results. It merges with what's on disk first: when the dev server
   * restarts, the new library may start before the old one has saved its last results, and
   * writing over them would lose them. `replace` (start over, restore) writes exactly this.
   */
  async function saveMemory({ replace = false } = {}) {
    clearTimeout(memoryTimer);
    if (!replace) {
      const disk = await fsp.readFile(memoryFile, 'utf8').then(JSON.parse, () => null);
      for (const [source, list] of Object.entries(isObject(disk) ? disk : {})) {
        memory[source] ??= {};
        for (const [id, m] of Object.entries(isObject(list) ? list : {})) {
          if (!(id in memory[source]) && !forgotten.has(`${source}|${id}`)) memory[source][id] = m;
        }
      }
    }
    forgotten.clear();
    const now = Date.now();
    for (const list of Object.values(memory)) for (const [id, m] of Object.entries(list)) if (now - m.at >= MEMORY_MS) delete list[id];
    return writeAtomic(memoryFile, JSON.stringify(memory)).catch(() => {});
  }
  // Saved a moment after a verdict, but at most every 20 s: an auto-link run gives one every second
  // or two. (A run that ends, or a server that stops, saves at once; a verdict lost to a crash is
  // only looked up again.)
  let memorySavedAt = 0;
  function saveMemorySoon() {
    clearTimeout(memoryTimer);
    memoryTimer = setTimeout(
      () => {
        memorySavedAt = Date.now();
        saveMemory();
      },
      Math.max(1500, 20_000 - (Date.now() - memorySavedAt)),
    );
  }
  fsp
    .readFile(memoryFile, 'utf8')
    .then((text) => {
      const saved = JSON.parse(text);
      if (!isObject(saved)) return;
      for (const [source, list] of Object.entries(saved)) memory[source] = { ...list, ...memory[source] };
    })
    .catch(() => {});

  /**
   * Background work a service asked to slow down (429) waits it out, visibly (the page shows
   * "resuming in …"), then carries on with the same track. Stopping it ends the wait.
   */
  async function pauseFor(work, err) {
    const ms = Math.max(1000, err.retryAfter || 30_000);
    if (ms > LONG_WAIT) {
      // Hours, sometimes (Spotify does that to apps that asked too often): stop rather than sit there.
      throw new Error(
        `${labelOf(err.service ?? '')} asked Playlister to wait ${fmtWait(ms)} before searching again. What was found so far is kept: auto-link again after that.`,
      );
    }
    work.waiting = { service: labelOf(err.service ?? ''), until: Date.now() + ms };
    while (!work.cancel && Date.now() < work.waiting.until) await sleep(1000);
    work.waiting = null;
  }
  const waitingView = (w) => (w && w.until > Date.now() ? { service: w.service, seconds: Math.ceil((w.until - Date.now()) / 1000) } : null);

  /** How each platform looks a track up, and how long to wait between lookups. */
  const searchers = {
    youtube: {
      label: 'YouTube',
      pause: () => 300 + Math.random() * 300, // be gentle with the public search page
      async find(t) {
        // (Not the video the track has now if it won't play here: another one.)
        const avoid = ytBlocked(t) ? videoId(t.youtube) : null;
        const found = (await searchYouTube(`${t.artist} ${files.coreTitle(t.title)}`.trim())).filter((v) => v.id !== avoid);
        const verdict = judgeVideos(found, t);
        return {
          ...verdict,
          candidates: verdict.candidates.map((c) => ({
            id: c.id,
            title: c.title,
            sub: c.channel,
            seconds: c.seconds,
            thumb: `https://i.ytimg.com/vi/${c.id}/mqdefault.jpg`,
            by: c.by,
          })),
        };
      },
    },
    bandcamp: {
      label: 'Bandcamp',
      pause: () => 800 + Math.random() * 400, // Bandcamp's own search box's endpoint: gently
      async find(t) {
        const artist = String(t.artist ?? '').split(/\s*(?:,|;|&)\s*/)[0];
        const results = await searchBandcamp(`${artist} ${files.coreTitle(t.title)}`.trim(), t);
        // (The best result's length, from its page, when the track's own is known.)
        return judgeBandcamp(results, t, { lengthOf: async (url) => (await bandcampDetails(url)).tracks?.[0]?.duration || 0 });
      },
    },
    spotify: {
      label: 'Spotify',
      pause: () => 120,
      async find(t, creds, statuses) {
        const current = spotifyTrackId(t.spotify);
        if (current && !t.spotify_status) {
          // Linked but never checked: only look for another version if this one won't play.
          const a = await spotifyAvailability(current);
          statuses.set(t.id, checkResult(current, a));
          if (a.playable) return { kind: 'skip', candidates: [] };
        }
        const verdict = await findOnSpotify(creds, t);
        if (verdict.kind === 'none') return verdict;
        // Never propose the link that doesn't play, and make sure the proposal does play here.
        const cands = verdict.candidates.filter((c) => c.id !== current);
        for (const c of cands.slice(0, 3)) {
          const a = await spotifyAvailability(c.id).catch(() => null);
          if (a?.playable) {
            c.playable = true;
            break;
          }
          if (a) {
            c.unplayable = true;
            c.by = [...c.by, 'not playable here'];
          }
        }
        const ordered = [...cands.filter((c) => !c.unplayable), ...cands.filter((c) => c.unplayable)];
        if (!ordered.length) return { kind: 'none', candidates: [] };
        let kind = verdict.kind;
        if (ordered[0].unplayable) kind = 'weak';
        else if (kind === 'clear' && ordered[0].id !== verdict.candidates[0]?.id) kind = 'close';
        return { kind, candidates: ordered };
      },
    },
  };

  // ── Background changes feed ────────────────────────────────────────────
  // Work that happens on its own (filling in lengths, quiet linking, Spotify checks) is published
  // here as small per-track patches, so the page can apply them without reloading the library.
  const feed = { epoch: crypto.randomUUID().slice(0, 8), log: [] };
  // (…and a count of the times Spotify Sync changed playlists here: the page reloads for those.)
  let syncRev = 0;
  const cursor = () => `${feed.epoch}:${feed.log.length}:${syncRev}`;
  function publish(id, patch) {
    if (feed.log.length >= 50_000) {
      feed.epoch = crypto.randomUUID().slice(0, 8); // clients notice and reload once
      feed.log = [];
    }
    feed.log.push([id, patch]);
  }
  let lookingUp = 0; // single-track length lookups under way
  const busy = () => fill?.status === 'running' || quiet?.status === 'running' || lookingUp > 0 || health.busy() || sync.busy();

  // ── Link health (health.js): links checked again, and replaced when they stop working ──
  /** Saves what a check found: a source's status (if its link is still the one checked); for a file, the page is told. */
  async function saveLinkStatus(id, source, link, status) {
    if (source === 'local') {
      const { musicDir } = await config();
      if (status === 'ok') files.forgetStatus(musicDir, link);
      else files.forgetFile(musicDir, link);
      publish(id, { local_status: status === 'ok' ? 'ok' : 'missing' });
      return;
    }
    const col = STATUS_COLUMN[source];
    // (Most checks find what was known: nothing to save, and no save, which would rewrite the
    // tracks and tell Spotify Sync and shared pages that the library changed.)
    const known = (await db.load())?.tracks.rows.find((x) => x.id === id);
    if (!known || linkKey(source, known[source]) !== linkKey(source, link) || known[col] === status) return;
    const patch = await db.mutate(['tracks'], (d) => {
      const r = d.tracks.rows.find((x) => x.id === id);
      if (!r || linkKey(source, r[source]) !== linkKey(source, link) || r[col] === status) return null;
      r[col] = status;
      return { [col]: status };
    });
    if (patch) publish(id, patch);
  }

  /** A link that stopped working, replaced (unless it changed meanwhile). → saved? */
  async function replaceLink(id, source, before, after, status = 'ok') {
    const patch = await db.mutate(['tracks'], (d) => {
      const row = d.tracks.rows.find((r) => r.id === id);
      if (!row || (row[source] ?? '') !== before) return null;
      const p = { [source]: (row[source] = after) };
      if (STATUS_COLUMN[source]) p[STATUS_COLUMN[source]] = row[STATUS_COLUMN[source]] = status;
      // (A cover that came from the old link: the new one's is fetched.)
      if (source === 'spotify' || (source === 'bandcamp' && !spotifyTrackId(row.spotify)) || (source === 'soundcloud' && scArtWanted(row))) row.art = '';
      if (source === 'local') {
        p.local_status = 'ok';
        p.local_copy = copies.has(after);
      }
      // (A YouTube link taken off a track whose cover was the video's thumbnail.)
      if (source === 'youtube' && !after && !row.art && !row.chosen_cover && !row.local) p.cover = '';
      return { ...p, ...coverPatch(row, p) };
    });
    if (!patch) return false;
    publish(id, patch);
    kickFill();
    if (source === 'local') kickCopies();
    return true;
  }

  /**
   * Whether a linked file is there: 'ok' (or a copy of it on this computer plays), 'MISSING', or
   * null when the music folder isn't there to ask (a share away, a folder not mounted).
   */
  async function localCheck(value) {
    if (!value) return null;
    if (copies.has(value)) return 'ok';
    const { musicDir } = await config();
    const file = files.resolveLocal(musicDir, value);
    if (!file || !files.mediaType(file)) return null;
    if (isInside(musicDir, file) && ((await folderState(musicDir)) !== 'ok' || !(await hasEntries(musicDir)))) return null;
    try {
      return (await fsp.stat(file)).isFile() ? 'ok' : 'MISSING';
    } catch (err) {
      return err.code === 'ENOENT' || err.code === 'ENOTDIR' ? 'MISSING' : null;
    }
  }

  /** A file that's moved: the music folder's clear match for the track (not one in `avoid`), if it's there. */
  async function findLocal(row, avoid) {
    const { musicDir } = await config();
    if (!(await musicDirFound(musicDir))) return null;
    await copies.ready;
    const { links } = await files.autoLink(musicDir, [{ ...row, local: '' }], { prefer: (rel) => copies.has(rel) });
    const rel = links[0]?.local;
    if (!rel || avoid.has(linkKey('local', rel)) || isUnlinked(row, 'local', rel)) return null;
    return (await localCheck(rel)) === 'ok' ? rel : null;
  }

  // Backup YouTube links (opt-in; see health.js): tracks that play from one source only, or none.
  /**
   * How many sources a track plays from, if it could use a backup YouTube link (null if not: it has
   * a working one, two other sources, no title, or you removed a YouTube link from it before).
   */
  async function backupNeed(r, musicDir = null) {
    if (!r?.title || (videoId(r.youtube) && !ytBlocked(r)) || removedBefore(r, 'youtube')) return null;
    let n = 0;
    if (spotifyTrackId(r.spotify) && (!r.spotify_status || r.spotify_status === 'ok')) n++;
    if (bandcampUrl(r.bandcamp) && /\/track\//.test(r.bandcamp) && !bcBlocked(r)) n++;
    if (soundcloudUrl(r.soundcloud) && !scBlocked(r)) n++;
    if (n < 2 && r.local) {
      musicDir ??= (await config()).musicDir;
      if (copies.has(r.local) || (await files.localStatus(musicDir, r.local).catch(() => null)) === 'ok') n++;
    }
    return n <= 1 ? n : null;
  }
  /** The tracks that could use one, best first: nothing to play, then the most played, then those in playlists. */
  async function backupCandidates() {
    const data = await db.load();
    if (!data) return [];
    const inList = new Set(data.entries.rows.map((e) => e.track_id));
    const played = new Map();
    for (const p of await plays.all()) if (p.track_id) played.set(p.track_id, (played.get(p.track_id) ?? 0) + 1);
    const out = [];
    const { musicDir } = await config(); // (once: not settings.json read again for every track)
    for (const [i, r] of data.tracks.rows.entries()) {
      const n = await backupNeed(r, musicDir);
      if (n != null) out.push({ r, i, n, plays: played.get(r.id) ?? 0, listed: inList.has(r.id) });
    }
    out.sort((a, b) => a.n - b.n || b.plays - a.plays || Number(b.listed) - Number(a.listed) || a.i - b.i);
    return out.map((x) => x.r);
  }
  const backupOn = async () => (await readSettings()).backupLinks === true;

  // Other versions of a song (variants.js): the sources that can be searched, and what was found lately.
  const VARIANT_SOURCES = ['spotify', 'youtube', 'bandcamp', 'local'];
  const variantCache = new Map();

  /** Other copies of a track's song in the library (identical links first). */
  let twinsCache = { rows: null, index: null };
  function twinsIn(rows) {
    if (twinsCache.rows !== rows) twinsCache = { rows, index: twinIndex(rows) };
    const { index } = twinsCache;
    return (row) => [...index.same(row), ...index.alike(row)];
  }
  const twinsOf = async (row) => twinsIn((await db.load())?.tracks.rows ?? [])(row);

  const health = createHealth({
    db,
    dataDir,
    linkKey,
    saveStatus: saveLinkStatus,
    replaceLink,
    localCheck,
    findLocal,
    twins: twinsOf,
    isUnlinked,
    withoutUnlinked,
    searchers,
    spotifyCreds: () => spotifyCreds(),
    remember: (source, t, verdict) => remember(source, t, verdict),
    userJob: () => job,
    backupOn,
    backupCandidates,
    needsBackup: async (r) => (await backupNeed(r)) != null,
    // (Shared playlists' tracks first in the background checks: see sharing below.)
    priority: () => sharedTrackIds(),
  });
  /** Links you set (or removed) on tracks: an entry for one that had stopped working is put right. */
  const linkedByYou = (changes) => {
    for (const c of changes) if (HEALTH_SOURCES.includes(c.source)) health.linked(c.id, c.source, c.value, 'you');
  };

  // ── Sharing playlists as web pages (sharing.js) ────────────────────────
  /**
   * A playlist's tracks for its shared page: names, covers, and the links that work (or null).
   * `frozen` ({ name, description, ids }): the playlist as its page last showed it (one whose
   * updates are off), with its tracks as they are now (their links fixed, say).
   */
  async function sharePageData(playlistId, frozen = null) {
    const data = await db.load();
    const list = frozen ?? data?.playlists.rows.find((p) => p.id === playlistId);
    if (!data || !list) return null;
    const { musicDir } = await config();
    const byId = new Map(data.tracks.rows.map((t) => [t.id, t]));
    const ids = frozen ? frozen.ids : data.entries.rows.filter((e) => e.playlist_id === playlistId).map((e) => e.track_id);
    const rows = ids.map((id) => byId.get(id)).filter(Boolean);
    // (Whether local files are there, from the saved folder scan: see snapshot.)
    if (rows.some((r) => r.local) && (await musicDirFound(musicDir))) await files.loadIndex(musicDir);
    await covers.ready;
    const tracks = await Promise.all(
      rows.map(async (r) => {
        const shown = shownCover(r, r.local ? await files.localStatus(musicDir, r.local) : null, musicDir);
        const art = /^\/api\/art\/([0-9a-f]{20})$/.exec(shown);
        return {
          title: r.title,
          artist: r.artist,
          album: r.album,
          duration: Number(r.duration) || 0,
          cover: art ? { local: art[1] } : shown ? { url: shown } : null,
          ...shareLinks(r),
        };
      }),
    );
    return { name: list.name, description: list.description ?? '', ids: rows.map((r) => r.id), tracks };
  }
  /** The tracks of shared playlists (checked first in the background: health.js). */
  async function sharedTrackIds() {
    const shared = new Set(Object.keys(sharing.urls()));
    if (!shared.size) return new Set();
    return new Set(((await db.load())?.entries.rows ?? []).filter((e) => shared.has(e.playlist_id)).map((e) => e.track_id));
  }
  /**
   * After a playlist is first shared: its links checked (link health's playlist check, after any
   * other under way: what's broken is replaced where it can be), then links looked for, for its
   * tracks that have none working online (linkOffline). `report` follows along: phase 'checking'
   * (checked, of) then 'finding' (linkOffline's state); the result has `checked` ({ links, broken,
   * replaced }) when the check ran.
   */
  async function afterShare(playlistId, { report = () => {}, stop = () => false } = {}) {
    let checked = null;
    let job = null;
    // (Link health checks one playlist at a time: another's check under way (another playlist
    // shared a moment ago, or one you started) is waited for, then this one's.)
    for (let tries = 0; !job && tries < 2 && !stop(); tries++) {
      try {
        job = await health.checkPlaylist({ playlistId });
      } catch (err) {
        if (err?.status !== 409) break;
        report({ phase: 'checking', checked: 0, of: 0, total: 0, done: 0, found: [], stopped: '' });
        while (health.job()?.status === 'running' && !stop()) await sleep(1000);
      }
    }
    if (job) {
      report({ phase: 'checking', checked: job.done, of: job.total, total: 0, done: 0, found: [], stopped: '' });
      for (;;) {
        const v = health.job();
        if (!v || v.id !== job.id || v.status !== 'running' || stop()) {
          if (v?.id === job.id) checked = { links: v.links, broken: v.broken, replaced: v.replaced };
          break;
        }
        report({ phase: 'checking', checked: v.done, of: v.total, total: 0, done: 0, found: [], stopped: '' });
        await sleep(1000);
      }
    }
    const state = await linkOffline(playlistId, { report: (st) => report({ phase: 'finding', checked, ...st }), stop });
    return { phase: 'finding', checked, ...state };
  }
  /**
   * A playlist's tracks with nothing working online: a link looked for each (health.js linkTrack:
   * another copy's, else a clear match that plays, on YouTube, Spotify with the API key, then
   * Bandcamp), one track at a time. `report(state)` follows along; `stop()` ends it early.
   * → { total, done, found: [{ title, artist, source, how }], stopped }
   */
  async function linkOffline(playlistId, { report = () => {}, stop = () => false } = {}) {
    const data = await db.load();
    const byId = new Map((data?.tracks.rows ?? []).map((t) => [t.id, t]));
    const ids = [...new Set((data?.entries.rows ?? []).filter((e) => e.playlist_id === playlistId).map((e) => e.track_id))];
    const todo = ids.map((id) => byId.get(id)).filter((r) => r?.title && !shareLinks(r).links.length);
    const state = { total: todo.length, done: 0, found: [], stopped: '' };
    report({ ...state });
    for (const r of todo) {
      if (stop()) break;
      try {
        const got = await health.linkTrack(r.id, ['youtube', 'spotify', 'bandcamp']);
        if (got) state.found.push({ title: r.title, artist: r.artist, source: got.source, how: got.how });
      } catch (err) {
        if (err?.status === 429) {
          state.stopped = `${labelOf(err.service ?? '') || 'A service'} asked Playlister to wait`;
          report({ ...state });
          break;
        }
      }
      state.done++;
      report({ ...state, found: [...state.found] });
    }
    return state;
  }
  const shareStorageOf = (settings) => (isObject(settings?.shareStorage) ? settings.shareStorage : null);
  const sharing = createSharing({
    dataDir,
    readStorage: async () => shareStorageOf(await readSettings()),
    pageData: sharePageData,
    localCover: (key) => covers.byKey(key),
    findLinks: afterShare,
    // (Links being checked or fixed in a playlist: its page waits until that's done.)
    settling: () => health.job()?.status === 'running',
    // (The library in memory is another object after every change, of any table.)
    version: () => db.load(),
  });
  // ── Spotify Sync: playlists kept the same here and on Spotify (spotifysync.js) ──
  /** { pairs, truth, again } from the page, checked. */
  const syncPairs = (input) => ({
    again: input?.again === true,
    truth: ['spotify', 'playlister', 'both'].includes(input?.truth) ? input.truth : 'both',
    pairs: (Array.isArray(input?.pairs) ? input.pairs : [])
      .filter((x) => isObject(x) && x.playlistId)
      .map((x) => ({ playlistId: String(x.playlistId), spotifyId: x.spotifyId ? String(x.spotifyId) : 'new' })),
  });
  /** Spotify ids → this library's tracks (by their Spotify link; one whose id is it first). */
  function sidIndex(d) {
    const m = new Map();
    for (const t of d.tracks.rows) {
      const sid = spotifyTrackId(t.spotify);
      if (sid && (!m.has(sid) || t.id === sid)) m.set(sid, t.id);
    }
    return m;
  }
  /** The track for a Spotify id: the library's, else a new one from what Spotify said of it. */
  function trackFor(d, index, taken, sid, meta) {
    const have = index.get(sid);
    if (have) return have;
    const id = taken.has(sid) ? newId(taken) : (taken.add(sid), sid);
    const m = meta ?? {};
    d.tracks.rows.push({
      ...blankRow(d.tracks),
      id,
      title: m.title || 'Untitled',
      artist: m.artist ?? '',
      album: m.album ?? '',
      duration: m.duration ? String(m.duration) : '',
      spotify: spotifyUrl(sid),
      art: m.art ?? '',
      origin: 'spotify',
      added_at: today(),
    });
    index.set(sid, id);
    return id;
  }
  /** A Spotify local file (spotify:local:…) as a track: the one an export made of it, else a new one. */
  function localTrackFor(d, taken, spotifyUri) {
    const id = crypto.createHash('sha1').update(spotifyUri).digest('hex').slice(0, 16); // (as spotify.js does)
    if (taken.has(id)) return id;
    taken.add(id);
    d.tracks.rows.push({ ...blankRow(d.tracks), ...parseLocalUri(spotifyUri), id, origin: 'spotify', added_at: today() });
    return id;
  }
  const knownEntries = (d, pid) => {
    const known = new Set(d.tracks.rows.map((t) => t.id));
    return d.entries.rows.filter((e) => e.playlist_id === pid && known.has(e.track_id));
  };
  const syncEntries = new WeakMap(); // library version → playlist id → [{ key, sid }] (see entries)
  const sync = createSync({
    dataDir,
    inboxName: INBOX_NAME,
    async account() {
      const saved = (await readSettings()).spotifyUser;
      return {
        connected: Boolean(saved?.refreshToken && (await spotifyCreds())),
        canSync: spotifyUser.canSync(saved?.scope),
        // (Which sign-in: a new one may be another account. Never the token itself.)
        key: saved?.refreshToken ? crypto.createHash('sha256').update(saved.refreshToken).digest('hex').slice(0, 16) : '',
      };
    },
    token: () => accountToken(),
    version: () => db.load(),
    async playlists() {
      return ((await db.load())?.playlists.rows ?? []).map((p) => ({ id: p.id, name: p.name, description: p.description ?? '' }));
    },
    async entries(pid) {
      const d = await db.load();
      if (!d) return null;
      // (Each playlist's entries, worked out once per version of the library: a round asks for
      // every synced playlist's, which was a pass over the whole library each.)
      let index = syncEntries.get(d);
      if (!index) {
        const sid = new Map(d.tracks.rows.map((t) => [t.id, spotifyTrackId(t.spotify) || null]));
        index = new Map(d.playlists.rows.map((p) => [p.id, []]));
        for (const e of d.entries.rows) if (sid.has(e.track_id)) index.get(e.playlist_id)?.push({ key: e.track_id, sid: sid.get(e.track_id) });
        syncEntries.set(d, index);
      }
      return index.has(pid) ? index.get(pid).map((e) => ({ ...e })) : null;
    },
    async applyLocal(pid, { from, list, tracks }) {
      await db.mutate(['tracks', 'entries'], (d) => {
        findItem(d, 'playlist', pid);
        if (knownEntries(d, pid).map((e) => e.track_id).join('\n') !== from.join('\n')) throw new HttpError(409, 'The playlist changed while it was being synced');
        const index = sidIndex(d);
        const taken = new Set(d.tracks.rows.map((t) => t.id));
        const ids = list.map((e) => e.key ?? trackFor(d, index, taken, e.sid, tracks.get(e.sid)));
        rewritePlaylist(d.entries, pid, (own) => {
          const pool = new Map();
          for (const e of own) {
            if (!pool.has(e.track_id)) pool.set(e.track_id, []);
            pool.get(e.track_id).push(e);
          }
          return ids.map((t) => pool.get(t)?.shift() ?? { playlist_id: pid, track_id: t, added_at: today() });
        });
      });
      kickFill();
    },
    async importPlaylist({ name, description, items, folderId }) {
      const pid = await db.mutate(['tracks', 'playlists', 'entries', 'folders'], (d) => {
        const parent = folderId && d.folders.rows.some((f) => f.id === folderId) ? folderId : '';
        const id = newId(new Set(d.playlists.rows.map((x) => x.id)), 4);
        const row = { ...blankRow(d.playlists), id, name: nameOf(name) || 'Spotify playlist', description: oneLine(description), folder_id: parent, created_at: today() };
        d.playlists.rows.push(row);
        const sibs = children(d, parent).filter((x) => x.row !== row);
        sibs.push({ kind: 'playlist', row });
        renumber(sibs);
        const index = sidIndex(d);
        const taken = new Set(d.tracks.rows.map((t) => t.id));
        for (const it of items) {
          const trackId = it.sid ? trackFor(d, index, taken, it.sid, it.track) : /^spotify:local:/.test(it.uri) ? localTrackFor(d, taken, it.uri) : null;
          if (trackId) d.entries.rows.push({ playlist_id: id, track_id: trackId, added_at: String(it.addedAt ?? '').slice(0, 10) || today() });
        }
        return id;
      });
      kickFill();
      return pid;
    },
    async renameLocal(pid, { name, description }) {
      await db.mutate(['playlists'], (d) => {
        const row = findItem(d, 'playlist', pid).row;
        if (nameOf(name)) row.name = nameOf(name);
        row.description = oneLine(description);
      });
    },
    async deletePlaylist(pid) {
      await db.mutate(['playlists', 'entries', 'removed', 'folders'], (d) => dropPlaylists(d, new Set([pid])));
    },
    async moveToFolder(pid, folderId) {
      await db.mutate(['folders', 'playlists'], (d) => {
        const item = findItem(d, 'playlist', pid);
        const parent = checkFolder(d, folderId);
        const old = item.row.folder_id || '';
        if (old === parent) return;
        const sibs = children(d, parent);
        item.row.folder_id = parent;
        sibs.push(item);
        renumber(sibs);
        renumber(children(d, old));
      });
    },
    async folder(name, id) {
      return db.mutate(['folders', 'playlists'], (d) => {
        if (id && d.folders.rows.some((f) => f.id === id)) return id;
        const same = d.folders.rows.find((f) => f.name === name && !f.parent_id);
        if (same) return same.id;
        const fid = 'f' + newId(new Set(d.folders.rows.map((f) => f.id)), 4);
        const row = { ...blankRow(d.folders), id: fid, name, parent_id: '', created_at: today() };
        d.folders.rows.push(row);
        const sibs = children(d, '').filter((x) => x.row !== row);
        sibs.unshift({ kind: 'folder', row });
        renumber(sibs);
        return fid;
      });
    },
    async findVersion(trackId) {
      if (!(await spotifyCreds())) return false;
      return Boolean(await health.linkTrack(trackId, ['spotify']));
    },
    changed: () => {
      syncRev++;
    },
    async titles(sids) {
      const d = await db.load();
      const index = d ? sidIndex(d) : new Map();
      const byId = new Map((d?.tracks.rows ?? []).map((t) => [t.id, t]));
      const out = new Map();
      for (const sid of sids) {
        const t = byId.get(index.get(sid));
        if (t) out.set(sid, [t.title, t.artist].filter(Boolean).join(' · '));
      }
      return out;
    },
    async trackTitles(keys) {
      const byId = new Map(((await db.load())?.tracks.rows ?? []).map((t) => [t.id, t]));
      return new Map(keys.map((k) => [k, [byId.get(k)?.title, byId.get(k)?.artist].filter(Boolean).join(' · ') || k]));
    },
  });

  /** Settings → Sharing, for the page: never the secret key (and only the start of the key ID). */
  function storageView(raw) {
    if (!raw) return null;
    let cfg = null;
    try {
      cfg = storageConfig(raw);
    } catch {}
    const id = String(raw.accessKeyId ?? '');
    return {
      endpoint: raw.endpoint ?? '',
      region: raw.region ?? '',
      bucket: raw.bucket ?? '',
      folder: cfg?.folder ?? raw.folder ?? '',
      publicUrl: raw.publicUrl ?? '',
      accessKeyId: id.length > 8 ? `${id.slice(0, 6)}…` : id,
      provider: cfg?.provider ?? providerOf(raw.endpoint),
      // Where pages go: the public address of the folder.
      where: cfg ? createStorage(cfg).url('').replace(/\/$/, '') : '',
    };
  }

  // ── Spotify playability (spotify_status) and lengths ───────────────────
  /**
   * Saves Spotify lookups ({ linkId, status, duration } per track id): the status if the link is
   * still the one checked, and the length if the track has none.
   */
  async function saveSpotifyChecks(results) {
    if (!results.size) return;
    const changed = await db.mutate(['tracks'], (d) => {
      const out = [];
      for (const r of d.tracks.rows) {
        const res = results.get(r.id);
        if (!res || spotifyTrackId(r.spotify) !== res.linkId) continue;
        health.noteChecked(r.id, 'spotify', r.spotify, res.status);
        const patch = {};
        if (r.spotify_status !== res.status) patch.spotify_status = r.spotify_status = res.status;
        if (res.duration > 0 && !(Number(r.duration) > 0)) patch.duration = r.duration = String(res.duration);
        if (res.art && !r.art) patch.cover = r.art = res.art;
        if (Object.keys(patch).length) out.push([r.id, patch]);
      }
      return out;
    });
    for (const [id, patch] of changed) publish(id, patch);
  }
  const checkResult = (linkId, a) => ({ linkId, status: a.playable ? 'ok' : a.reason, duration: a.duration, art: a.art });

  /** Saves what was found ({ duration?, art? } per track id) where the track doesn't have it yet. */
  /**
   * Saves whether YouTube videos play here ({ trackId → { youtube_status, video } }), for links
   * that haven't changed meanwhile. A safety catch: if more than 30% of this run's checks say "won't
   * play", something may be off (YouTube turning us away, say). A video known to play is asked about
   * then: if YouTube says it plays, the "won't play"s are real (a library with many dead links) and
   * saved; else only the "ok"s are, and the others aren't asked about again until a restart.
   */
  const ytChecked = { all: 0, refused: 0, trusted: false }; // (this fill run's: see runFill)
  async function saveYouTubeChecks(found) {
    for (const f of found.values()) {
      ytChecked.all++;
      if (f.youtube_status !== 'ok') ytChecked.refused++;
    }
    let suspicious = !ytChecked.trusted && ytChecked.all >= 5 && ytChecked.refused / ytChecked.all > 0.3;
    if (suspicious) {
      const known = (await db.load())?.tracks.rows.find((r) => r.youtube_status === 'ok' && videoId(r.youtube));
      if (known && (await youtubeEmbeddable(videoId(known.youtube)).catch(() => null)) === 'ok') {
        ytChecked.trusted = true;
        suspicious = false;
      }
    }
    const patches = await db.mutate(['tracks'], (d) => {
      const out = [];
      for (const r of d.tracks.rows) {
        const f = found.get(r.id);
        if (!f || videoId(r.youtube) !== f.video) continue;
        if (f.youtube_status !== 'ok' && suspicious) {
          tried?.add(`${r.id}|youtube-ok|${f.video}`); // (not asked again and again: it fed the catch)
          continue;
        }
        health.noteChecked(r.id, 'youtube', r.youtube, f.youtube_status);
        if (r.youtube_status === f.youtube_status) continue;
        r.youtube_status = f.youtube_status;
        out.push([r.id, { youtube_status: r.youtube_status }]);
      }
      return out;
    });
    for (const [id, patch] of patches) publish(id, patch);
  }

  /**
   * Saves what SoundCloud said about tracks' links ({ trackId → { link, status, art } }): whether each
   * plays here (for links that haven't changed meanwhile) and its artwork, as the cover of a track
   * without a better one (see scArtWanted). The same safety catch as for YouTube, for "not allowed
   * on other sites": many of those at once means SoundCloud is turning Playlister away.
   */
  const scChecked = { all: 0, refused: 0 };
  async function saveSoundCloudChecks(found) {
    for (const f of found.values()) {
      scChecked.all++;
      if (f.status === 'NOT_EMBEDDABLE') scChecked.refused++;
    }
    const suspicious = scChecked.all >= 5 && scChecked.refused / scChecked.all > 0.3;
    const patches = await db.mutate(['tracks'], (d) => {
      const out = [];
      for (const r of d.tracks.rows) {
        const f = found.get(r.id);
        if (!f || soundcloudUrl(r.soundcloud) !== f.link) continue;
        const patch = {};
        if (f.status && !(f.status === 'NOT_EMBEDDABLE' && suspicious)) health.noteChecked(r.id, 'soundcloud', r.soundcloud, f.status);
        if (f.status && r.soundcloud_status !== f.status && !(f.status === 'NOT_EMBEDDABLE' && suspicious)) {
          patch.soundcloud_status = r.soundcloud_status = f.status;
        }
        if (f.art && !r.art && scArtWanted(r)) patch.cover = r.art = f.art;
        if (Object.keys(patch).length) out.push([r.id, patch]);
      }
      return out;
    });
    for (const [id, patch] of patches) publish(id, patch);
  }
  /** A SoundCloud track's artwork is its cover when nothing better has one: Spotify, Bandcamp, its file's folder. */
  const scArtWanted = (r) => !spotifyTrackId(r.spotify) && !/\/track\//.test(r.bandcamp ?? '') && !r.local;

  async function saveFound(found) {
    if (!found.size) return;
    const changed = await db.mutate(['tracks'], (d) => {
      const out = [];
      for (const r of d.tracks.rows) {
        const f = found.get(r.id);
        if (!f) continue;
        const patch = {};
        if (f.duration > 0 && !(Number(r.duration) > 0)) patch.duration = r.duration = String(Math.round(f.duration));
        if (f.art && !r.art) patch.cover = r.art = f.art;
        if (f.album && !r.album) patch.album = r.album = f.album;
        if (Object.keys(patch).length) out.push([r.id, patch]);
      }
      return out;
    });
    for (const [id, patch] of changed) publish(id, patch);
  }

  // ── Artist and album pages on Spotify (behind the clickable names) ─────
  const pagesFile = path.join(dataDir, '.cache', 'spotify-pages.json');
  let pages = null; // { [spotify track id]: { albumUrl, artistUrls } }
  let pagesTimer = null;
  /** Looks up (and remembers) a Spotify track's album/artist pages. */
  async function trackPage(sid) {
    pages ??= await fsp.readFile(pagesFile, 'utf8').then(JSON.parse, () => ({}));
    if (pages[sid]) return pages[sid];
    const page = await spotifyTrackPage(sid);
    pages[sid] = { albumUrl: page.albumUrl, artistUrls: page.artistUrls, album: page.album };
    clearTimeout(pagesTimer);
    pagesTimer = setTimeout(() => writeAtomic(pagesFile, JSON.stringify(pages)).catch(() => {}), 2000);
    return pages[sid];
  }
  /** Where a track's artist or album is on Spotify: its page, or a Spotify search for it. */
  async function spotifyPageOf(r, kind) {
    const sid = spotifyTrackId(r.spotify);
    if (sid) {
      const p = await trackPage(sid).catch(() => null);
      const url = kind === 'album' ? p?.albumUrl : p?.artistUrls?.[0];
      // (Read from Spotify's page, so checked: this server only ever sends you on to Spotify.)
      if (url && /^https:\/\/open\.spotify\.com\//.test(url)) return url;
    }
    const artist = String(r.artist ?? '').split(/,\s*/)[0];
    const q = kind === 'album' ? `${r.album} ${artist}` : artist;
    return `https://open.spotify.com/search/${encodeURIComponent(q.trim())}/${kind === 'album' ? 'albums' : 'artists'}`;
  }

  /** Saves lengths ({ [trackId]: seconds }) for tracks that don't have one yet. */
  const saveLengths = (lengths) => saveFound(new Map([...lengths].map(([id, duration]) => [id, { duration }])));

  // ── Filling in lengths (and Spotify playability) in the background ─────
  // Once per track: Spotify first (one ~10 KB request that also says whether it plays here), then,
  // for what's still missing, local files' tags (slow on network shares: ~4 s a file), Bandcamp
  // and YouTube; gently, a few at a time. Lookups that found nothing aren't repeated
  // (fill-tried.json).
  const triedFile = path.join(dataDir, '.cache', 'fill-tried.json');
  let tried = null;
  let fill = null;
  let fillTimer = null;
  let fillAgain = false;
  const fillView = () => fill && { total: fill.total, done: fill.done, status: fill.status, phase: fill.phase };
  const hasLength = (r) => Number(r.duration) > 0;

  /** One track's length and cover right away (after its links or file change). */
  async function fillOne(id) {
    kickCopies();
    const r = (await db.load())?.tracks.rows.find((x) => x.id === id);
    if (!r || (hasLength(r) && r.art)) return;
    lookingUp++;
    try {
      await fillTrack(r);
    } finally {
      lookingUp--;
    }
  }
  async function fillTrack(r) {
    const id = r.id;
    let haveLength = hasLength(r);
    let haveArt = Boolean(r.art);
    const sid = spotifyTrackId(r.spotify);
    if (sid && (!haveLength || !haveArt || !r.spotify_status)) {
      const res = await spotifyAvailability(sid).then((a) => checkResult(sid, a), () => null);
      if (res) {
        await saveSpotifyChecks(new Map([[id, res]]));
        haveLength ||= res.duration > 0;
        haveArt ||= Boolean(res.art);
      }
    }
    if ((!haveLength || !haveArt) && !sid && /\/track\//.test(r.bandcamp ?? '')) {
      const t = await bandcampDetails(r.bandcamp).then((d) => d.tracks[0], () => null);
      if (t) {
        await saveFound(new Map([[id, { duration: t.duration, art: t.art }]]));
        haveLength ||= t.duration > 0;
        haveArt ||= Boolean(t.art);
      }
    }
    // SoundCloud: whether it plays here, and its artwork (oEmbed doesn't give lengths: the player
    // does, when it plays; see soundcloudPlayed).
    const sc = soundcloudUrl(r.soundcloud);
    if (sc && (!r.soundcloud_status || (!haveArt && scArtWanted(r)))) {
      const c = await soundcloudCheck(sc).catch(() => null);
      if (c) await saveSoundCloudChecks(new Map([[id, { ...c, link: sc }]]));
    }
    if (haveLength) return;
    const { musicDir } = await config();
    const lookups = [
      () => r.local && files.localStatus(musicDir, r.local).then((s) => (s === 'ok' ? files.readDuration(musicDir, r.local) : 0)),
      () => videoId(r.youtube) && youtubeLength(videoId(r.youtube)),
    ];
    for (const lookup of lookups) {
      const sec = await Promise.resolve(lookup()).catch(() => 0);
      if (sec > 0) return saveLengths(new Map([[id, Math.round(sec)]]));
    }
  }

  /** Starts a fill soon (debounced; after edits that add tracks or links). */
  function kickFill(delay = 2500) {
    kickCopies();
    clearTimeout(fillTimer);
    fillTimer = setTimeout(() => runFill().catch(() => {}), delay);
  }

  /**
   * The cover a track shows: one you chose, else a saved one (Spotify/Bandcamp), the local file's
   * folder cover, or the YouTube thumbnail.
   */
  function shownCover(r, localStatus, musicDir) {
    if (r.chosen_cover) return r.chosen_cover;
    if (r.art) return r.art;
    if (r.local && localStatus === 'ok') {
      // One URL per album folder: the browser fetches (and caches) it once for all its tracks.
      const file = files.resolveLocal(musicDir, r.local);
      if (file && covers.known(file) !== null) return `/api/art/${covers.key(file)}`;
    }
    const vid = r.youtube && videoId(r.youtube);
    return vid ? `https://i.ytimg.com/vi/${vid}/mqdefault.jpg` : '';
  }

  /**
   * Before fetching anything: copies of the same track (identical links, see twinIndex) fill each
   * other's empty sources, length, album and cover; and a track without a cover takes the one
   * already found for another track of the same album (unless its folder has a cover of its own).
   * Never replaces anything, nor brings back a link the user removed. → whether anything changed
   */
  let sharedFor = { rows: null, musicDir: null }; // (the tracks the last pass looked at)
  async function shareBetweenCopies(rows, musicDir) {
    const twins = twinIndex(rows);
    const artByAlbum = new Map();
    for (const r of rows) {
      // (A cover you chose for an album beats the one found for it.)
      const k = (r.chosen_cover || r.art) && albumKey(r);
      if (k && (!artByAlbum.has(k) || r.chosen_cover)) artByAlbum.set(k, r.chosen_cover || r.art);
    }
    const plans = new Map();
    for (const r of rows) {
      const plan = {};
      const copies = twins.same(r);
      for (const source of TWIN_SOURCES) {
        if (r[source] || removedBefore(r, source)) continue;
        const o = copies.find((o) => o[source] && !isUnlinked(r, source, o[source]) && !linkBlocked(o, source));
        if (!o) continue;
        plan[source] = o[source];
        if (source === 'spotify') plan.spotify_status = o.spotify_status ?? '';
        if (STATUS_OF[source]) plan[STATUS_OF[source]] = o[STATUS_OF[source]] ?? '';
      }
      if (copies.length) {
        if (!hasLength(r)) plan.duration = copies.find(hasLength)?.duration;
        if (!r.album) plan.album = copies.find((o) => o.album)?.album;
        if (!r.art) plan.art = copies.find((o) => o.art)?.art;
      }
      if (!r.art && !plan.art) {
        const k = albumKey(r);
        const file = r.local && files.resolveLocal(musicDir, r.local);
        if (k && artByAlbum.has(k) && !(file && covers.known(file))) plan.art = artByAlbum.get(k);
      }
      const isStatus = (k) => k === 'spotify_status' || Object.values(STATUS_OF).includes(k);
      for (const k of Object.keys(plan)) if (!plan[k] && !isStatus(k)) delete plan[k];
      if (Object.keys(plan).some((k) => !isStatus(k))) plans.set(r.id, plan);
    }
    if (!plans.size) return false;
    // Only files that play here are worth copying.
    for (const plan of plans.values()) {
      if (plan.local && (await files.localStatus(musicDir, plan.local).catch(() => null)) !== 'ok') delete plan.local;
    }
    const patches = await db.mutate(['tracks'], (d) => {
      const out = new Map();
      for (const row of d.tracks.rows) {
        const plan = plans.get(row.id);
        if (!plan) continue;
        const patch = {};
        for (const [k, v] of Object.entries(plan)) {
          if (k === 'spotify_status' || Object.values(STATUS_OF).includes(k) || (k === 'duration' ? hasLength(row) : row[k])) continue; // (filled meanwhile)
          patch[k] = row[k] = v;
          if (k === 'spotify') patch.spotify_status = row.spotify_status = plan.spotify_status;
          if (STATUS_OF[k]) patch[STATUS_OF[k]] = row[STATUS_OF[k]] = plan[STATUS_OF[k]];
        }
        if (patch.local) patch.local_status = 'ok';
        if (Object.keys(patch).length) out.set(row.id, { ...patch, ...coverPatch(row, patch) });
      }
      return out;
    });
    for (const [id, patch] of patches) publish(id, patch);
    return patches.size > 0;
  }

  async function runFill() {
    if (fill?.status === 'running') {
      fillAgain = true;
      return;
    }
    Object.assign(ytChecked, { all: 0, refused: 0, trusted: false }); // (the safety catch: per run)
    let data = await db.load();
    if (!data) return;
    tried ??= new Set(await fsp.readFile(triedFile, 'utf8').then(JSON.parse, () => []));
    const { musicDir } = await config();
    // 0. What other copies of a track, or other tracks of its album, already have: no need to fetch it.
    // (Only when the tracks changed since the last pass: most fills are kicked by other changes.)
    if (sharedFor.rows !== data.tracks.rows || sharedFor.musicDir !== musicDir) {
      if (await shareBetweenCopies(data.tracks.rows, musicDir)) data = await db.load();
      sharedFor = { rows: data.tracks.rows, musicDir };
    }
    const key = (r, source, value) => `${r.id}|${source}|${value}`;
    const fresh = (r, source, value) => !tried.has(key(r, source, value));
    const rows = data.tracks.rows;
    // Tracks with a Spotify link get their length from Spotify; the slower sources are for the rest.
    const noSpotify = (r) => {
      const sid = spotifyTrackId(r.spotify);
      return !sid || tried.has(key(r, 'spotify', sid));
    };
    const local = rows.filter((r) => !hasLength(r) && r.local && noSpotify(r) && fresh(r, 'local', r.local));
    const needsSpotify = (r) => {
      const id = spotifyTrackId(r.spotify);
      return (
        Boolean(id) && (!r.spotify_status || (!hasLength(r) && fresh(r, 'spotify', id)) || (!r.art && fresh(r, 'spotify-art', id)))
      );
    };
    const spotify = rows.filter(needsSpotify);
    // (Not a page known to be gone: asked again and again, it held up the tracks after it.)
    const bandcampNeeded = (r) => (!hasLength(r) || !r.art) && !spotifyTrackId(r.spotify) && /\/track\//.test(r.bandcamp ?? '') && r.bandcamp_status !== 'NOT_FOUND';
    const bandcamp = rows.filter((r) => bandcampNeeded(r) && fresh(r, 'bandcamp', r.bandcamp));
    const youtube = rows.filter((r) => !hasLength(r) && videoId(r.youtube) && noSpotify(r) && fresh(r, 'youtube', videoId(r.youtube)));
    // Local covers, one track per album folder, for tracks without a Spotify/Bandcamp cover.
    const coverFolders = new Set();
    const localCovers = rows.filter((r) => {
      if (r.art || !r.local) return false;
      const file = files.resolveLocal(musicDir, r.local);
      if (!file || covers.known(file) !== undefined || coverFolders.has(path.dirname(file))) return false;
      coverFolders.add(path.dirname(file));
      return true;
    });
    const albumNeeded = (r) => !r.album && Boolean(spotifyTrackId(r.spotify));
    const albums = rows.filter((r) => albumNeeded(r) && fresh(r, 'album', spotifyTrackId(r.spotify)));
    // YouTube links not checked yet: does the video play outside YouTube (its owner may not allow it)?
    const youtubeChecks = rows.filter((r) => videoId(r.youtube) && !r.youtube_status && fresh(r, 'youtube-ok', videoId(r.youtube)));
    // SoundCloud links not checked yet (gone, private, kept on SoundCloud?), or whose artwork would be the cover.
    const soundcloudNeeded = (r) => Boolean(soundcloudUrl(r.soundcloud)) && (!r.soundcloud_status || (!r.art && scArtWanted(r)));
    const soundcloudChecks = rows.filter((r) => soundcloudNeeded(r) && fresh(r, 'soundcloud', soundcloudUrl(r.soundcloud)));
    const total =
      local.length + spotify.length + youtubeChecks.length + soundcloudChecks.length + bandcamp.length + youtube.length + localCovers.length + albums.length;
    if (!total) return;
    const f = (fill = { total, done: 0, status: 'running', cancel: false });
    // The latest version of a row (other work, like quiet linking or on-screen checks, may have
    // filled it in since the list was made).
    let seen = null;
    let byId = null;
    const latest = async (id) => {
      const now = await db.load();
      if (now !== seen) [seen, byId] = [now, new Map(now.tracks.rows.map((r) => [r.id, r]))];
      return byId.get(id);
    };
    let retryIn = 0; // a service asked us to slow down: carry on later
    const pass = async (phase, list, parallel, pause, lookup, save, needed) => {
      f.phase = phase;
      let pending = new Map();
      let failures = 0;
      let limited = 0; // ms a service asked us to wait
      let i = 0;
      while (i < list.length && !f.cancel) {
        // A music-folder scan holds 3 of Node's 4 file threads (which also do DNS and unzip web
        // responses): wait it out rather than crawl alongside it.
        while (files.scanning() && !f.cancel) await sleep(2000);
        const batch = [];
        while (batch.length < parallel && i < list.length) {
          const r = await latest(list[i++].id);
          if (r && needed(r)) batch.push(r);
          else f.done++; // done meanwhile
        }
        if (!batch.length) continue;
        await Promise.all(
          batch.map(async (r) => {
            try {
              const got = await lookup(r); // a result, 0 (nothing to be had: don't ask again) or null (not now)
              if (got) pending.set(r.id, got);
              else if (got === 0) tried.add(key(r, ...lookup.key(r)));
              failures = 0;
            } catch (err) {
              if (err.status === 429) limited = Math.max(limited, err.retryAfter || 60_000);
              else failures++;
            }
            f.done++;
          }),
        );
        if (limited) {
          retryIn = Math.max(retryIn, limited); // carries on by itself after the wait
          break;
        }
        if (pending.size >= 40) {
          await save(pending);
          pending = new Map();
        }
        if (failures >= 8) break; // the service isn't answering: try again another time
        if (pause) await sleep(pause);
      }
      if (pending.size) await save(pending);
    };
    try {
      // 1. Spotify: length and whether it plays here, in one small request.
      const lookupSpotify = async (r) => {
        const id = spotifyTrackId(r.spotify);
        const res = checkResult(id, await spotifyAvailability(id));
        if (!res.duration) tried.add(key(r, 'spotify', id));
        if (!res.art) tried.add(key(r, 'spotify-art', id));
        return res;
      };
      lookupSpotify.key = (r) => ['spotify', spotifyTrackId(r.spotify)];
      // ~2 a second: thousands of quick lookups in a row get "too many requests" from Spotify.
      await pass('spotify', spotify, 2, 600, lookupSpotify, saveSpotifyChecks, needsSpotify);
      // 1b. YouTube: may the video play here? (A tiny oEmbed request each.)
      const lookupYouTubeOk = async (r) => {
        const id = videoId(r.youtube);
        const status = await youtubeEmbeddable(id);
        return status ? { youtube_status: status, video: id } : null;
      };
      lookupYouTubeOk.key = (r) => ['youtube-ok', videoId(r.youtube)];
      await pass('youtube-check', youtubeChecks, 2, 400, lookupYouTubeOk, saveYouTubeChecks, (r) => Boolean(videoId(r.youtube)) && !r.youtube_status);
      // 1c. SoundCloud: may it play here, and its artwork (one small oEmbed request each).
      const lookupSoundCloud = async (r) => {
        const link = soundcloudUrl(r.soundcloud);
        const c = await soundcloudCheck(link);
        if (!c.status) return null; // (couldn't tell: another time)
        if (!c.art || !scArtWanted(r)) tried.add(key(r, 'soundcloud', link)); // (nothing more to get from it)
        return { ...c, link };
      };
      lookupSoundCloud.key = (r) => ['soundcloud', soundcloudUrl(r.soundcloud)];
      await pass('soundcloud', soundcloudChecks, 2, 400, lookupSoundCloud, saveSoundCloudChecks, soundcloudNeeded);
      // 2. Local files' tags, one at a time: on a network share each read holds a file thread for seconds.
      const lookupLocal = async (r) =>
        (await files.localStatus(musicDir, r.local)) === 'ok' ? files.readDuration(musicDir, r.local) : null;
      lookupLocal.key = (r) => ['local', r.local];
      await pass('local', local, 1, 0, lookupLocal, saveLengths, (r) => !hasLength(r) && Boolean(r.local));
      // 3. Bandcamp and YouTube, for whatever still has no length.
      const lookupBandcamp = async (r) => {
        let t;
        try {
          t = (await bandcampDetails(r.bandcamp)).tracks[0];
        } catch (err) {
          if (err.status === 404) return 0; // (the page is gone: nothing to be had, not a failure to retry)
          throw err;
        }
        return t?.duration || t?.art ? { duration: t.duration, art: t.art } : 0;
      };
      lookupBandcamp.key = (r) => ['bandcamp', r.bandcamp];
      await pass('bandcamp', bandcamp, 2, 300, lookupBandcamp, saveFound, bandcampNeeded);
      const lookupYouTube = (r) => youtubeLength(videoId(r.youtube));
      lookupYouTube.key = (r) => ['youtube', videoId(r.youtube)];
      await pass('youtube', youtube, 2, 300, lookupYouTube, saveLengths, (r) => !hasLength(r) && Boolean(videoId(r.youtube)));
      // 4. Albums Spotify links came without (the track page names it; ~200 KB, so gently).
      const lookupAlbum = async (r) => {
        const p = await trackPage(spotifyTrackId(r.spotify));
        return p.album ? { album: p.album } : 0;
      };
      lookupAlbum.key = (r) => ['album', spotifyTrackId(r.spotify)];
      await pass('albums', albums, 1, 1000, lookupAlbum, saveFound, albumNeeded);
      // 5. Local covers, ready before they're needed (each read takes seconds on a network share).
      const lookupCover = async (r) => {
        if ((await files.localStatus(musicDir, r.local)) !== 'ok') return null;
        await covers.get(files.resolveLocal(musicDir, r.local));
        return null; // nothing to save in the library: the cover is cached on disk
      };
      lookupCover.key = () => [];
      await pass('covers', localCovers, 1, 0, lookupCover, async () => {}, (r) => !r.art && Boolean(r.local));
      f.status = f.cancel ? 'cancelled' : retryIn ? 'waiting' : 'done';
    } catch (err) {
      f.status = 'error';
      f.error = err.message;
    }
    await writeAtomic(triedFile, JSON.stringify([...tried])).catch(() => {});
    if (f.cancel) return;
    if (retryIn) kickFill(retryIn + 15_000);
    else if (fillAgain) kickFill(500);
    fillAgain = false;
  }

  // ── Quiet YouTube linking (when a playlist is opened) ──────────────────
  // Tracks with nothing to play get a YouTube link straight away when there's a clear match:
  // no prompts, nothing to review. Each song is searched once (see memory); unsure results wait
  // for a manual Auto-link YouTube, which then reuses them.
  let quiet = null;
  const quietView = () =>
    quiet && {
      id: quiet.id,
      playlistId: quiet.playlistId,
      total: quiet.total,
      done: quiet.done,
      linked: quiet.linked,
      checking: quiet.checking, // Spotify checks still to do
      checked: quiet.checked,
      copied: quiet.copied ?? 0, // linked from another copy of the song in the library
      waiting: waitingView(quiet.waiting),
      status: quiet.status,
      error: quiet.error,
    };
  const snapshot = (t) => ({ id: t.id, title: t.title, artist: t.artist, album: t.album, duration: t.duration, spotify: t.spotify, youtube: t.youtube, youtube_status: t.youtube_status, unlinked: t.unlinked });

  async function runQuiet(q) {
    let failures = 0;
    let checkFailures = 0;
    try {
      while ((q.queue.length || q.checks.length) && !q.cancel) {
        if (q.queue.length) {
          // YouTube, one track at a time; only clear matches are linked.
          while (job?.status === 'running' && job.source === 'youtube' && !q.cancel) await sleep(1000); // the user's own search first
          if (q.cancel) break;
          const t = q.queue.shift();
          const rows = (await db.load())?.tracks.rows ?? [];
          const row = rows.find((r) => r.id === t.id);
          const twins = row ? twinsIn(rows)(row) : [];
          if ((t.afterCheck || twins.some((o) => q.linkedIds.has(o.id))) && (await copyFromTwins([t.id])).size) {
            // Spotify won't play it, but another copy of the song in the library will (or one was just linked).
            q.copied++;
            q.done++;
            continue;
          }
          let verdict = recall('youtube', t) ?? recallTwin('youtube', t, twins);
          // (A remembered answer that is the video it has now, which won't play: search again.)
          if (verdict && ytBlocked(t) && verdict.candidates?.[0]?.id === videoId(t.youtube)) verdict = null;
          const searched = !verdict;
          if (searched) {
            try {
              verdict = await searchers.youtube.find(t);
              remember('youtube', t, verdict);
              failures = 0;
            } catch (err) {
              if (err.status === 429) {
                q.queue.unshift(t); // asked to slow down: wait, then this track again
                await pauseFor(q, err);
                continue;
              }
              if (++failures >= 5) throw new Error(`YouTube searches keep failing (${err.message})`);
              verdict = null;
            }
          }
          if (verdict?.kind === 'clear' && verdict.candidates[0] && !q.cancel) await quietLink(q, t, verdict.candidates[0]);
          q.done++;
          if (searched) await sleep(searchers.youtube.pause());
          continue;
        }
        // Tracks whose only source is a Spotify link nobody has checked: does Spotify play it here?
        // (After the searches, a few at a time, and gently: a big playlist can have thousands.)
        const batch = q.checks.splice(0, 3);
        const results = new Map();
        const again = [];
        let limited = null;
        await Promise.all(
          batch.map(async (t) => {
            const linkId = spotifyTrackId(t.spotify);
            try {
              const a = await spotifyAvailability(linkId);
              results.set(t.id, checkResult(linkId, a));
              if (!a.playable) {
                q.queue.push({ ...t, afterCheck: true }); // nothing to play after all: another copy, or YouTube, next
                q.total++;
              }
            } catch (err) {
              if (err.status === 429) {
                limited = err;
                again.push(t);
                return;
              }
            } // otherwise can't tell: leave it
            q.checking--;
            q.checked++;
          }),
        );
        await saveSpotifyChecks(results);
        if (limited) {
          q.checks.unshift(...again); // asked to slow down: wait, then these again
          await pauseFor(q, limited);
          continue;
        }
        if (!results.size) {
          if (++checkFailures >= 3) {
            // Spotify isn't answering (or is limiting us): leave the rest for another time.
            q.checking -= q.checks.length;
            q.checks.length = 0;
          }
        } else checkFailures = 0;
        await sleep(400);
      }
      q.status = q.cancel ? 'cancelled' : 'done';
    } catch (err) {
      q.status = 'error';
      q.error = err.message;
    }
  }

  /**
   * Tracks with nothing to play that are in the library more than once (the album version and a
   * compilation's, a copy added from YouTube or a file…; see sameSong): their empty sources are
   * filled from the other copy, before anything is searched. A Spotify link is only replaced when
   * Spotify won't play it here and the other copy's does. Links the user removed from a track
   * aren't brought back. → Set of the track ids that got something to play
   */
  async function copyFromTwins(ids) {
    const want = new Set(ids.map(String));
    if (!want.size) return new Set();
    const { musicDir } = await config();
    const data = await requireDb();
    const twinsOf = twinIndex(data.tracks.rows);
    const localOk = new Map(); // path → plays here?
    const playsLocal = async (path) => {
      if (!localOk.has(path)) localOk.set(path, (await files.localStatus(musicDir, path).catch(() => null)) === 'ok');
      return localOk.get(path);
    };
    // What each track could get: { id → { source → { value, from } } }
    const plans = new Map();
    for (const t of data.tracks.rows) {
      if (!want.has(t.id)) continue;
      const twins = [...twinsOf.same(t), ...twinsOf.alike(t)]; // identical links first
      if (!twins.length) continue;
      const plan = {};
      for (const source of ['youtube', 'bandcamp', 'soundcloud', 'local']) {
        if ((t[source] && !linkBlocked(t, source)) || removedBefore(t, source)) continue;
        for (const o of twins) {
          if (!o[source] || isUnlinked(t, source, o[source])) continue;
          if (STATUS_OF[source] && (linkBlocked(o, source) || sameLink(source, o[source], t[source]))) continue;
          if (source === 'local' && !(await playsLocal(o.local))) continue;
          plan[source] = { value: o[source], from: o };
          break;
        }
      }
      const blocked = t.spotify && t.spotify_status && t.spotify_status !== 'ok'; // Spotify won't play it here
      if ((!t.spotify && !removedBefore(t, 'spotify')) || blocked) {
        const o = twins.find((o) => o.spotify && o.spotify_status === 'ok' && !isUnlinked(t, 'spotify', o.spotify));
        if (o && spotifyTrackId(o.spotify) !== spotifyTrackId(t.spotify)) plan.spotify = { value: o.spotify, from: o };
      }
      if (Object.keys(plan).length) plans.set(t.id, plan);
    }
    if (!plans.size) return new Set();
    const patches = await db.mutate(['tracks'], (d) => {
      const out = new Map();
      for (const row of d.tracks.rows) {
        const plan = plans.get(row.id);
        if (!plan) continue;
        const patch = {};
        for (const [source, { value, from }] of Object.entries(plan)) {
          if (source === 'spotify') {
            const blocked = row.spotify && row.spotify_status && row.spotify_status !== 'ok';
            if (row.spotify && !blocked) continue; // got one meanwhile
            patch.spotify = row.spotify = value;
            patch.spotify_status = row.spotify_status = 'ok';
            patch.art = row.art = from.art || '';
          } else {
            if (row[source] && !linkBlocked(row, source)) continue;
            patch[source] = row[source] = value;
            if (STATUS_OF[source]) patch[STATUS_OF[source]] = row[STATUS_OF[source]] = from[STATUS_OF[source]] ?? '';
          }
        }
        if (!hasLength(row) && Number(Object.values(plan)[0].from.duration) > 0) patch.duration = row.duration = String(Object.values(plan)[0].from.duration);
        if (patch.local) patch.local_status = 'ok'; // (only files that play here are copied)
        if (Object.keys(patch).length) out.set(row.id, { ...patch, ...coverPatch(row, patch) });
      }
      return out;
    });
    for (const [id, patch] of patches) {
      publish(id, patch);
      for (const s of HEALTH_SOURCES) if (patch[s]) health.linked(id, s, patch[s], 'copy');
    }
    if (patches.size) kickFill(); // covers and lengths for the new links
    return new Set(patches.keys());
  }

  /**
   * Auto-link: another copy of the track in the library (identical links first, then the same song)
   * with a `source` link it can use → a clear match for the review, else null. For Spotify, only
   * for tracks without a link or whose link Spotify won't play (an unchecked one is checked first).
   */
  function copyVerdict(source, r, twins) {
    if (!r) return null;
    if (source === 'spotify' && r.spotify && (!r.spotify_status || r.spotify_status === 'ok')) return null; // plays, or is checked first
    const by = ['another copy in your library'];
    for (const o of [...twins.same(r), ...twins.alike(r)]) {
      if (isUnlinked(r, source, o[source])) continue;
      if (source === 'bandcamp') {
        const url = o.bandcamp && bandcampUrl(o.bandcamp);
        if (!url || bcBlocked(o) || url === bandcampUrl(r.bandcamp)) continue;
        const thumb = !spotifyTrackId(o.spotify) ? o.art : '';
        return { kind: 'clear', candidates: [{ id: url, title: o.title, sub: [o.artist, o.album].filter(Boolean).join(' · '), seconds: Number(o.duration) || 0, thumb, by }] };
      }
      if (source === 'youtube') {
        const id = videoId(o.youtube);
        if (!id || ytBlocked(o) || id === videoId(r.youtube)) continue;
        const candidate = { id, title: o.title, sub: o.artist, seconds: Number(o.duration) || 0, thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, by };
        return { kind: 'clear', candidates: [candidate] };
      }
      const id = spotifyTrackId(o.spotify);
      if (!id || o.spotify_status !== 'ok' || id === spotifyTrackId(r.spotify)) continue;
      const sub = [o.artist, o.album].filter(Boolean).join(' · ');
      return { kind: 'clear', candidates: [{ id, title: o.title, sub, seconds: Number(o.duration) || 0, thumb: o.art, playable: true, by }] };
    }
    return null;
  }

  /**
   * Saves a quietly found YouTube video as the link (unless the track got a working one meanwhile),
   * once YouTube says the video may play here: a clear match that won't play is no use.
   */
  async function quietLink(q, t, video) {
    if (ytBlocked(t) && video.id === videoId(t.youtube)) return;
    const status = await youtubeEmbeddable(video.id).catch(() => null);
    if (status && status !== 'ok') return;
    const patch = await db.mutate(['tracks'], (d) => {
      const row = d.tracks.rows.find((r) => r.id === t.id);
      // Not if it got a link meanwhile, or the user has removed a YouTube link from it before, or
      // its title or artist changed since it was searched for (that video was for the old ones).
      if (!row || (row.youtube && !ytBlocked(row)) || removedBefore(row, 'youtube') || isUnlinked(row, 'youtube', video.id)) return null;
      if (row.title !== t.title || row.artist !== t.artist) return null;
      const p = { youtube: (row.youtube = watchUrl(video.id)), youtube_status: (row.youtube_status = status ?? '') };
      if (video.seconds > 0 && !hasLength(row)) p.duration = row.duration = String(video.seconds);
      return p;
    });
    if (!patch) return;
    publish(t.id, patch);
    health.linked(t.id, 'youtube', patch.youtube, 'search');
    q.linked++;
    q.linkedIds.add(t.id);
    forget('youtube', [t.id]);
    const pending = job?.source === 'youtube' && job.proposals.find((p) => p.id === t.id && !p.linked);
    if (pending) {
      pending.linked = true;
      await saveReview();
    }
  }

  /** Which tracks a { playlistId } | { trackIds } | { all } target means, and how to describe it. */
  function resolveTarget(data, input) {
    if (input?.playlistId) {
      const playlist = findItem(data, 'playlist', String(input.playlistId)).row;
      return {
        playlistId: playlist.id,
        label: `“${playlist.name}”`,
        want: new Set(data.entries.rows.filter((e) => e.playlist_id === playlist.id).map((e) => e.track_id)),
      };
    }
    if (Array.isArray(input?.trackIds)) {
      const want = new Set(input.trackIds.map(String));
      return { playlistId: null, label: `${want.size} selected ${want.size === 1 ? 'track' : 'tracks'}`, want };
    }
    if (input?.all) return { playlistId: null, label: 'your library', want: null };
    throw new HttpError(400, 'Which tracks?');
  }

  async function runJob(j, todo, creds) {
    const searcher = searchers[j.source];
    const statuses = new Map(); // Spotify playability learned along the way
    let failures = 0;
    try {
      for (let i = 0; i < todo.length && !j.cancel; i++) {
        const t = todo[i];
        // Searched before, itself or another copy of the song ("search again": only in this run).
        const known = (j.fresh ? null : recall(j.source, t)) ?? recallTwin(j.source, t, t.twins, j.fresh ? j.startedAt : 0);
        if (!known && !t.fromCopy && j.blocked) {
          // The service asked for a long wait: don't search, just use what's remembered.
          j.unsearched = (j.unsearched ?? 0) + 1;
          j.done++;
          continue;
        }
        try {
          let verdict;
          if (t.fromCopy) {
            verdict = t.fromCopy; // another copy in the library has it: nothing to search
            j.copies = (j.copies ?? 0) + 1;
          } else if (known) {
            verdict = { kind: known.kind, candidates: known.candidates }; // searched before: no need to again
            j.reused = (j.reused ?? 0) + 1;
          } else {
            verdict = await searcher.find(t, creds, statuses);
            if (verdict.kind !== 'skip') remember(j.source, t, verdict);
          }
          verdict = usableFor(verdict, t, j.source);
          if (verdict.kind === 'skip') j.fine = (j.fine ?? 0) + 1;
          else if (verdict.kind === 'none') j.none++;
          else {
            j.proposals.push({
              id: t.id,
              title: t.title,
              artist: t.artist,
              album: t.album,
              song: t.song, // the same for copies of one song, shown together in the review
              ...verdict,
              replaces:
                j.source === 'spotify' && t.spotify
                  ? statuses.get(t.id)?.status || t.spotify_status
                  : j.source === 'youtube' && ytBlocked(t)
                    ? t.youtube_status
                    : j.source === 'bandcamp' && bcBlocked(t)
                      ? t.bandcamp_status
                      : undefined,
              linked: false,
            });
          }
          failures = 0;
        } catch (err) {
          if (err instanceof HttpError && err.status === 400) throw err; // bad credentials: no point going on
          if (err.status === 429) {
            // Asked to slow down: wait, then this track again. Waits of hours (Spotify does
            // that) aren't sat out: the rest use remembered results, and the job says when to
            // auto-link again for the others.
            if ((err.retryAfter ?? 0) > LONG_WAIT) j.blocked = { service: labelOf(err.service ?? ''), until: Date.now() + err.retryAfter };
            else await pauseFor(j, err);
            i--;
            continue;
          }
          j.failed++;
          if (++failures >= 5) throw new Error(`${searcher.label} searches keep failing (${err.message})`);
        }
        j.done++;
        if (j.done % 20 === 0) {
          await saveReview();
          await saveSpotifyChecks(statuses);
          statuses.clear();
        }
        if (!known && !t.fromCopy) await sleep(searcher.pause());
      }
      j.status = j.cancel ? 'cancelled' : 'done';
    } catch (err) {
      j.status = 'error';
      j.error = err.message;
    }
    await saveSpotifyChecks(statuses).catch(() => {});
    await Promise.all([saveReview(), saveMemory()]); // now, not "soon": the server may be stopped next
  }

  return {
    config,
    /** settings.json, for the password (auth.js). */
    settingsStore: { read: readSettings, write: writeSettings },

    /**
     * Starts the background work, once the app is actually being served (`vite` or `vite
     * preview`; never for a build): indexing the music folder so the first search is quick,
     * local copies (a network music folder), and the lengths still missing.
     */
    async warm() {
      kickCopies(3000);
      const { musicDir } = await config();
      if ((await fsp.stat(musicDir).catch(() => null))?.isDirectory()) {
        files.warmIndex(musicDir);
        await files.loadIndex(musicDir);
      }
      kickFill(4000); // lengths still missing (once the page has had a chance to load)
      health.start(); // links checked again, a few at a time
      sharing.start(); // shared playlists' pages put up again when they change
      sync.start(); // Spotify Sync, if it's on
    },

    async snapshot() {
      const at = cursor(); // before loading: changes after this are sent again (harmless)
      const { musicDir, chosenMusicDir, settings } = await config();
      const data = await db.load();
      const found = await musicDirFound(musicDir);
      const info = {
        initialized: Boolean(data),
        musicDir: shown(musicDir),
        musicDirFound: found,
        // (In a container, when the folder chosen in Settings isn't there: the one used is the mounted one.)
        musicDirChosen: chosenMusicDir !== musicDir ? shown(chosenMusicDir) : null,
        // In a container: where your music is mounted, and that folder as it is on your computer
        // (null when compose.yaml didn't say: then it shows as /music).
        container: musicMount ? { musicMount, musicHost: hp.hostOf(musicMount) } : null,
        dataDir: portable(dataDir),
        dataPath: shown(dataDir),
        // (In a container: the folder of yours mounted for files to bring in, as on your computer.)
        filesPath: filesMount && hp.hostOf(filesMount) ? hp.hostOf(filesMount) : null,
        cursor: at,
        busy: busy(),
        fill: fillView(),
        library: settings.library ?? null,
        spotifyApi: await (async () => {
          const c = await spotifyCreds();
          return c ? { configured: true, clientId: `${c.clientId.slice(0, 6)}…` } : { configured: false };
        })(),
        // (An account without the key it was signed in with can't be used: as good as not connected.)
        spotifyUser:
          settings.spotifyUser?.refreshToken && (await spotifyCreds())
            ? { connected: true, name: settings.spotifyUser.name ?? '', canStream: spotifyUser.canStream(settings.spotifyUser.scope), canSync: spotifyUser.canSync(settings.spotifyUser.scope) }
            : { connected: false },
        playOrder: playOrderOf(settings),
        backupLinks: settings.backupLinks === true, // backup YouTube links (health.js)
        // Spotify Sync (spotifysync.js): on, paused, the playlists synced, what's offered or waiting.
        spotifySync: (await sync.loaded, sync.view()),
        // Sharing playlists (sharing.js): where pages go, and the playlists shared ({ [id]: url }).
        sharing: { storage: storageView(shareStorageOf(settings)), pages: (await sharing.loaded, sharing.urls()) },
      };
      if (!data) return { tracks: [], playlists: [], folders: [], sources: [...PLAY_SOURCES], info };

      const known = new Set(data.tracks.rows.map((t) => t.id));
      const folderIds = new Set(data.folders.rows.map((f) => f.id));
      const lists = data.playlists.rows.map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        folderId: folderIds.has(p.folder_id) ? p.folder_id : '',
        position: order(p),
        createdAt: p.created_at || '',
        ids: [],
      }));
      const listById = new Map(lists.map((l) => [l.id, l]));
      for (const e of data.entries.rows) {
        const l = listById.get(e.playlist_id);
        if (l && known.has(e.track_id)) l.ids.push(e.track_id);
      }
      const folders = data.folders.rows.map((f) => ({
        id: f.id,
        name: f.name,
        parentId: folderIds.has(f.parent_id) && f.parent_id !== f.id ? f.parent_id : '',
        position: order(f),
        createdAt: f.created_at || '',
      }));
      const links = linkColumns(data.tracks.columns);
      // Answer "is the local file there?" from the saved folder scan where possible: checking
      // 2,000+ files one by one over a network share takes seconds.
      if (info.musicDirFound && data.tracks.rows.some((r) => r.local)) await files.loadIndex(musicDir);
      await covers.ready;
      const coverOf = (r, localStatus) => shownCover(r, localStatus, musicDir);
      const tracks = await Promise.all(
        data.tracks.rows.map(async (r) => {
          // Only what a track has: empty links, statuses and flags are left out, and the page works
          // out `locked` and `playlists` itself (a big library's response is a third smaller).
          const t = {
            id: r.id,
            title: r.title,
            artist: r.artist,
            album: r.album,
            duration: r.duration,
            origin: r.origin || 'manual',
            added_at: r.added_at,
          };
          const put = (k, v) => {
            if (v) t[k] = v;
          };
          put('spotify', r.spotify);
          put('spotify_status', r.spotify_status);
          for (const c of links) put(c, r[c]);
          put('youtube_status', r.youtube_status);
          put('bandcamp_status', r.bandcamp_status);
          put('soundcloud_status', r.soundcloud_status);
          if (r.local) {
            t.local = r.local;
            if (copies.has(r.local)) {
              t.local_copy = true; // a copy on this computer (network folders)
              t.local_status = 'ok'; // (plays even while the share is away: no need to ask it)
            } else {
              t.local_status = await files.localStatus(musicDir, r.local);
            }
          }
          put('cover', coverOf(r, t.local_status));
          if (r.chosen_cover) t.coverChosen = true;
          return t;
        }),
      );
      return { tracks, playlists: lists, folders, sources: ['spotify', ...links, 'local'], info };
    },

    // ── Importing a newer Spotify export (adds, never removes) ─────────────
    /** What importing an export would add. → a summary for the import window */
    async importPreview(input) {
      const { plan } = await planImport(input?.file);
      const titleOf = (id) => plan.trackInfo.get(id) ?? {};
      const count = (p) => p.items.length;
      return {
        newPlaylists: plan.newPlaylists.map((p) => ({ name: p.name, tracks: count(p) })),
        updates: plan.updates.map((u) => ({ playlistId: u.playlistId, name: u.name, tracks: count(u) })),
        removedBefore: plan.removedBefore.map((r) => ({
          playlistId: r.playlistId,
          name: r.name,
          tracks: r.items.map((it) => ({ id: it.id, title: titleOf(it.id).title, artist: titleOf(it.id).artist, album: titleOf(it.id).album })),
        })),
        deletedPlaylists: plan.deletedPlaylists.map((p) => ({ name: p.name, tracks: count(p) })),
        unchanged: plan.unchanged,
        synced: plan.synced, // (left out: Spotify Sync keeps them up to date)
        newTracks: plan.newTrackCount,
      };
    },

    /**
     * Imports an export without removing anything: new playlists are added, existing ones get
     * the tracks they're missing (at the end). Tracks you removed from a playlist, and playlists
     * you deleted, only come back if listed in `readd` ([{ playlistId, trackId }]) / `restore` (names).
     */
    async importApply(input) {
      const { plan } = await planImport(input?.file);
      const readd = new Set((Array.isArray(input?.readd) ? input.readd : []).map((r) => removalKey(r?.playlistId, r?.trackId)));
      const restore = new Set((Array.isArray(input?.restore) ? input.restore : []).map(String));
      const backup = await saveBackup('before-import');
      const result = await db.mutate(['tracks', 'playlists', 'entries', 'removed'], (d) => {
        const existing = new Set(d.tracks.rows.map((r) => r.id));
        let newTracks = 0;
        const addTrack = (id) => {
          if (existing.has(id)) return;
          const t = plan.trackInfo.get(id);
          if (!t) return;
          d.tracks.rows.push({ ...blankRow(d.tracks), ...t, origin: 'spotify', added_at: t.added_at || today() });
          existing.add(id);
          newTracks++;
        };
        const addEntry = (playlistId, it) => {
          addTrack(it.id);
          if (existing.has(it.id)) d.entries.rows.push({ playlist_id: playlistId, track_id: it.id, added_at: it.added_at || today() });
        };
        // (The plan was made before the backup: what changed since is looked at again here. A
        // playlist deleted meanwhile gets nothing; a track added to it meanwhile isn't added twice.)
        const alive = new Set(d.playlists.rows.map((p) => p.id));
        const has = new Set(d.entries.rows.map((e) => `${e.playlist_id}\n${e.track_id}`));
        const addMissing = (playlistId, it) => {
          if (!alive.has(playlistId) || has.has(`${playlistId}\n${it.id}`)) return false;
          has.add(`${playlistId}\n${it.id}`);
          addEntry(playlistId, it);
          return true;
        };
        // New playlists (and deleted ones you chose to bring back) go at the end of the sidebar.
        const taken = new Set(d.playlists.rows.map((p) => p.id));
        let position = Math.max(-1, ...[...d.playlists.rows, ...d.folders.rows].filter((x) => !(x.folder_id || x.parent_id)).map((x) => Number(x.position) || 0)) + 1;
        let playlists = 0;
        for (const p of [...plan.newPlaylists, ...plan.deletedPlaylists.filter((x) => restore.has(x.name))]) {
          const id = newId(taken, 4);
          d.playlists.rows.push({ id, name: p.name, description: p.description, folder_id: '', position: String(position++), created_at: today(), export_name: p.name });
          d.removed.rows = d.removed.rows.filter((r) => !(r.kind === 'playlist' && r.name === p.name));
          for (const it of p.items) addEntry(id, it);
          playlists++;
        }
        let added = 0;
        for (const u of plan.updates) for (const it of u.items) if (addMissing(u.playlistId, it)) added++;
        for (const r of plan.removedBefore) {
          const back = r.items.filter((it) => readd.has(removalKey(r.playlistId, it.id)));
          for (const it of back) if (addMissing(r.playlistId, it)) added++;
          forgetRemoved(d, r.playlistId, back.map((it) => it.id));
        }
        // Remember export names, so these playlists still match after you rename them.
        for (const [id, name] of plan.matchedNames) {
          const row = d.playlists.rows.find((p) => p.id === id);
          if (row && !row.export_name) row.export_name = name;
        }
        return { playlists, added, newTracks };
      });
      kickFill();
      return { ...result, backup: portable(backup) };
    },

    // ── Setup, start over, backups ───────────────────────────────────────
    /**
     * A Spotify export sent from the page (one on your phone, or on a computer that isn't this
     * server): kept in .cache/uploads for a day, under its own name, for the import to read like a
     * file picked here. → { path } (as the page shows paths)
     */
    async saveUpload(buffer, name) {
      const base = path.basename(String(name ?? '')).replace(/[^\w .()-]+/g, '_').slice(-120);
      if (!/\.(zip|json)$/i.test(base)) throw new HttpError(400, 'Choose my_spotify_data.zip, or a Playlist1.json from it');
      const dir = path.join(dataDir, '.cache', 'uploads');
      // (Yesterday's and older: gone.)
      for (const d of await fsp.readdir(dir).catch(() => [])) {
        if (!/^[0-9a-f]{12}$/.test(d)) continue;
        const st = await fsp.stat(path.join(dir, d)).catch(() => null);
        if (st && Date.now() - st.mtimeMs > 86_400_000) await fsp.rm(path.join(dir, d), { recursive: true, force: true }).catch(() => {});
      }
      const file = path.join(dir, crypto.randomBytes(6).toString('hex'), base);
      await writeAtomic(file, buffer, { mode: 0o600 });
      return { path: shown(file) };
    },
    async inspectSpotify(file) {
      if (!oneLine(file)) throw new HttpError(400, 'Choose my_spotify_data.zip or Playlist1.json');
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
          next.playlists.rows.push({ id, name: p.name, description: p.description, folder_id: '', position: String(i), created_at: today(), export_name: p.name });
          for (const it of p.items) next.entries.rows.push({ playlist_id: id, track_id: it.id, added_at: it.added_at });
        });
        const kept = input.keepLinks && current ? carryLinks(current.tracks, next.tracks) : 0;
        info = { source: 'spotify', at: new Date().toISOString(), ...exportSummary(exp), kept };
      } else if (input.source === 'empty') {
        info = { source: 'empty', at: new Date().toISOString() };
      } else if (input.source === 'sync') {
        // Spotify Sync: an empty library, the chosen playlists brought in (in the background).
        const ids = Array.isArray(input.spotifyIds) ? input.spotifyIds.map(String).filter((x) => /^[\w-]{6,64}$/.test(x)) : [];
        if (!ids.length) throw new HttpError(400, 'Choose the Spotify playlists to sync');
        const saved = (await readSettings()).spotifyUser;
        if (!saved?.refreshToken || !(await spotifyCreds())) throw new HttpError(409, 'Connect your Spotify account first');
        if (!spotifyUser.canSync(saved.scope)) throw new HttpError(409, 'Connect your Spotify account again: Spotify asks you to let Playlister change your playlists');
        info = { source: 'sync', at: new Date().toISOString(), playlists: ids.length };
      } else {
        throw new HttpError(400, 'Choose how to set up: Spotify Sync, a Spotify export, or empty');
      }

      if (job?.status === 'running') job.cancel = true;
      if (quiet) quiet.cancel = true;
      if (fill) fill.cancel = true;
      // (Backed up even when it's only partly there, say playlists.csv went missing: its tracks are.)
      const backup = current || Object.keys(await db.rawFiles()).length ? await saveBackup('before-start-over') : null;
      // Local copies (a network music folder): kept for the new library if asked (as spares until a
      // track links their file again; local auto-link prefers them), else those no track links go.
      if (input.keepCopies === true) await copies.keepAsSpares();
      // (With no sync round or import running: they'd write the old library's into this one.)
      await sync.exclusive(async () => {
        await db.replace(next);
        await sync.reset();
      });
      // Matches and search results belonged to the old library. (No old library, a fresh install:
      // what's there was fetched for this one, or came from a backup's caches: it stays.)
      job = null;
      quiet = null;
      if (current) {
        memory = {};
        tried = new Set();
        await Promise.all([saveReview(), saveMemory({ replace: true }), health.reset()]);
      } else await saveReview();
      kickFill();
      await writeSettings({ library: info });
      // (Spotify Sync: its first sync starts now; the page follows its progress.)
      const syncing = input.source === 'sync' ? await sync.begin({ spotifyIds: input.spotifyIds.map(String), all: input.all === true, privacy: input.privacy, whenGone: input.whenGone }) : null;
      return { ...info, syncing, backup: backup && portable(backup) };
    },

    backupZip,
    backupName: () => `playlister-backup-${stamp()}.zip`,

    /**
     * Playlists as a CSV for TuneMyMusic's "Upload file" source, in the layout of TuneMyMusic's
     * own CSV export: one row per track, with its playlist's name on each row (so one file can
     * hold several playlists). UTF-8 without a byte-order mark.
     * input: { playlistIds?, folderIds? } (folders include the playlists inside them) | { all: true }
     * → { name, csv, playlists, tracks }
     */
    async exportTuneMyMusic(input) {
      const data = await requireDb();
      const folders = new Map(data.folders.rows.map((f) => [f.id, f]));
      const folderPath = (id, seen = new Set()) => {
        const f = folders.get(id);
        if (!f || seen.has(id)) return [];
        seen.add(id);
        return [...folderPath(f.parent_id, seen), f.name];
      };
      const inside = (folderId, id) => {
        for (let f = folders.get(id), n = 0; f && n < 100; f = folders.get(f.parent_id), n++) if (f.id === folderId) return true;
        return false;
      };
      const wanted = new Set((Array.isArray(input?.playlistIds) ? input.playlistIds : []).map(String));
      const wantedFolders = (Array.isArray(input?.folderIds) ? input.folderIds : []).map(String);
      const lists = data.playlists.rows
        .filter((p) => input?.all || wanted.has(p.id) || wantedFolders.some((f) => p.folder_id === f || inside(f, p.folder_id)))
        .sort((a, b) => collator.compare(folderPath(a.folder_id).join('/'), folderPath(b.folder_id).join('/')) || Number(a.position) - Number(b.position));
      if (!lists.length) throw new HttpError(400, 'Choose at least one playlist to export');

      // Two playlists with the same name (in different folders) would merge on the other side.
      const counts = new Map();
      for (const p of lists) counts.set(p.name, (counts.get(p.name) ?? 0) + 1);
      const nameOf = (p) => (counts.get(p.name) > 1 ? [...folderPath(p.folder_id), p.name].join(' / ') : p.name);

      const byId = new Map(data.tracks.rows.map((r) => [r.id, r]));
      const quote = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [['Track name', 'Artist name', 'Album', 'Playlist name', 'Type', 'ISRC'].map(quote).join(',')];
      let tracks = 0;
      for (const p of lists) {
        for (const e of data.entries.rows) {
          if (e.playlist_id !== p.id) continue;
          const t = byId.get(e.track_id);
          if (!t?.title) continue;
          lines.push([t.title, t.artist, t.album, nameOf(p), 'Playlist', ''].map(quote).join(','));
          tracks++;
        }
      }
      if (!tracks) throw new HttpError(400, lists.length === 1 ? 'That playlist is empty' : 'Those playlists are empty');
      const ascii = (s) => s.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
      const name = `${lists.length === 1 ? ascii(lists[0].name) || 'playlist' : 'playlister-playlists'}-tunemymusic.csv`;
      return { name, csv: lines.join('\r\n') + '\r\n', playlists: lists.length, tracks };
    },

    /**
     * Restores a backup (a zip). `mode`: 'all' (the library, and everything with it), or
     * 'settings' (settings, this browser's preferences and what was fetched, the caches: no tracks
     * or playlists, nor what goes with them). `sameMachine`: made on this same computer, so the
     * waits services asked for still apply here (they're taken back).
     */
    async restore(buffer, { mode = 'all', sameMachine = false } = {}) {
      const everything = mode !== 'settings';
      let zip;
      try {
        // (Only the files a backup has, and not one that unpacks to more than 500 MB: a zip bomb.)
        zip = unzipLimited(new Uint8Array(buffer), (n) => !n.startsWith('__MACOSX') && (/\.(csv|json)$/i.test(n) || /(?:^|\/)cache\/(art|artist-art)\/[^/]+$/.test(n)));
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
      let next = null;
      if (everything) {
        if (!t || !p) throw new HttpError(400, 'That zip isn’t a Playlister backup (no tracks.csv / playlists.csv inside)');
        const table = (name, file) => {
          const buf = find(file);
          return buf ? parseTable(name, strFromU8(buf)) : emptyDb()[name];
        };
        next = {
          tracks: parseTable('tracks', strFromU8(t)),
          playlists: parseTable('playlists', strFromU8(p)),
          entries: table('entries', 'playlist_tracks.csv'),
          folders: table('folders', 'folders.csv'),
          removed: table('removed', 'removed.csv'),
        };
        if (next.tracks.rows.some((r) => !r.id) || next.playlists.rows.some((r) => !r.id)) {
          throw new HttpError(400, 'That backup looks damaged (rows without ids)');
        }
      } else if (!find('settings.json') && !find('manifest.json')) {
        throw new HttpError(400, 'That zip isn’t a Playlister backup (no settings.json inside)');
      }

      if (everything) {
        if (job?.status === 'running') job.cancel = true;
        if (quiet) quiet.cancel = true;
        quiet = null;
      }
      if (fill) fill.cancel = true;
      const backup = (await db.load()) || Object.keys(await db.rawFiles()).length ? await saveBackup('before-restore') : null;
      const parse = (name) => {
        try {
          return JSON.parse(strFromU8(find(name)));
        } catch {
          return null;
        }
      };
      // (With no sync round running: one would merge the old library's changes into this one.)
      if (everything) {
        await sync.exclusive(async () => {
          await db.replace(next);
          // Spotify Sync: the backup's (which playlists, as last synced); none in it: sync off.
          await sync.restore(parse('spotify-sync.json'));
        });
      }

      // Settings become the backup's, all of them (music folder, play order, copies, the playlists
      // the inbox skips…): one you changed since, or that the backup leaves at its default, goes
      // back too. (A zip without settings.json leaves them as they are.) Kept from this install:
      // - the Spotify key and the account signed in with it, which go together: a backup made
      //   without credentials leaves this install's; an older one with only the account (its key
      //   came from .env then) keeps this install's key for it;
      // - who may sign in: a restore never changes the password (an older backup can carry one
      //   nobody remembers).
      const saved = parse('settings.json');
      const current = await readSettings();
      const restoredAt = new Date().toISOString();
      let account = current.spotifyUser;
      if (isObject(saved)) {
        const patch = Object.fromEntries(Object.keys(current).map((k) => [k, undefined]));
        Object.assign(patch, saved);
        if (!isObject(saved.spotifyApi)) {
          patch.spotifyApi = current.spotifyApi;
          if (!isObject(saved.spotifyUser)) patch.spotifyUser = current.spotifyUser;
        }
        // (Where shared pages go, too: kept when the backup was made without credentials.)
        if (!isObject(saved.shareStorage)) patch.shareStorage = current.shareStorage;
        patch.password = current.password;
        // (Settings only: how this library came to be stays this one's: none, on a fresh install.)
        patch.library = everything ? { ...(isObject(saved.library) ? saved.library : {}), restoredAt } : current.library;
        await writeSettings(patch);
        account = patch.spotifyUser;
      } else if (everything) {
        await writeSettings({ library: { ...(isObject(current.library) ? current.library : {}), restoredAt } });
      }
      // Another Spotify account: nothing kept for the one before (its token, where its inbox is).
      if ((account?.refreshToken ?? '') !== (current.spotifyUser?.refreshToken ?? '')) await forgetAccount();

      // What goes with the library (settings only: none of it, the library here stays as it is).
      if (everything) {
        // Shared playlists' pages: the backup's, and those shared here since (still online: kept, so
        // they can be taken down).
        await sharing.restore(parse('shares.json'), { merge: true });

        // Unreviewed auto-link matches.
        const review = parse('autolink-review.json');
        job = review?.proposals ? { ...review, cancel: false } : null;
        await saveReview();
      }

      // Remembered search results.
      const remembered = parse('autolink-memory.json');
      memory = isObject(remembered) ? remembered : {};
      await saveMemory({ replace: true });

      if (everything) {
        // Listening history: added to what's here (nothing you've played since is lost).
        const history = find('plays.csv');
        if (history) await plays.merge(strFromU8(history));

        // The inbox's record (which Spotify tracks were handled, and how) goes with the library.
        const inboxCsv = find('inbox.csv');
        if (inboxCsv) await writeAtomic(inbox.file, inboxCsv);

        // Links that stopped working (and what replaced them) go with the library.
        const healthCsv = find('link-health.csv');
        await health.restore(healthCsv ? strFromU8(healthCsv) : '', parse('backup-links.json'), parse('cache/link-checks.json'));
      } else {
        await health.restoreChecks(parse('cache/link-checks.json'));
      }

      // The caches it holds (see backupZip): back, and read again by what keeps them in memory. (One
      // the backup doesn't have stays as it is here: it's only what was fetched.)
      for (const name of CACHE_FILES.filter((n) => n !== 'link-checks.json')) {
        const buf = find(`cache/${name}`);
        if (buf) await writeAtomic(path.join(dataDir, '.cache', name), buf);
      }
      for (const key of Object.keys(zip)) {
        const m = /(?:^|\/)cache\/(art|artist-art)\/([^/]+)$/.exec(key);
        if (m && !key.startsWith('__MACOSX') && PICTURE_FILE[m[1]].test(m[2])) await writeAtomic(path.join(dataDir, '.cache', m[1], m[2]), zip[key]);
      }
      genres.forget();
      artists.forget();
      await covers.reload();
      clearTimeout(pagesTimer);
      pages = null;
      tried = null;

      // The waits services asked for: only on the computer the backup was made on (elsewhere, its
      // connection hasn't been told to wait).
      const waitsTaken = sameMachine ? adoptLimits(parse('limits.json')) : 0;

      // The music-folder scan (saves rescanning a big or network folder).
      const scan = find('music-index.json');
      if (scan) await writeAtomic(indexFile, scan);
      files.invalidateIndex();
      probes.clear();
      // (In a container, a music folder from elsewhere that isn't there means the mounted one: see
      // config. Local links are relative to the music folder, so they carry over.)
      const { musicDir, chosenMusicDir } = await config();
      const musicDirFound = await folderFound(musicDir);
      if (musicDirFound) files.warmIndex(musicDir);
      kickFill();
      kickCopies();

      return {
        mode: everything ? 'all' : 'settings',
        tracks: next?.tracks.rows.length ?? 0,
        playlists: next?.playlists.rows.length ?? 0,
        folders: next?.folders.rows.length ?? 0,
        waits: waitsTaken,
        backup: backup && portable(backup),
        prefs: parse('ui-prefs.json'),
        musicDir: shown(musicDir),
        musicDirFound,
        musicDirChosen: chosenMusicDir !== musicDir ? shown(chosenMusicDir) : null,
      };
    },

    async saveSettings(input) {
      if (!isObject(input)) throw new HttpError(400, 'Expected a JSON object');
      if (input.musicDir != null) {
        if (!oneLine(input.musicDir)) throw new HttpError(400, 'Choose a local music folder');
        const dir = abs(input.musicDir);
        const st = await fsp.stat(dir).catch(() => null);
        if (!st?.isDirectory()) {
          // (In a container, only what's mounted can be seen: say which folder that is.)
          if (musicMount && !isInside(musicMount, dir)) {
            throw new HttpError(
              400,
              `Playlister runs in Docker here, and only sees ${hp.hostOf(musicMount) ?? musicMount} (DOCKER_MUSIC_DIR in .env): choose that folder or one in it, or change DOCKER_MUSIC_DIR and restart`,
            );
          }
          throw new HttpError(400, `Folder not found: ${shown(dir)}`);
        }
        await writeSettings({ musicDir: portable(dir) });
        probes.clear();
        shareOf = null; // (is the new one on a share?)
        kickCopies(500);
        files.invalidateIndex();
        files.warmIndex(dir);
      }
      // The order tracks play from their sources: each of them once (null: back to the usual one).
      if (input.playOrder !== undefined) {
        const order = input.playOrder === null ? PLAY_SOURCES : Array.isArray(input.playOrder) ? input.playOrder.map(String) : [];
        if (!isPlayOrder(order)) throw new HttpError(400, `playOrder lists each of ${PLAY_SOURCES.join(', ')} once`);
        await writeSettings({ playOrder: order.join() === PLAY_SOURCES.join() ? undefined : order });
      }
      // Backup YouTube links for tracks that play from one source only (health.js): the first is looked for soon.
      if (input.backupLinks !== undefined) {
        const on = input.backupLinks === true;
        await writeSettings({ backupLinks: on || undefined });
        if (on) health.soon();
      }
      if (input.spotifyApi !== undefined) {
        if (input.spotifyApi === null) {
          await writeSettings({ spotifyApi: undefined, spotifyUser: undefined }); // the account sign-in belongs to that app
          access = null;
        } else {
          const clientId = oneLine(input.spotifyApi?.clientId);
          let clientSecret = oneLine(input.spotifyApi?.clientSecret);
          // An empty secret means "keep the saved one" (the page never gets to see it).
          if (!clientSecret) clientSecret = (await readSettings()).spotifyApi?.clientSecret ?? '';
          if (!clientId || !clientSecret) throw new HttpError(400, 'Enter both the Client ID and the Client secret');
          await checkCredentials({ clientId, clientSecret });
          await writeSettings({ spotifyApi: { clientId, clientSecret } });
        }
      }
      // Where shared playlists' pages go (s3.js): checked (a file put, opened, deleted) before it's
      // saved. Not being able to put one is an error; the rest are warnings.
      const warnings = [];
      if (input.shareStorage !== undefined) {
        if (input.shareStorage === null) await writeSettings({ shareStorage: undefined });
        else {
          if (!isObject(input.shareStorage)) throw new HttpError(400, 'shareStorage: expected an object');
          const saved = shareStorageOf(await readSettings()) ?? {};
          const raw = {};
          for (const k of ['endpoint', 'region', 'bucket', 'folder', 'publicUrl', 'accessKeyId', 'secretAccessKey']) raw[k] = oneLine(input.shareStorage[k] ?? '');
          // Empty keys mean "keep the saved ones" (the page never gets to see them).
          if (!raw.accessKeyId) raw.accessKeyId = saved.accessKeyId ?? '';
          if (!raw.secretAccessKey) raw.secretAccessKey = saved.secretAccessKey ?? '';
          let cfg;
          try {
            cfg = storageConfig(raw);
            warnings.push(...(await createStorage(cfg).check()).warnings);
          } catch (err) {
            throw new HttpError(400, err.message);
          }
          await writeSettings({
            shareStorage: { endpoint: cfg.endpoint, region: raw.region, bucket: cfg.bucket, folder: cfg.folder, publicUrl: cfg.publicUrl, accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
          });
        }
      }
      return { ok: true, warnings };
    },

    // ── Spotify Sync (spotifysync.js) ────────────────────────────────────
    syncView: () => sync.loaded.then(sync.view),
    /** Your Spotify playlists, to choose which to sync (needs your account connected, allowing it). */
    syncChoices: async () => ({ playlists: await sync.choices() }),
    syncInspect: async (input) => ({ playlists: await sync.inspect(Array.isArray(input?.ids) ? input.ids : []) }),
    syncAdd: (input) => sync.add((Array.isArray(input?.spotifyIds) ? input.spotifyIds : []).map(String)),
    syncDismiss: (input) =>
      sync.dismiss({
        spotifyId: String(input?.spotifyId ?? ''),
        gone: Array.isArray(input?.gone) ? input.gone.map(String) : String(input?.gone ?? ''),
        clash: String(input?.clash ?? ''),
        remove: input?.remove === true,
      }),
    syncDrop: (input) => sync.drop(String(input?.playlistId ?? '')),
    syncPush: (input) => sync.push(String(input?.playlistId ?? '')),
    syncDecide: (input) => sync.decide(String(input?.playlistId ?? ''), input?.action === 'apply' ? 'apply' : 'keep'),
    syncConfigure: (input) => sync.configure(isObject(input) ? input : {}),
    syncNow: (input) => sync.now(input?.playlistId ? String(input.playlistId) : null),
    /** Turning sync on for this library: its playlists, each with the Spotify playlist of the same name. */
    syncMatches: async () => ({ playlists: await sync.matches() }),
    /** What a first sync would change: { pairs: [{ playlistId, spotifyId | 'new' }], truth } or { again: true } */
    syncPreview: async (input) => ({ playlists: await sync.preview(syncPairs(input)) }),
    /** …and doing it: the same, with { all, privacy }. */
    syncEnable: (input) => sync.enable({ ...syncPairs(input), all: input?.all === true, privacy: input?.privacy, whenGone: input?.whenGone }),

    // ── Sharing playlists (sharing.js) ───────────────────────────────────
    /** The Share window: the playlist's page (if shared), whether it's up to date, what's in it. */
    shareView: (id) => sharing.view(id),
    /** Shares a playlist (or puts its page up again): { auto? } → its page's record */
    sharePlaylist: (id, input) => sharing.share(id, { auto: typeof input?.auto === 'boolean' ? input.auto : undefined }),
    /** { auto }: whether its page is put up again when the playlist changes. */
    setShareAuto: (id, input) => sharing.setAuto(id, input?.auto === true),
    /** Looks (again) for links for its tracks that have none working online. */
    findShareLinks: (id) => sharing.findLinks(id),
    /** Takes its page down (`forget`: one Playlister can't take down is only forgotten). */
    unsharePlaylist: (id, { forget = false } = {}) => sharing.unshare(id, { forget }),
    /** The page as a file: 'preview' (looked at here) or 'file' (downloaded, covers inside). */
    sharePage: (id, mode) => sharing.pageHtml(id, mode),
    /** Every shared page, for Settings. */
    async sharedPages() {
      const ids = new Set(((await db.load())?.playlists.rows ?? []).map((p) => p.id));
      return { pages: await sharing.list((id) => ids.has(id)) };
    },
    /** Checks Settings → Sharing as saved (see saveSettings). → { warnings } */
    async checkShareStorage() {
      const raw = shareStorageOf(await readSettings());
      if (!raw) throw new HttpError(409, 'Sharing isn’t set up');
      try {
        return { warnings: (await createStorage(raw).check()).warnings };
      } catch (err) {
        throw new HttpError(502, err.message);
      }
    },

    // ── Tracks ───────────────────────────────────────────────────────────
    /** One track: { title, artist, …, playlistId? }. */
    async createTrack(input) {
      if (!isObject(input)) throw new HttpError(400, 'Expected a JSON object');
      input = await withSoundCloudLink(input);
      const { musicDir } = await config();
      const playlistId = input.playlistId ? String(input.playlistId) : null;
      return db.mutate(['tracks', 'entries', 'removed'], (d) => {
        if (playlistId) findItem(d, 'playlist', playlistId);
        const [id] = insertTracks(d, [input], musicDir);
        if (playlistId) appendToPlaylist(d, playlistId, [id], { skipPresent: false });
        return { id };
      }).then((r) => {
        fillOne(r.id).catch(() => {});
        return r;
      });
    },

    /**
     * Several at once: items are new tracks or { existingId }. With a playlistId they're all
     * appended to it in order (tracks already in it are skipped).
     */
    async createTracks(input) {
      let items = Array.isArray(input?.items) ? input.items : null;
      if (!items?.length) throw new HttpError(400, 'No tracks given');
      items = await Promise.all(items.map((it) => (isObject(it) ? withSoundCloudLink(it) : it)));
      const { musicDir } = await config();
      const playlistId = input.playlistId ? String(input.playlistId) : null;
      return db.mutate(['tracks', 'entries', 'removed'], (d) => {
        if (playlistId) findItem(d, 'playlist', playlistId);
        const known = new Set(d.tracks.rows.map((t) => t.id));
        const fresh = items.filter((it) => !it?.existingId);
        const newIds = insertTracks(d, fresh, musicDir);
        let k = 0;
        const ids = items.map((it) => (it?.existingId ? String(it.existingId) : newIds[k++])).filter((id) => known.has(id) || newIds.includes(id));
        const added = playlistId ? appendToPlaylist(d, playlistId, ids) : 0;
        return { created: newIds.length, added, ids };
      }).finally(() => kickFill());
    },

    async updateTrack(id, input) {
      if (!isObject(input)) throw new HttpError(400, 'Expected a JSON object');
      input = await withSoundCloudLink(input);
      const { musicDir } = await config();
      if (input.local) copies.holdFor(); // (its length is read from the file next)
      return db.mutate(['tracks'], (d) => {
        const row = d.tracks.rows.find((t) => t.id === id);
        if (!row) throw new HttpError(404, 'Track not found');
        const details = cleanDetails(input, { partial: true });
        const sources = cleanSources(input, d.tracks.columns, musicDir);
        if (row.origin === 'spotify') {
          // Their details come from Spotify; their links (Spotify's included) can change.
          const changed = Object.entries(details).some(([k, v]) => v !== row[k]);
          if (changed) throw new HttpError(403, 'Tracks imported from Spotify can’t be edited (their links and local file can).');
        }
        addColumns(d.tracks, Object.keys(sources));
        const before = { spotify: row.spotify, bandcamp: row.bandcamp, youtube: row.youtube, soundcloud: row.soundcloud };
        for (const [k, v] of Object.entries(sources)) if (v === row[k]) delete sources[k];
        for (const [k, v] of Object.entries(sources)) noteLinkChange(row, k, row[k], v);
        Object.assign(row, details, sources);
        if (row.spotify !== before.spotify) {
          row.spotify_status = ''; // a new link hasn't been checked yet
          row.art = ''; // …and its cover may differ
        } else if (row.bandcamp !== before.bandcamp && !spotifyTrackId(row.spotify)) row.art = '';
        else if ((row.soundcloud ?? '') !== (before.soundcloud ?? '') && scArtWanted(row)) row.art = ''; // (its artwork was the cover)
        if (row.youtube !== before.youtube) row.youtube_status = ''; // a new video: checked soon
        if ((row.soundcloud ?? '') !== (before.soundcloud ?? '')) row.soundcloud_status = ''; // likewise
        if ((row.bandcamp ?? '') !== (before.bandcamp ?? '')) row.bandcamp_status = '';
        linkedByYou(Object.keys(sources).map((source) => ({ id, source, value: row[source] })));
        return { ok: true };
      }).finally(() => fillOne(id).catch(() => {}));
    },

    /**
     * Sets or removes links on many tracks: { changes: [{ id, source, value }] } ('' removes).
     * Removed and replaced links are remembered (never suggested again).
     * → { changed, before: changes that undo it }
     */
    /**
     * Covers to choose from for a track ("Choose cover…"): what its own links have (Spotify,
     * Bandcamp, its music folder, the YouTube video) and what other tracks of its album, or other
     * copies of it, show; or with `search`, album covers found on Apple Music, Spotify (with the
     * API key) and Bandcamp for `q` (default: artist + album).
     * → { current, chosen, album: { name, ids }, query, candidates: [{ url, thumb, label, from }], errors }
     */
    async coverChoices(id, { search = false, q = '' } = {}) {
      const data = await requireDb();
      const r = data.tracks.rows.find((x) => x.id === String(id));
      if (!r) throw new HttpError(404, 'That track isn’t in the library');
      const { musicDir } = await config();
      await covers.ready;
      const localStatus = r.local ? await files.localStatus(musicDir, r.local) : null;
      const key = albumKey(r);
      const albumIds = key ? data.tracks.rows.filter((x) => albumKey(x) === key).map((x) => x.id) : [r.id];
      const artist = String(r.artist ?? '').split(/\s*(?:,|;|&)\s*/)[0];
      const query = oneLine(q) || [artist, r.album || files.coreTitle(r.title)].filter(Boolean).join(' ');
      const out = { current: shownCover(r, localStatus, musicDir), chosen: r.chosen_cover || '', album: { name: r.album, ids: albumIds }, query, candidates: [], errors: [] };
      const seen = new Set();
      const add = (c) => {
        if (c?.url && !seen.has(c.url)) {
          seen.add(c.url);
          out.candidates.push({ thumb: c.url, ...c });
        }
      };
      if (search) {
        const creds = await spotifyCreds();
        const searches = [['Apple Music', () => appleCovers(query)], ...(creds ? [['Spotify', () => spotifyCovers(creds, query)]] : []), ['Bandcamp', () => bandcampCovers(query)]];
        const results = await Promise.allSettled(searches.map(([, run]) => run()));
        results.forEach((res, i) => (res.status === 'fulfilled' ? res.value.forEach(add) : out.errors.push(`${searches[i][0]}: ${res.reason?.message ?? 'failed'}`)));
        return out;
      }
      // Its own links.
      if (r.chosen_cover) add({ url: r.chosen_cover, label: 'The one you chose', from: 'Chosen' });
      if (r.art) {
        const from = spotifyTrackId(r.spotify) ? 'Spotify' : r.bandcamp ? 'Bandcamp' : r.soundcloud ? 'SoundCloud' : 'Your library';
        add({ url: r.art, label: 'Found for it', from });
      }
      const tasks = [];
      const sid = spotifyTrackId(r.spotify);
      if (sid) tasks.push(spotifyAvailability(sid).then((a) => a.art && { url: a.art, label: 'Its Spotify track', from: 'Spotify' }));
      if (r.bandcamp) {
        tasks.push(bandcampDetails(r.bandcamp).then((d) => (d.tracks?.[0]?.art || d.art) && { url: d.tracks?.[0]?.art || d.art, label: 'Its Bandcamp page', from: 'Bandcamp' }));
      }
      const sc = soundcloudUrl(r.soundcloud);
      if (sc) tasks.push(soundcloudCheck(sc).then((c) => c.art && { url: c.art, label: 'Its SoundCloud track', from: 'SoundCloud' }));
      const file = r.local && localStatus === 'ok' ? files.resolveLocal(musicDir, r.local) : null;
      if (file) tasks.push(covers.get(file).then((e) => e && { url: `/api/art/${covers.key(file)}`, label: 'Its music folder', from: 'Local file' }));
      for (const res of await Promise.allSettled(tasks)) if (res.status === 'fulfilled') add(res.value);
      const vid = r.youtube && videoId(r.youtube);
      if (vid) add({ url: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`, label: 'Its YouTube video', from: 'YouTube' });
      // Other tracks of the album, other copies of it.
      const twins = twinIndex(data.tracks.rows);
      const album = key ? data.tracks.rows.filter((x) => x !== r && albumKey(x) === key) : [];
      for (const o of [...twins.same(r), ...twins.alike(r), ...album]) {
        add({ url: o.chosen_cover || o.art, label: `Shown for “${o.title}”`, from: 'Your library' });
      }
      return out;
    },

    /**
     * Asks YouTube now whether a track's video may play here (the icon's "Check again", or after
     * YouTube's player refused it: that alone isn't trusted, since some browsers get refusals for
     * every video). Saves the answer. → { status } ('ok', 'NOT_EMBEDDABLE', 'NOT_FOUND' or null)
     */
    async checkYouTube(input) {
      const data = await requireDb();
      const row = data.tracks.rows.find((r) => r.id === String(input?.id ?? ''));
      if (!(row && videoId(row.youtube))) throw new HttpError(404, 'That track has no YouTube link');
      return health.checkNow(row.id, 'youtube');
    },

    /**
     * Asks SoundCloud now whether a track's link plays outside SoundCloud (the icon's "Check again",
     * or after SoundCloud's player couldn't play it). Saves the answer. → { status } ('ok',
     * 'NOT_FOUND', 'NOT_EMBEDDABLE' or null)
     */
    async checkSoundCloud(input) {
      const data = await requireDb();
      const row = data.tracks.rows.find((r) => r.id === String(input?.id ?? ''));
      if (!(row && soundcloudUrl(row.soundcloud))) throw new HttpError(404, 'That track has no SoundCloud link');
      return health.checkNow(row.id, 'soundcloud');
    },

    /** Asks Bandcamp again whether a track's link plays ("Check again"). → { status } */
    async checkBandcamp(input) {
      const data = await requireDb();
      const row = data.tracks.rows.find((r) => r.id === String(input?.id ?? ''));
      if (!(row && bandcampUrl(row.bandcamp))) throw new HttpError(404, 'That track has no Bandcamp link');
      return health.checkNow(row.id, 'bandcamp');
    },

    // ── Link health (health.js) ──────────────────────────────────────────
    /** The page played a track's link, or couldn't: { id, source, ok } → { status } */
    linkPlayed: (input) => health.played(input),
    /** Checks a playlist's links that are due a check: { playlistId } → the job */
    checkLinks: (input) => health.checkPlaylist(input),
    linkCheck: () => ({ job: health.job() }),
    cancelLinkCheck: () => ({ job: health.cancelJob() }),
    /** Links that stopped working, and what replaced them. */
    async linkHealth() {
      return health.view(await db.load());
    },
    clearLinkHealth: (input) => health.clear(input),
    /** Backup YouTube links: how it's going ({ on, added, unsure, none, left, perDay }), and taking off what it added. */
    backupLinks: () => health.backups(),
    removeBackupLinks: () => health.removeBackups(),
    checkLinkAgain: (input) => health.again(input),

    /**
     * SoundCloud's player played a track's link: it plays here, and the player knows its length,
     * saved when the track has none (oEmbed doesn't say). { id, link, seconds } → { ok }
     */
    async soundcloudPlayed(input) {
      const id = String(input?.id ?? '');
      const link = soundcloudUrl(input?.link);
      const seconds = Math.round(Number(input?.seconds) || 0);
      if (!id || !link) throw new HttpError(400, 'Expected { id, link, seconds }');
      const patch = await db.mutate(['tracks'], (d) => {
        const r = d.tracks.rows.find((x) => x.id === id);
        if (!r || soundcloudUrl(r.soundcloud) !== link) return null;
        const p = {};
        if (r.soundcloud_status !== 'ok') p.soundcloud_status = r.soundcloud_status = 'ok';
        if (seconds > 0 && seconds < 24 * 3600 && !(Number(r.duration) > 0)) p.duration = r.duration = String(seconds);
        return Object.keys(p).length ? p : null;
      });
      if (patch) publish(id, patch);
      return { ok: true };
    },

    /** Sets, or with '' goes back to the automatic, the cover of tracks: { changes: [{ id, url }] } → { changed, before } */
    async setCover(input) {
      const changes = Array.isArray(input?.changes) ? input.changes : null;
      if (!changes?.length) throw new HttpError(400, 'No changes given');
      const usable = (u) => u === '' || (u.length <= 2000 && /^https:\/\/[^\s"'<>]+$/.test(u)) || /^\/api\/art\/[a-f0-9]{8,64}$/.test(u);
      for (const c of changes) {
        if (!usable(String(c?.url ?? ''))) throw new HttpError(400, 'That isn’t an image link Playlister can use: it has to start with https://');
      }
      const { musicDir } = await config();
      const { before, rows } = await db.mutate(['tracks'], (d) => {
        const byId = new Map(d.tracks.rows.map((r) => [r.id, r]));
        const before = [];
        const rows = [];
        for (const c of changes) {
          const row = byId.get(String(c?.id));
          const url = String(c?.url ?? '');
          if (!row || (row.chosen_cover ?? '') === url) continue;
          before.push({ id: row.id, url: row.chosen_cover ?? '' });
          row.chosen_cover = url;
          rows.push({ ...row });
        }
        return { before, rows };
      });
      await covers.ready;
      for (const r of rows) {
        const status = r.local ? await files.localStatus(musicDir, r.local) : null;
        publish(r.id, { cover: shownCover(r, status, musicDir), coverChosen: Boolean(r.chosen_cover) });
      }
      return { changed: before.length, before };
    },

    async setLinks(input) {
      let changes = Array.isArray(input?.changes) ? input.changes : null;
      if (!changes?.length) throw new HttpError(400, 'No changes given');
      changes = await Promise.all(
        changes.map(async (c) => (c?.source === 'soundcloud' && c.value ? { ...c, value: (await withSoundCloudLink({ soundcloud: c.value })).soundcloud } : c)),
      );
      const { musicDir } = await config();
      const done = []; // (what was set, for health.js)
      const result = await db.mutate(['tracks'], (d) => {
        done.length = 0;
        const byId = new Map(d.tracks.rows.map((r) => [r.id, r]));
        const before = [];
        let changed = 0;
        for (const c of changes) {
          const row = byId.get(String(c?.id));
          const source = String(c?.source ?? '');
          if (!row || !(source === 'local' || source === 'spotify' || PLAY_SOURCES.includes(source) || linkColumns(d.tracks.columns).includes(source))) continue;
          const value = cleanSources({ [source]: c.value ?? '' }, d.tracks.columns, musicDir)[source] ?? '';
          if (value === (row[source] ?? '')) continue;
          before.push({ id: row.id, source, value: row[source] ?? '' });
          noteLinkChange(row, source, row[source], value);
          row[source] = value;
          if (source === 'spotify') [row.spotify_status, row.art] = ['', ''];
          else if (source === 'youtube') row.youtube_status = '';
          else if (source === 'bandcamp') {
            row.bandcamp_status = '';
            if (!spotifyTrackId(row.spotify)) row.art = '';
          } else if (source === 'soundcloud') {
            if (scArtWanted(row)) row.art = ''; // (its artwork may have been the cover)
            row.soundcloud_status = '';
          }
          changed++;
          done.push({ id: row.id, source, value });
        }
        return { changed, before };
      });
      linkedByYou(done);
      if (result.changed) kickFill();
      return result;
    },

    /**
     * Checks (up to 50) tracks' Spotify links right now. → { statuses: { [trackId]: 'ok' | reason },
     * durations: { [trackId]: seconds }, covers: { [trackId]: image URL } } (lengths and covers are
     * only saved for tracks without one).
     */
    async checkSpotify(input) {
      const ids = Array.isArray(input?.trackIds) ? input.trackIds.map(String).slice(0, 50) : null;
      if (!ids?.length) throw new HttpError(400, 'No tracks given');
      const data = await requireDb();
      const want = new Set(ids);
      const rows = data.tracks.rows.filter((r) => want.has(r.id) && spotifyTrackId(r.spotify));
      const results = new Map();
      await eachLimit(rows, 3, async (r) => {
        const linkId = spotifyTrackId(r.spotify);
        try {
          results.set(r.id, checkResult(linkId, await spotifyAvailability(linkId)));
        } catch {} // couldn't tell: leave it unknown
      });
      await saveSpotifyChecks(results);
      return {
        statuses: Object.fromEntries([...results].map(([id, r]) => [id, r.status])),
        durations: Object.fromEntries([...results].filter(([, r]) => r.duration > 0).map(([id, r]) => [id, String(r.duration)])),
        covers: Object.fromEntries([...results].filter(([, r]) => r.art).map(([id, r]) => [id, r.art])),
      };
    },

    async deleteTracks(input) {
      const ids = new Set(Array.isArray(input?.ids) ? input.ids.map(String) : []);
      if (!ids.size) throw new HttpError(400, 'No tracks given');
      return db.mutate(['tracks', 'entries', 'removed'], (d) => {
        const before = d.tracks.rows.length;
        noteRemoved(d, d.entries.rows.filter((e) => ids.has(e.track_id)).map((e) => [e.playlist_id, e.track_id]));
        d.tracks.rows = d.tracks.rows.filter((t) => !ids.has(t.id));
        d.entries.rows = d.entries.rows.filter((e) => !ids.has(e.track_id));
        return { deleted: before - d.tracks.rows.length };
      });
    },

    /**
     * A local album folder's cover ({ file, type }) or null, by the key in a track's cover URL
     * (only folders of tracks in the library have one); extracted on first ask.
     */
    async localArt(key) {
      return /^[0-9a-f]{20}$/.test(String(key)) ? covers.byKey(String(key)) : null;
    },

    /** Pictures for artists: { artists: [{ name, title? }] } → { art: { [name]: url | null } } (see artistart.js) */
    async artistPictures(input) {
      return { art: await artists.pictures(input?.artists) };
    },
    /** A downloaded artist picture ({ file, type }) or null. */
    artistArt(key) {
      return artists.file(key);
    },

    /** The file to play for a track: its copy on this computer if there is one. → { file, key, copy } | null */
    async localFile(id) {
      const { musicDir } = await config();
      const row = (await db.load())?.tracks.rows.find((t) => t.id === id);
      if (!row?.local) return null;
      const copy = copies.playable(row.local);
      return { file: copy ?? files.resolveLocal(musicDir, row.local), key: row.local, copy: Boolean(copy) };
    },

    /** Playing a file from the share: see localcopies.js streaming(). */
    streamingFromShare: (key, stat, opts) => copies.streaming(key, stat, opts),
    /** A copy was played: check it against the share now and then. */
    verifyCopy: (key) => copies.verify(key).catch(() => {}),

    /** Local copies, for the page: progress, the setting, room left (`next`: list that many files waiting). */
    async localCopies({ next = 0 } = {}) {
      const { settings } = await config();
      await copies.ready;
      const st = await fsp.statfs(dataDir).catch(() => null);
      return { ...copies.view({ next: Math.min(200, Math.max(0, Math.floor(Number(next) || 0))) }), mode: copiesMode(settings), free: st ? st.bavail * st.bsize : null, folder: portable(path.join(dataDir, 'local-copies')) };
    },

    // ── Stats ──────────────────────────────────────────────────────────────
    /** Plays the page heard: { plays: [{ id, played_at, seconds, source, track_id, title, … }] } → { saved } */
    recordPlays(input) {
      return plays.record(input?.plays);
    },

    /**
     * Listening over a period (week, month, year, all) in time zone `tz`, what's stored where, and
     * the plays added from Spotify's history: { plays, first, last }.
     */
    async stats({ period, tz }) {
      const data = await db.load();
      const tracks = new Map((data?.tracks.rows ?? []).map((r) => [r.id, r]));
      const lists = new Map((data?.playlists.rows ?? []).map((r) => [r.id, r.name]));
      const [history, storage] = await Promise.all([plays.all(), storageUse()]);
      return { listening: summarize(history, { period, tz, tracks, lists }), storage, imported: importedFrom(history) };
    },

    // ── Home ───────────────────────────────────────────────────────────────
    /**
     * Home: this week's listening (totals, the week before, days in a row, the top artist and
     * track), the playlists played from most recently, and the inbox.
     */
    async home({ tz, check = false }) {
      const data = await db.load();
      const tracks = new Map((data?.tracks.rows ?? []).map((r) => [r.id, r]));
      const lists = new Map((data?.playlists.rows ?? []).map((r) => [r.id, r.name]));
      const history = await plays.all();
      const week = summarize(history, { period: 'week', tz, tracks, lists });
      // The latest play from each playlist that's still here, newest first.
      const recent = new Map();
      for (let i = history.length - 1; i >= 0 && recent.size < 12; i--) {
        const p = history[i];
        if (p.playlist_id && lists.has(p.playlist_id) && !recent.has(p.playlist_id)) recent.set(p.playlist_id, p.played_at);
      }
      const meta = await loadInboxMeta();
      // Opening Home reads the inbox playlist (check: its tracks, whatever Spotify's snapshot_id
      // says; not again within a few seconds); Home's other reloads check it if it's been a few
      // minutes. (Home asks again when it's done.)
      const since = Date.now() - (meta.checkedAt ?? 0);
      if (!inboxCheck && since > (check ? 10_000 : 3 * 60_000)) checkInbox({ force: check }).catch(() => {});
      return {
        week: { totals: week.totals, previous: week.previous, streak: week.streak, artist: week.artists[0] ?? null, track: week.tracks[0] ?? null },
        fromSpotify: importedFrom(history).plays, // (plays added from Spotify's history: Home says what its numbers count)
        recentLists: [...recent].map(([id, at]) => ({ id, at })),
        inbox: await inboxSummary(),
        links: await health.view(data), // links that stopped working (health.js)
      };
    },

    // ── The inbox (your Spotify playlist named "Playlister"; inbox.js) ──────
    /**
     * Its tasks, each with the playlist it could go to (suggestion) and others (options), and
     * the ones you dismissed. Where an artist doesn't settle it, genres are learned in the
     * background (genres: progress), and suggestions get better when that's done.
     */
    async inboxView() {
      const summary = await inboxSummary();
      const rows = await inbox.load();
      const data = await db.load();
      const trackRows = data?.tracks.rows ?? [];
      const known = await genres.all();
      const listIds = new Set((data?.playlists.rows ?? []).map((p) => p.id));
      const skip = (await readSettings()).inboxSkip?.filter?.((id) => listIds.has(id)) ?? [];
      const suggest = suggester({ rows: trackRows, entries: data?.entries.rows ?? [], lists: data?.playlists.rows ?? [], genres: known, skip: new Set(skip) });
      const asTask = (r) => ({
        id: r.spotify_id,
        title: r.title,
        artist: r.artist,
        album: r.album,
        duration: Number(r.duration) || 0,
        art: r.art,
        addedAt: r.added_at,
        trackId: r.track_id || null,
      });
      const byNewest = (a, b) => String(b.added_at).localeCompare(String(a.added_at));
      const all = [...rows.values()];
      const tasks = all
        .filter((r) => r.status === 'pending')
        .sort(byNewest)
        .map((r) => ({ ...asTask(r), ...suggest(r) }));

      // Genres settle what artists don't: learn the missing ones, the tasks' artists first, then
      // the artists in your playlists, most tracks first.
      if (tasks.some((t) => !t.suggestion)) {
        const inList = new Set((data?.entries.rows ?? []).map((e) => e.track_id));
        const byArtist = new Map();
        for (const r of trackRows) {
          if (!inList.has(r.id)) continue;
          const name = mainArtist(r.artist);
          const a = byArtist.get(name) ?? { name, titles: [], n: 0 };
          a.n++;
          if (a.titles.length < 2) a.titles.push(r.title);
          byArtist.set(name, a);
        }
        const wanted = [
          ...tasks.filter((t) => !t.suggestion).map((t) => ({ name: mainArtist(t.artist), titles: [t.title] })),
          ...[...byArtist.values()].sort((a, b) => b.n - a.n),
        ];
        await genres.learn(wanted);
      }
      return {
        summary,
        tasks,
        dismissed: all.filter((r) => r.status === 'dismissed').sort(byNewest).map(asTask),
        genres: genres.progress(),
        skip, // playlists never suggested
      };
    },

    /** The playlists the inbox never suggests (catch-alls): { playlistIds } (the whole list). → { skip } */
    async setInboxSkip(input) {
      if (!Array.isArray(input?.playlistIds)) throw new HttpError(400, 'Expected { playlistIds: [...] }');
      const data = await db.load();
      const listIds = new Set((data?.playlists.rows ?? []).map((p) => p.id));
      const skip = [...new Set(input.playlistIds.map(String))].filter((id) => listIds.has(id));
      await writeSettings({ inboxSkip: skip });
      return { skip };
    },

    /** Reads the inbox playlist on Spotify now (even if Spotify says it hasn't changed). → summary */
    async checkInboxNow() {
      await checkInbox({ force: true });
      return inboxSummary();
    },

    /**
     * Puts inbox tracks into playlists: { items: [{ id (Spotify), playlistId }] }. A track that
     * isn't in the library yet is added to it (with its Spotify link). → { added, created }
     */
    async inboxApply(input) {
      const items = (Array.isArray(input?.items) ? input.items : [])
        .map((x) => ({ id: String(x?.id ?? ''), playlistId: String(x?.playlistId ?? '') }))
        .filter((x) => x.id && x.playlistId);
      if (!items.length) throw new HttpError(400, 'Nothing to add');
      const rows = await inbox.load();
      const { musicDir } = await config();
      const done = await db
        .mutate(['tracks', 'entries', 'removed'], (d) => {
          const byId = new Map(d.tracks.rows.map((r) => [r.id, r]));
          const find = libraryIndex(d.tracks.rows);
          const listIds = new Set(d.playlists.rows.map((p) => p.id));
          const out = [];
          let created = 0;
          for (const it of items) {
            const r = rows.get(it.id);
            if (!r || r.status !== 'pending' || !listIds.has(it.playlistId)) continue;
            let t = byId.get(r.track_id) ?? find(r);
            if (!t) {
              const [id] = insertTracks(d, [{ title: r.title, artist: r.artist, album: r.album, duration: r.duration, spotify: `https://open.spotify.com/track/${r.spotify_id}` }], musicDir);
              t = d.tracks.rows.find((x) => x.id === id);
              byId.set(id, t);
              created++;
            }
            appendToPlaylist(d, it.playlistId, [t.id]);
            out.push({ id: it.id, trackId: t.id, playlistId: it.playlistId });
          }
          return { out, created };
        })
        .finally(() => kickFill());
      const now = new Date().toISOString();
      await inbox.change((all) => {
        for (const o of done.out) Object.assign(all.get(o.id), { status: 'added', track_id: o.trackId, playlist_ids: o.playlistId, handled_at: now });
        return { changed: done.out.length > 0 };
      });
      return { added: done.out.length, created: done.created };
    },

    /** Dismisses inbox tracks ({ ids }), or brings dismissed ones back ({ ids, restore: true }). → { changed } */
    async inboxDismiss(input) {
      const ids = (Array.isArray(input?.ids) ? input.ids : []).map(String);
      const back = input?.restore === true;
      const { n } = await inbox.change((rows) => {
        let count = 0;
        const now = new Date().toISOString();
        for (const id of ids) {
          const r = rows.get(id);
          if (!r || r.status !== (back ? 'dismissed' : 'pending')) continue;
          Object.assign(r, back ? { status: 'pending', handled_at: '' } : { status: 'dismissed', handled_at: now });
          count++;
        }
        return { changed: count > 0, n: count };
      });
      return { changed: n };
    },

    /** The plays added from Spotify's history: { plays, first, last } */
    async spotifyHistory() {
      return importedFrom(await plays.all());
    },

    /** What adding Spotify listening history from these files would add: { files: [paths] } → summary */
    previewSpotifyHistory(input) {
      return addSpotifyHistory(input, { dryRun: true });
    },
    /** Adds Spotify listening history from these files to the play log: { files: [paths] } → summary */
    importSpotifyHistory(input) {
      return addSpotifyHistory(input);
    },
    /** Takes the plays added from Spotify's history out again. → { removed } */
    async removeSpotifyHistory() {
      const { removed } = await plays.rewrite((current) => {
        let removed = 0;
        for (const id of current.keys()) {
          if (!IMPORTED.test(id)) continue;
          current.delete(id);
          removed++;
        }
        return { changed: removed > 0, removed };
      });
      return { removed };
    },

    /** { mode?: 'auto' | 'always' | 'off', paused?: boolean, remove?: true } → localCopies() */
    async setLocalCopies(input) {
      if (!isObject(input)) throw new HttpError(400, 'Expected a JSON object');
      if (input.mode !== undefined) {
        if (!['auto', 'always', 'off'].includes(input.mode)) throw new HttpError(400, 'mode is auto, always or off');
        await writeSettings({ localCopies: input.mode });
      }
      if (input.paused !== undefined) copies.setPaused(Boolean(input.paused));
      if (input.remove === true) await copies.removeAll();
      if (input.removeSpares === true) await copies.removeSpares();
      await syncCopies();
      return this.localCopies();
    },

    /** Copy these tracks' files first: { trackIds, priority } (3 playing, 2 coming up, 1 on screen). */
    async prioritizeCopies(input) {
      const ids = new Set((Array.isArray(input?.trackIds) ? input.trackIds : []).map(String));
      const priority = Math.min(3, Math.max(1, Number(input?.priority) || 1));
      const rows = (await db.load())?.tracks.rows ?? [];
      // In the order given (the playing track first, then what's next…).
      const order = [...ids];
      const keys = rows.filter((r) => ids.has(r.id) && r.local).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).map((r) => r.local);
      copies.prioritize(keys, priority, { 3: 'playing', 2: 'coming-up', 1: 'playlist' }[priority]);
      return { ok: true };
    },

    async localMatches(id) {
      const { musicDir } = await config();
      const track = (await requireDb()).tracks.rows.find((t) => t.id === id);
      if (!track) throw new HttpError(404, 'Track not found');
      copies.holdFor(); // (choosing a file: the share answers you first, while copying steps aside)
      const [start, matches] = await Promise.all([files.guessFolder(musicDir, track), files.suggestFiles(musicDir, track)]);
      return { start, files: matches };
    },

    /** Suggested details (from tags or the path) for one or more local files. */
    async inspectLocal(paths) {
      const list = (Array.isArray(paths) ? paths : [paths]).map(String).filter(Boolean).map(musicFromPage);
      if (!list.length) throw new HttpError(400, 'No files given');
      const { musicDir } = await config();
      copies.holdFor();
      const existing = existingIndex((await db.load())?.tracks.rows ?? [], musicDir);
      const out = new Array(list.length);
      let next = 0;
      const worker = async () => {
        while (next < list.length) {
          const i = next++;
          try {
            const d = await files.readDetails(musicDir, list[i]);
            out[i] = { ...d, existing: existing(d) };
          } catch (err) {
            if (!(err instanceof HttpError)) throw err;
            out[i] = { local: list[i], error: err.message };
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(6, list.length) }, worker));
      return out;
    },

    /** Details for a Spotify/YouTube/Bandcamp/SoundCloud link (a track, or every track of an album/playlist; a SoundCloud set's are read by the page). */
    async inspectLink(url) {
      if (!oneLine(url)) throw new HttpError(400, 'Paste a link');
      const { musicDir } = await config();
      const result = await linkDetails(oneLine(url));
      const existing = existingIndex((await db.load())?.tracks.rows ?? [], musicDir);
      return { ...result, tracks: result.tracks.map((t) => ({ ...t, existing: existing(t) })) };
    },

    /**
     * Tracks found by the page (a SoundCloud set's, read from SoundCloud's player), each with the
     * library's track that already has its link, as inspectLink gives them. { tracks } → { tracks }
     */
    async inspectExisting(input) {
      const list = Array.isArray(input?.tracks) ? input.tracks.slice(0, 2000).filter(isObject) : null;
      if (!list) throw new HttpError(400, 'No tracks given');
      const { musicDir } = await config();
      const existing = existingIndex((await db.load())?.tracks.rows ?? [], musicDir);
      const pick = (t) => Object.fromEntries(['title', 'artist', 'album', 'duration', 'soundcloud', 'art'].map((k) => [k, oneLine(t[k])]));
      return { tracks: list.map((t) => ({ ...pick(t), existing: existing(pick(t)) })) };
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
      const taken = await sync.nameTaken(null, name);
      if (taken) throw new HttpError(409, taken);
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
      // (Synced, it's renamed on Spotify too: never to the name of another playlist there.)
      const taken = 'name' in input ? await sync.nameTaken(id, nameOf(input.name)) : '';
      if (taken) throw new HttpError(409, taken);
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
      return db.mutate(['playlists', 'entries', 'removed', 'folders'], (d) => ({ deleted: dropPlaylists(d, ids) }));
    },

    async duplicatePlaylist(id) {
      // (A name of its own: "(copy 2)" when there's a "(copy)", here or on Spotify.)
      const lists = (await db.load())?.playlists.rows ?? [];
      const from = lists.find((p) => p.id === id)?.name ?? '';
      const used = new Set(lists.map((p) => p.name.toLowerCase()));
      let name = `${from} (copy)`;
      for (let n = 2; n < 1000 && (used.has(name.toLowerCase()) || (await sync.nameTaken(null, name))); n++) name = `${from} (copy ${n})`;
      return db.mutate(['playlists', 'entries', 'folders'], (d) => {
        const src = findItem(d, 'playlist', id).row;
        const newPid = newId(new Set(d.playlists.rows.map((p) => p.id)), 4);
        // (Not the export's playlist: a newer export's tracks go to the original, not the copy.)
        const row = { ...src, id: newPid, name, created_at: today(), export_name: '' };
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
      return db.mutate(['entries', 'removed'], (d) => {
        findItem(d, 'playlist', id);
        const known = new Set(d.tracks.rows.map((t) => t.id));
        return { added: appendToPlaylist(d, id, ids.filter((t) => known.has(t))) };
      });
    },

    /**
     * Moves the entries at 0-based `positions` to the end of playlist `to`, in one save: never in
     * neither playlist. Tracks already there aren't added twice, but still leave this one. `from`
     * is the list the positions are in; if the playlist has changed since, nothing is saved.
     */
    async moveToPlaylist(id, input) {
      const { positions, from } = input ?? {};
      const to = String(input?.to ?? '');
      if (!Array.isArray(positions) || !positions.length || !Array.isArray(from)) throw new HttpError(400, 'No tracks given');
      if (to === id) throw new HttpError(400, 'The tracks are already in this playlist');
      return db.mutate(['entries', 'removed'], (d) => {
        findItem(d, 'playlist', id);
        findItem(d, 'playlist', to);
        const known = new Set(d.tracks.rows.map((t) => t.id));
        const own = d.entries.rows.filter((e) => e.playlist_id === id && known.has(e.track_id));
        if (own.map((e) => e.track_id).join('\n') !== from.map(String).join('\n')) {
          throw new HttpError(409, 'The playlist changed in the meantime. Refresh and try again.');
        }
        const picked = new Set(positions);
        const moving = own.filter((_, i) => picked.has(i));
        if (!moving.length) throw new HttpError(400, 'No tracks given');
        const leaving = new Set(moving);
        d.entries.rows = d.entries.rows.filter((e) => !leaving.has(e));
        const still = new Set(own.filter((e) => !leaving.has(e)).map((e) => e.track_id)); // (another copy stays)
        noteRemoved(d, moving.filter((e) => !still.has(e.track_id)).map((e) => [id, e.track_id]));
        return { moved: moving.length, added: appendToPlaylist(d, to, moving.map((e) => e.track_id)) };
      });
    },

    /**
     * Replaces a playlist's tracks (reorder, remove, undo). `from` is the list the change was based
     * on; if the playlist has changed since, nothing is saved.
     */
    async setEntries(id, input) {
      const ids = Array.isArray(input?.trackIds) ? input.trackIds.map(String) : null;
      if (!ids) throw new HttpError(400, 'No tracks given');
      return db.mutate(['entries', 'removed'], (d) => {
        findItem(d, 'playlist', id);
        const known = new Set(d.tracks.rows.map((t) => t.id));
        const kept = new Set(ids);
        const gone = d.entries.rows.filter((e) => e.playlist_id === id && !kept.has(e.track_id)).map((e) => [id, e.track_id]);
        noteRemoved(d, gone);
        forgetRemoved(d, id, ids);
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
      await copies.ready;
      const result = await files.autoLink(musicDir, rows, { prefer: (rel) => copies.has(rel) });
      // Files already on this computer first (kept through a Start over).
      const copiedFirst = (a, b) => Number(Boolean(b.copied ?? b.candidates?.[0]?.copied)) - Number(Boolean(a.copied ?? a.candidates?.[0]?.copied));
      result.links.sort(copiedFirst);
      result.unsure.sort(copiedFirst);
      const byId = new Map(rows.map((r) => [r.id, r]));
      // Never suggest a file the user unlinked from that track.
      result.links = result.links.filter((l) => !isUnlinked(byId.get(l.id), 'local', l.local));
      result.unsure = result.unsure
        .map((u) => ({ ...u, candidates: u.candidates.filter((c) => !isUnlinked(byId.get(u.id), 'local', c.local)) }))
        .filter((u) => u.candidates.length);
      const withTrack = (l) => {
        const r = byId.get(l.id);
        return { ...l, title: r.title, artist: r.artist, album: r.album };
      };
      return { checked: rows.length, ...result, links: result.links.map(withTrack), unsure: result.unsure.map(withTrack) };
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
          health.linked(row.id, 'local', local, 'you');
          linked++;
        }
        return { linked };
      }).finally(() => kickFill());
    },

    // ── Auto-link (YouTube / Spotify) ────────────────────────────────────
    /**
     * Starts auto-link for `source` ('youtube' | 'spotify') over a playlist ({ playlistId }), some
     * tracks ({ trackIds }) or every track without that link ({ all: true }). Replaces any
     * unreviewed proposals.
     */
    async startAutoLink(input) {
      const source = input?.source;
      if (!searchers[source]) throw new HttpError(400, 'Auto-link works for spotify, youtube or bandcamp');
      if (job?.status === 'running') throw new HttpError(409, `Already searching ${searchers[job.source].label} for ${job.label}`);
      const creds = source === 'spotify' ? await spotifyCreds() : null;
      if (source === 'spotify' && !creds) {
        throw new HttpError(400, 'Spotify auto-link needs a Spotify API Client ID and secret: add them in Settings');
      }
      const data = await requireDb();
      const { playlistId, label, want } = resolveTarget(data, input);
      // Spotify auto-link also looks for another version of tracks whose link won't play here.
      // (Linked tracks that were never checked are checked first, and only searched if they won't play.)
      // (Likewise YouTube auto-link: tracks whose video won't play here get another one.)
      const needs = (t) =>
        source === 'spotify' ? !t.spotify || t.spotify_status !== 'ok' : source === 'youtube' ? !t.youtube || ytBlocked(t) : !t[source] || linkBlocked(t, source);
      const todo = data.tracks.rows
        .filter((t) => (!want || want.has(t.id)) && needs(t) && t.title)
        .map((t) => ({ id: t.id, title: t.title, artist: t.artist, album: t.album, duration: t.duration, spotify: t.spotify, spotify_status: t.spotify_status, youtube: t.youtube, youtube_status: t.youtube_status, bandcamp: t.bandcamp, bandcamp_status: t.bandcamp_status, unlinked: t.unlinked }));
      // Another copy of the song in the library already has the link: a clear match, no search.
      const twins = twinIndex(data.tracks.rows);
      const rowById = new Map(data.tracks.rows.map((r) => [r.id, r]));
      const todoById = new Map(todo.map((t) => [t.id, t]));
      for (const t of todo) {
        const row = rowById.get(t.id);
        const v = copyVerdict(source, row, twins);
        if (v) t.fromCopy = v;
        // Copies of one song: searched once (see recallTwin), and reviewed next to each other.
        t.twins = [...twins.same(row), ...twins.alike(row)];
        const others = t.twins.map((o) => todoById.get(o.id)).filter(Boolean);
        if (others.length) t.song = others.find((o) => o.song)?.song ?? t.id;
      }
      if (source === 'spotify') await checkCredentials(creds); // fail now, not one track at a time
      job = {
        id: crypto.randomUUID(),
        source,
        playlistId,
        label,
        total: todo.length,
        done: 0,
        none: 0,
        failed: 0,
        proposals: [],
        status: 'running',
        error: '',
        cancel: false,
        fresh: input.fresh === true,
        startedAt: Date.now(),
      };
      runJob(job, todo, creds);
      return jobView();
    },

    /** Proposals from auto-link that haven't been linked yet. */
    async reviewAutoLink() {
      await pickUpReview();
      return { job: jobView(), proposals: job ? job.proposals.filter((p) => !p.linked) : [] };
    },

    /** Saves reviewed links for the job's platform: [{ id, value }] where value is a video/track id or link. */
    async linkAutoLink(input) {
      const links = Array.isArray(input?.links) ? input.links : null;
      if (!links) throw new HttpError(400, 'No links given');
      const source = job?.source ?? input.source;
      if (!searchers[source]) throw new HttpError(400, 'Nothing to link');
      const result = await db.mutate(['tracks'], (d) => {
        const byId = new Map(d.tracks.rows.map((r) => [r.id, r]));
        let linked = 0;
        for (const l of links) {
          const row = byId.get(String(l?.id));
          if (!row) continue;
          // The match's length, if the track has none (searches report it).
          const key = source === 'youtube' ? videoId(l.value) : source === 'bandcamp' ? bandcampUrl(l.value) : spotifyTrackId(l.value);
          const cand = job?.proposals.find((p) => p.id === row.id)?.candidates.find((c) => (source === 'bandcamp' ? bandcampUrl(c.id) : c.id) === key);
          if (cand?.seconds > 0 && !hasLength(row)) row.duration = String(Math.round(cand.seconds));
          if (source === 'youtube') {
            const id = videoId(l.value);
            if (!id) continue;
            row.youtube = watchUrl(id);
            row.youtube_status = ''; // checked soon (in the background)
          } else if (source === 'bandcamp') {
            const url = bandcampUrl(l.value);
            if (!url || !/\/track\//.test(url)) continue;
            if (row.bandcamp !== url && !spotifyTrackId(row.spotify)) row.art = ''; // (its cover may come from Bandcamp)
            if (row.bandcamp !== url) row.bandcamp_status = '';
            row.bandcamp = url;
          } else {
            const id = spotifyTrackId(l.value);
            if (!id) continue;
            if (spotifyTrackId(row.spotify) !== id) row.art = '';
            row.spotify = spotifyUrl(id);
            // Already confirmed while searching? Otherwise it's checked when it's next on screen.
            const proposal = job?.proposals.find((p) => p.id === row.id);
            row.spotify_status = proposal?.candidates.some((c) => c.id === id && c.playable) ? 'ok' : '';
          }
          health.linked(row.id, source, row[source], 'you');
          linked++;
        }
        return { linked };
      });
      const done = new Set(links.map((l) => String(l?.id)));
      forget(source, done);
      kickFill(); // lengths and covers for the new links
      if (job) {
        for (const p of job.proposals) if (done.has(p.id)) p.linked = true;
        await saveReview();
      }
      return { ...result, job: jobView() };
    },

    /** Throws away the current proposals (and the finished job). */
    async discardAutoLink() {
      if (job?.status === 'running') throw new HttpError(409, 'Stop the search first');
      job = null;
      await saveReview();
      return { ok: true };
    },

    async bandcampStream(url) {
      return bandcampStream(url);
    },

    /** Starts (or extends) quiet YouTube linking for a playlist's tracks with nothing to play. */
    async startQuietLink(input) {
      const data = await requireDb();
      const playlist = findItem(data, 'playlist', String(input?.playlistId ?? '')).row;
      const inList = new Set(data.entries.rows.filter((e) => e.playlist_id === playlist.id).map((e) => e.track_id));
      // Before searching: the same song elsewhere in the library may already have something to play.
      const copied = await copyFromTwins((Array.isArray(input?.trackIds) ? input.trackIds.map(String) : []).filter((id) => inList.has(id)));
      const byId = new Map(data.tracks.rows.map((r) => [r.id, r]));
      const pick = (ids) =>
        (Array.isArray(ids) ? ids.map(String) : [])
          .filter((id) => inList.has(id) && !copied.has(id))
          .map((id) => byId.get(id))
          .filter((t) => t && (!t.youtube || ytBlocked(t)) && t.title && !removedBefore(t, 'youtube'));
      // Searched before? Skip it, unless that search found a clear match (then just link it).
      // (Another copy of the song searched before counts too.)
      const rows = (await requireDb()).tracks.rows; // (copyFromTwins may have changed them)
      const twins = twinsIn(rows);
      const now = new Map(rows.map((r) => [r.id, r]));
      const fresh = (t) => {
        const row = now.get(t.id);
        const m = recall('youtube', t) ?? (row && recallTwin('youtube', row, twins(row)));
        return !m || m.kind === 'clear';
      };
      const search = pick(input?.trackIds).filter(fresh);
      const check = pick(input?.checkIds).filter((t) => spotifyTrackId(t.spotify) && !t.spotify_status && fresh(t));

      if (quiet?.status === 'running' && quiet.playlistId === playlist.id) {
        // Already on it: just add what's new.
        quiet.copied += copied.size;
        quiet.total += copied.size;
        quiet.done += copied.size;
        for (const t of search.filter((t) => !quiet.seen.has(t.id))) {
          quiet.seen.add(t.id);
          quiet.queue.push(snapshot(t));
          quiet.total++;
        }
        for (const t of check.filter((t) => !quiet.seen.has(t.id))) {
          quiet.seen.add(t.id);
          quiet.checks.push(snapshot(t));
          quiet.checking++;
        }
        return quietView();
      }
      if (!search.length && !check.length) {
        // All tried before: nothing to search. (Say what was linked from other copies, if anything.)
        if (!copied.size) return null;
        const n = copied.size;
        return { id: crypto.randomUUID(), playlistId: playlist.id, total: n, done: n, linked: 0, copied: n, checking: 0, checked: 0, status: 'done', error: '' };
      }
      if (quiet?.status === 'running') quiet.cancel = true; // another playlist: this one now
      quiet = {
        id: crypto.randomUUID(),
        playlistId: playlist.id,
        queue: search.map(snapshot),
        checks: check.map(snapshot),
        seen: new Set([...search, ...check].map((t) => t.id)),
        total: search.length + copied.size, // (tracks linked from other copies count as done)
        checking: check.length,
        checked: 0,
        done: copied.size,
        linked: 0,
        linkedIds: new Set(),
        copied: copied.size,
        status: 'running',
        error: '',
        cancel: false,
      };
      runQuiet(quiet);
      return quietView();
    },

    quietLink: quietView,

    /** Services that asked Playlister to slow down right now: [{ service, seconds }]. */
    limits: () => ({ limits: currentLimits() }),

    /**
     * Starts connecting your Spotify account: → { url } of Spotify's sign-in page. Spotify sends
     * you back to http://127.0.0.1:<port>/ (the Redirect URI registered in your Spotify app).
     */
    async startSpotifyLogin(input) {
      const creds = await spotifyCreds();
      if (!creds) throw new HttpError(409, 'Add your Spotify API key in Settings first');
      const port = Number(input?.port) || 4173;
      const redirectUri = `http://127.0.0.1:${port}/`;
      const state = crypto.randomBytes(16).toString('hex');
      for (const [k, v] of logins) if (Date.now() - v.at > 15 * 60_000) logins.delete(k);
      logins.set(state, { redirectUri, origin: /^https?:\/\/[\w.:[\]-]+$/.test(String(input?.origin)) ? String(input.origin) : '', at: Date.now() });
      return { url: spotifyUser.authorizeUrl({ clientId: creds.clientId, redirectUri, state }), redirectUri };
    },

    /** Finishes it with the code Spotify sent back. → { name, origin } (where to go back to) */
    async finishSpotifyLogin(input) {
      const login = logins.get(String(input?.state ?? ''));
      if (!login) throw new HttpError(400, 'That Spotify sign-in expired or didn’t start here: try Connect again');
      logins.delete(String(input.state));
      const creds = await spotifyCreds();
      if (!creds) throw new HttpError(409, 'Add your Spotify API key in Settings first');
      const t = await spotifyUser.exchangeCode(creds, { code: String(input?.code ?? ''), redirectUri: login.redirectUri });
      access = { accessToken: t.accessToken, expiresAt: t.expiresAt };
      const profile = await spotifyUser.me(t.accessToken).catch(() => null);
      const name = profile?.display_name || profile?.id || '';
      // (Another account than the inbox was found for: it's looked for again, in this one's playlists.)
      if (profile?.id && (await loadInboxMeta()).userId && inboxMeta.userId !== profile.id) {
        await forgetAccount();
        access = { accessToken: t.accessToken, expiresAt: t.expiresAt };
      }
      await writeSettings({ spotifyUser: { refreshToken: t.refreshToken, name, scope: spotifyUser.SCOPES } });
      return { name, origin: login.origin };
    },

    /**
     * A short-lived access token (an hour at most) for Spotify's player in the page, which plays full
     * tracks through your account: → { accessToken, expiresAt }. (The refresh token and the app's
     * secret stay here.)
     */
    async spotifyPlaybackToken() {
      const saved = (await readSettings()).spotifyUser;
      if (!saved?.refreshToken) throw new HttpError(409, 'Connect your Spotify account in Settings first');
      if (!spotifyUser.canStream(saved.scope)) throw new HttpError(409, 'Connect your Spotify account again (Settings) to play full tracks: Spotify asks you to allow it');
      const accessToken = await accountToken();
      return { accessToken, expiresAt: access?.expiresAt ?? Date.now() + 30 * 60_000 };
    },

    /** Starts a Spotify track on the page's own Spotify player: { deviceId, uri, positionMs } */
    async spotifyPlay(input) {
      const deviceId = String(input?.deviceId ?? '');
      const uri = String(input?.uri ?? '');
      if (!/^[\w-]{8,128}$/.test(deviceId)) throw new HttpError(400, 'Which player? (no device id)');
      if (!/^spotify:track:[A-Za-z0-9]{22}$/.test(uri)) throw new HttpError(400, 'Not a Spotify track');
      const saved = (await readSettings()).spotifyUser;
      if (!saved?.refreshToken || !spotifyUser.canStream(saved.scope)) {
        throw new HttpError(409, 'Connect your Spotify account again (Settings) to play full tracks: Spotify asks you to allow it');
      }
      await spotifyUser.playOn(await accountToken(), { deviceId, uri, positionMs: Number(input?.positionMs) || 0 });
      return { ok: true };
    },

    async disconnectSpotifyAccount() {
      access = null;
      await writeSettings({ spotifyUser: undefined });
      return { ok: true };
    },

    /**
     * What you're playing on Spotify (or played last): → { track: { id, title, artist, album,
     * duration, art, url }, playing, playedAt, libraryId } | { track: null }
     */
    async spotifyNow() {
      const now = await spotifyUser.nowPlaying(await accountToken());
      if (!now) return { track: null };
      const data = await requireDb();
      const lib = data.tracks.rows.find((r) => spotifyTrackId(r.spotify) === now.track.id);
      return { ...now, track: { ...now.track, url: spotifyUrl(now.track.id) }, libraryId: lib?.id ?? null };
    },

    /** The Spotify page for a track's artist or album (kind), or a Spotify search for it. */
    async spotifyPageUrl(id, kind) {
      const row = (await requireDb()).tracks.rows.find((t) => t.id === id);
      if (!row) throw new HttpError(404, 'Track not found');
      return spotifyPageOf(row, kind === 'album' ? 'album' : 'artist');
    },

    /** Background changes since `since` (a cursor from the library or an earlier call). */
    changes(since) {
      const [epoch, n, rev] = String(since ?? '').split(':');
      const base = { cursor: cursor(), busy: busy(), fill: fillView() };
      if (epoch !== feed.epoch || (rev ?? '0') !== String(syncRev)) return { ...base, reset: true };
      const changes = {};
      for (const [id, patch] of feed.log.slice(Number(n) || 0)) changes[id] = { ...changes[id], ...patch };
      return { ...base, changes };
    },

    /** Track ids whose `source` search results are remembered, or another copy's (auto-link reuses them). */
    async rememberedIds(input) {
      const source = String(input);
      const { rows } = (await requireDb()).tracks;
      const twins = twinsIn(rows);
      return { ids: rows.filter((t) => recall(source, t) ?? recallTwin(source, t, twins(t))).map((t) => t.id) };
    },

    /** Spotify search results for the in-page search window (needs the Spotify API key). */
    async spotifySearch({ q, title, artist, album }) {
      const query = oneLine(q);
      if (!query) throw new HttpError(400, 'Type something to search for');
      const creds = await spotifyCreds();
      if (!creds) throw new HttpError(409, 'Searching Spotify needs your Spotify API key: add it in Settings');
      let results;
      try {
        results = await searchSpotify(creds, query, { limit: 20, maxWait: 30_000 });
      } catch (err) {
        if (err.status === 429) throw err;
        throw new HttpError(err instanceof HttpError ? err.status : 502, `Spotify search failed: ${err.message}`);
      }
      const track = oneLine(title) ? { title: oneLine(title), artist: oneLine(artist), album: oneLine(album) } : null;
      const best = track ? bestSpotifyMatch(results, track) : null;
      const used = new Map();
      for (const t of (await db.load())?.tracks.rows ?? []) {
        const id = spotifyTrackId(t.spotify);
        if (id) used.set(id, t.title);
      }
      return {
        best: best?.id ?? null,
        results: results.map((r) => ({
          id: r.id,
          title: r.title,
          artist: r.artists.join(', '),
          album: r.album,
          seconds: r.seconds,
          thumb: r.thumb,
          url: spotifyUrl(r.id),
          usedBy: used.get(r.id) ?? null,
        })),
      };
    },

    /** Bandcamp search results for the in-page search window (best-first, best match marked, when a track is given). */
    async bandcampSearch({ q, title, artist, album }) {
      const query = oneLine(q);
      if (!query) throw new HttpError(400, 'Type something to search for');
      const track = oneLine(title) ? { title: oneLine(title), artist: oneLine(artist), album: oneLine(album) } : null;
      let results;
      try {
        results = await searchBandcamp(query, track, { maxWait: 30_000 });
      } catch (err) {
        if (err.status === 429) throw err;
        throw new HttpError(502, `Bandcamp search failed: ${err.message}`);
      }
      if (track) results = rankBandcamp(results, track);
      const best = track ? pickBandcamp(results, track) : null;
      const used = new Map();
      for (const t of (await db.load())?.tracks.rows ?? []) {
        const url = t.bandcamp && bandcampUrl(t.bandcamp);
        if (url) used.set(url, t.title);
      }
      return { best: best?.id ?? null, results: results.map((r) => ({ ...r, usedBy: used.get(bandcampUrl(r.url)) ?? null })) };
    },

    // ── Other versions of a song (variants.js) ───────────────────────────
    /**
     * Other versions of a track (live, acoustic, demos, alternate takes, remixes, remasters…) on one
     * source: 'spotify' (needs the API key), 'youtube', 'bandcamp' or 'local' (the music folder).
     * The page asks each source at once and shows them as they come. Kept for an hour (`fresh`: asked again).
     * → { source, results: [{ source, id, link, title, artist, album, seconds, thumb, kind, descriptor,
     *   existing: { id, title } | null }], note: '' | 'no-key' | 'no-folder' }
     */
    async variants(id, source, { fresh = false } = {}) {
      if (!VARIANT_SOURCES.includes(source)) throw new HttpError(400, `Look for versions on ${VARIANT_SOURCES.join(', ')}`);
      const data = await requireDb();
      const t = data.tracks.rows.find((r) => r.id === id);
      if (!t) throw new HttpError(404, 'Track not found');
      if (!t.title) return { source, results: [], note: '' };
      const cacheKey = `${id}|${source}|${t.title}|${t.artist}|${t.album}`;
      const hit = variantCache.get(cacheKey);
      if (hit && !fresh && Date.now() - hit.at < 3600_000) return hit.value;
      const song = files.coreTitle(t.title.replace(/\s*[([]?\b(?:feat|ft|featuring)\.?\s[^)\]]*[)\]]?/gi, ' ')).trim();
      const artist = String(t.artist ?? '').split(/,|;|&|\s(?:feat|ft|featuring)\.?\s/i)[0].trim();
      const q = `${artist} ${song}`.trim();
      let raw = [];
      let note = '';
      // (A service that fails says so, as the page shows it: "YouTube search failed: …".)
      const failedSearch = (err) =>
        err.status === 429 || err instanceof HttpError
          ? err
          : new HttpError(502, `${{ spotify: 'Spotify', youtube: 'YouTube', bandcamp: 'Bandcamp', local: 'The music folder' }[source]} search failed: ${err.message}`);
      try {
        if (source === 'spotify') {
          const creds = await spotifyCreds();
          if (!creds) note = 'no-key';
          else {
            const found = await searchSpotify(creds, `track:"${song}"${artist ? ` artist:"${artist}"` : ''}`, { limit: 50, maxWait: 20_000 });
            raw = found.map((r) => ({ source, id: r.id, link: spotifyUrl(r.id), title: r.title, artist: r.artists.join(', '), artists: r.artists, album: r.album, seconds: r.seconds, thumb: r.thumb }));
          }
        } else if (source === 'youtube') {
          // The song, and the kinds of version a plain search buries.
          const seen = new Set();
          let failed = null;
          for (const extra of ['', 'live', 'acoustic', 'remix']) {
            let found;
            try {
              found = await searchYouTube(`${q} ${extra}`.trim(), { maxWait: 20_000 });
            } catch (err) {
              failed = err;
              if (err.status === 429) break; // (asked to slow down: what's found so far)
              continue; // (one search that fails: the others may still find some)
            }
            for (const v of found) {
              if (seen.has(v.id)) continue;
              seen.add(v.id);
              // "Artist - Song (Live 1977)": the song part, its version words kept ("(Remastered)" too).
              const m = /^(.+?)\s+[-–—|]\s+(.+)$/.exec(v.title);
              const named = m && norm(m[1]).includes(norm(artist).split(' ')[0] ?? '') ? m : null;
              const split = splitVideoTitle(v.title, v.channel);
              raw.push({
                source,
                id: v.id,
                link: watchUrl(v.id),
                title: named ? named[2] : v.title,
                shown: v.title,
                artist: named ? named[1] : split.artist,
                channel: v.channel,
                album: '',
                seconds: v.seconds,
                thumb: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
              });
            }
          }
          if (!raw.length && failed) throw failed; // (every search failed: say why)
        } else if (source === 'bandcamp') {
          const found = await searchBandcamp(q, { title: t.title, artist, album: t.album });
          raw = found.map((r) => ({ source, id: bandcampUrl(r.url) ?? r.url, link: r.url, title: r.title, artist: r.artist, album: r.album, seconds: 0, thumb: r.thumb }));
        } else {
          const { musicDir } = await config();
          if (!(await musicDirFound(musicDir))) note = 'no-folder';
          else {
            let rels = await files.searchFiles(musicDir, q);
            if (!rels.length) rels = await files.searchFiles(musicDir, song);
            raw = rels.map((rel) => ({ source, id: rel, link: rel, ...files.guessFromPath(rel), seconds: 0, thumb: '' }));
          }
        }
      } catch (err) {
        throw failedSearch(err);
      }
      // Never the track's own links; links already in the library are marked (adding one adds that track).
      const own = new Set(
        [
          spotifyTrackId(t.spotify) && `spotify:${spotifyTrackId(t.spotify)}`,
          videoId(t.youtube) && `youtube:${videoId(t.youtube)}`,
          bandcampUrl(t.bandcamp) && `bandcamp:${bandcampUrl(t.bandcamp)}`,
          t.local && `local:${t.local}`,
        ].filter(Boolean),
      );
      const byLink = new Map();
      for (const r of data.tracks.rows) {
        const keys = [
          spotifyTrackId(r.spotify) && `spotify:${spotifyTrackId(r.spotify)}`,
          videoId(r.youtube) && `youtube:${videoId(r.youtube)}`,
          bandcampUrl(r.bandcamp) && `bandcamp:${bandcampUrl(r.bandcamp)}`,
          r.local && `local:${r.local}`,
        ];
        for (const k of keys) if (k && !byLink.has(k)) byLink.set(k, { id: r.id, title: r.title });
      }
      const results = classify(t, raw, own).map((r) => ({ ...r, existing: byLink.get(`${r.source}:${r.id}`) ?? null }));
      const value = { source, results, note };
      if (variantCache.size > 200) variantCache.clear();
      variantCache.set(cacheKey, { at: Date.now(), value });
      return value;
    },

    /**
     * Adds another version as a track of its own: { trackId, playlistId?, variant: { source, link,
     * title, artist, album, seconds } }. One already in the library is that track. In a playlist, it
     * goes right after the song it's a version of (else at the end). → { id, created, added }
     */
    async addVariant(input) {
      const v = isObject(input?.variant) ? input.variant : null;
      const source = String(v?.source ?? '');
      if (!v || !VARIANT_SOURCES.includes(source) || !oneLine(v.link)) throw new HttpError(400, 'Which version?');
      const { musicDir } = await config();
      const data = await requireDb();
      const keyOf = (s, value) => (s === 'local' ? files.toStoredLocal(musicDir, value) : linkKey(s, value));
      const want = keyOf(source, v.link);
      const existing = data.tracks.rows.find((r) => r[source] && keyOf(source, r[source]) === want) ?? null;
      let item = null;
      if (!existing) {
        item = { title: oneLine(v.title), artist: oneLine(v.artist), album: oneLine(v.album), duration: Number(v.seconds) > 0 ? String(Math.round(v.seconds)) : '', [source]: oneLine(v.link) };
        if (source === 'local') {
          const tags = await files.readDetails(musicDir, v.link).catch(() => null); // (its tags: better than its path)
          if (tags) item = { ...item, title: tags.title || item.title, artist: tags.artist || item.artist, album: tags.album || item.album, duration: tags.duration || item.duration };
        }
        if (!item.title) throw new HttpError(400, 'That version has no title');
      }
      const playlistId = input.playlistId ? String(input.playlistId) : null;
      const after = String(input.trackId ?? '');
      const result = await db.mutate(['tracks', 'entries', 'removed'], (d) => {
        if (playlistId) findItem(d, 'playlist', playlistId);
        const id = existing?.id ?? insertTracks(d, [item], musicDir)[0];
        let added = false;
        if (playlistId) {
          forgetRemoved(d, playlistId, [id]);
          rewritePlaylist(d.entries, playlistId, (own) => {
            if (own.some((e) => e.track_id === id)) return own; // (already in it)
            const at = own.map((e) => e.track_id).lastIndexOf(after);
            const entry = { playlist_id: playlistId, track_id: id, added_at: today() };
            if (at >= 0) own.splice(at + 1, 0, entry);
            else own.push(entry);
            added = true;
            return own;
          });
        }
        return { id, created: !existing, added };
      });
      if (result.created) fillOne(result.id).catch(() => {});
      return result;
    },

    /** A file in the music folder to preview (another version found there): { file } (only audio inside it). */
    async musicFile(rel) {
      const { musicDir } = await config();
      const file = files.resolveLocal(musicDir, String(rel ?? ''));
      if (!file || !isInside(musicDir, file) || !files.mediaType(file)) throw new HttpError(404, 'Not a file in your music folder');
      return { file };
    },

    /** YouTube search results for the in-page search window (best match marked when a track is given). */
    async youtubeSearch({ q, title, artist }) {
      const query = oneLine(q);
      if (!query) throw new HttpError(400, 'Type something to search for');
      let results;
      try {
        results = await searchYouTube(query, { maxWait: 30_000 });
      } catch (err) {
        if (err.status === 429) throw err; // "asked Playlister to slow down: trying again in …"
        throw new HttpError(502, `YouTube search failed: ${err.message}`);
      }
      const best = oneLine(title) ? pickVideo(results, { title: oneLine(title), artist: oneLine(artist) }) : null;
      const used = new Map();
      for (const t of (await db.load())?.tracks.rows ?? []) {
        const id = t.youtube && videoId(t.youtube);
        if (id) used.set(id, t.title);
      }
      return {
        best: best?.id ?? null,
        results: results.map((r) => ({
          ...r,
          url: watchUrl(r.id),
          thumb: `https://i.ytimg.com/vi/${r.id}/mqdefault.jpg`,
          usedBy: used.get(r.id) ?? null,
        })),
      };
    },

    /** The current auto-link job (or unreviewed matches), picking up any saved by another copy of the library. */
    async job() {
      await pickUpReview();
      return jobView();
    },

    /**
     * Stops background work (fill, quiet linking, auto-link search) and saves what's pending. The
     * dev server creates a new library each time it restarts (after a server-code change), and an
     * old one left running would keep working, and writing, alongside the new one.
     */
    async dispose() {
      clearTimeout(fillTimer);
      clearTimeout(inboxStart);
      clearInterval(inboxEvery);
      genres.stop();
      clearTimeout(copiesTimer);
      await copies.stop();
      for (const work of [fill, quiet, job]) if (work?.status === 'running') work.cancel = true;
      sharing.stop();
      sync.stop();
      await Promise.all([saveMemory(), saveReview(), health.stop()]);
    },

    cancelJob() {
      if (job?.status === 'running') job.cancel = true;
      return jobView();
    },

    // ── Music folder ─────────────────────────────────────────────────────
    async browse(opts) {
      const { musicDir } = await config();
      // (Anywhere: a path the page was shown, as on your computer, is opened as the app sees it.)
      if (opts.scope === 'fs' && opts.at) opts = { ...opts, at: fromPage(String(opts.at)) };
      // (Browsing the music folder: the share answers you first, while copying steps aside.)
      if (opts.scope !== 'fs' || (musicDir && isInside(musicDir, path.resolve(expandHome(String(opts.at ?? '').trim()) || '/')))) copies.holdFor();
      return await hostView(await files.browse(musicDir, opts), musicDir);
    },

    async searchFiles(q) {
      copies.holdFor();
      return files.searchFiles((await config()).musicDir, q);
    },
  };
}
