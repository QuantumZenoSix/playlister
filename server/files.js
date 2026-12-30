/**
 * Everything about the music folder: resolving/streaming paths, browsing, reading tags,
 * suggesting files for a track and bulk auto-linking.
 */
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFile } from 'music-metadata';
import { norm } from './spotify.js';
import { HttpError, expandHome, isInside, slashes, tildify, writeAtomic } from './util.js';

export const MEDIA_TYPES = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.weba': 'audio/webm',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
};
export const mediaType = (file) => MEDIA_TYPES[path.extname(file).toLowerCase()];

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const words = (s) => norm(s).split(' ').filter(Boolean);
const hasPhrase = (hay, phrase) => Boolean(phrase) && ` ${hay} `.includes(` ${phrase} `);
const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// ── Paths ────────────────────────────────────────────────────────────────

export function resolveLocal(musicDir, value) {
  let p = String(value ?? '').trim();
  if (!p) return null;
  if (p.startsWith('file://')) {
    try {
      p = fileURLToPath(p);
    } catch {
      return null;
    }
  }
  p = expandHome(p);
  return path.isAbsolute(p) ? path.normalize(p) : path.resolve(musicDir, p);
}

/** Paths inside the music folder are stored relative to it, so the folder can move. */
export function toStoredLocal(musicDir, value) {
  const file = resolveLocal(musicDir, value);
  if (!file) return '';
  return isInside(musicDir, file) && file !== musicDir ? slashes(path.relative(musicDir, file)) : tildify(file);
}

// Network shares make every stat() slow, so answer from the folder index when we can and
// remember recent answers otherwise.
const statCache = new Map();

export async function localStatus(musicDir, value) {
  // (Stored as the folder index has it, a path inside the music folder: found, with no path work.
  // The index only holds media files there, so this is the answer the longer way below gives.)
  if (index?.dir === musicDir && typeof value === 'string' && index.rels.has(value)) return 'ok';
  const file = resolveLocal(musicDir, value);
  if (!file) return 'missing';
  if (!mediaType(file)) return 'unsupported';
  if (index?.dir === musicDir && isInside(musicDir, file) && index.rels.has(slashes(path.relative(musicDir, file)))) {
    return 'ok';
  }
  const hit = statCache.get(file);
  if (hit && Date.now() - hit.at < (hit.status === 'ok' ? 300_000 : 20_000)) return hit.status;
  let status = 'missing';
  try {
    if ((await fsp.stat(file)).isFile()) status = 'ok';
  } catch {}
  statCache.set(file, { status, at: Date.now() });
  return status;
}

/**
 * A linked file that's gone (looked for after it didn't play): until the next scan, the index no
 * longer says it's there, nor offers it as a match.
 */
export function forgetFile(musicDir, value) {
  const file = resolveLocal(musicDir, value);
  if (!file) return;
  statCache.delete(file);
  if (index?.dir === musicDir && isInside(musicDir, file)) index.rels.delete(slashes(path.relative(musicDir, file)));
}

export const forgetStatus = (musicDir, value) => {
  const file = resolveLocal(musicDir, value);
  if (file) statCache.delete(file);
};

/** A local file's length in seconds from its tags/headers (0 if unknown). */
export async function readDuration(musicDir, value) {
  const file = resolveLocal(musicDir, value);
  if (!file || !mediaType(file)) return 0;
  try {
    const m = await parseFile(file, { skipCovers: true, duration: false });
    return Math.round(m.format.duration || 0);
  } catch {
    return 0;
  }
}

/** "Song - Remastered 2011" / "Song (feat. X)" → "Song" */
export function coreTitle(title) {
  const t = String(title ?? '')
    .replace(/\s+[-–—]\s+.*$/, '')
    .replace(/\s*[([][^)\]]*[)\]]/g, '')
    .trim();
  return t || String(title ?? '');
}

// ── Index of the music folder ────────────────────────────────────────────

const MAX_FILES = 100_000;
/**
 * How old a scan can be before it's made again, in the background (the old one serves meanwhile):
 * 10 minutes, or 12 hours for a music folder on a network share, where a scan takes most of a
 * minute and slows everything else down (setScanAge). There, a search or suggestion that finds
 * nothing rescans sooner (a minute after the last scan: see scanIfMissing).
 */
let MAX_AGE = 10 * 60_000;
export const setScanAge = (ms) => (MAX_AGE = ms);
/** Found nothing: the folder may have changed since it was scanned (more than a minute ago). Rescan, in the background. */
function scanIfMissing(idx, found) {
  if (!found && Date.now() - idx.at > 60_000) build(idx.dir).catch(() => {});
}
let index = null;
let building = null;
let cacheFile = null; // the last scan is saved here so restarts don't wait for a rescan

export const useIndexCache = (file) => {
  cacheFile = file;
};

/**
 * Lists every media file below `root`, a few folders at a time. Node does file system work on a
 * pool of 4 threads: over a network share, more parallel reads barely speed the scan up (31 s vs
 * 39 s for 21k files) but leave every other file operation (the library CSVs, file streaming)
 * queued behind them (~350 ms each instead of 0.2 ms), so the scan uses 3 and leaves one free.
 */
const WALK_PARALLEL = 3;
function walk(root) {
  const out = [];
  const queue = [root];
  const seen = new Set(); // real folders a symlink led to (each walked once: a link to a parent ends)
  let active = 0;
  return new Promise((resolve) => {
    const pump = () => {
      while (active < WALK_PARALLEL && queue.length && out.length < MAX_FILES) {
        const dir = queue.shift();
        active++;
        fsp
          .readdir(dir, { withFileTypes: true })
          .then(
            async (entries) => {
              for (const e of entries) {
                if (e.name.startsWith('.')) continue;
                const full = path.join(dir, e.name);
                let folder = e.isDirectory();
                if (e.isSymbolicLink()) {
                  // (A symlinked folder or file: followed, as the folder picker does.)
                  const st = await fsp.stat(full).catch(() => null);
                  if (!st) continue;
                  folder = st.isDirectory();
                  if (folder) {
                    const real = await fsp.realpath(full).catch(() => null);
                    if (!real || seen.has(real)) continue;
                    seen.add(real);
                  }
                }
                if (folder) queue.push(full);
                else if (mediaType(e.name)) out.push(slashes(path.relative(root, full)));
              }
            },
            () => {},
          )
          .finally(() => {
            active--;
            pump();
          });
      }
      if (!active) resolve(out.slice(0, MAX_FILES).sort());
    };
    pump();
  });
}

function makeIndex(dir, rels, at) {
  const files = rels.map((rel) => {
    const slash = rel.lastIndexOf('/');
    const name = norm(rel.slice(slash + 1).replace(/\.[^.]+$/, ''));
    return { rel, name, dir: norm(rel.slice(0, Math.max(0, slash))), words: new Set(name.split(' ').filter(Boolean)) };
  });
  const byWord = new Map();
  files.forEach((f, i) => {
    for (const w of f.words) {
      let list = byWord.get(w);
      if (!list) byWord.set(w, (list = []));
      list.push(i);
    }
  });
  const byBase = new Map();
  for (const rel of rels) {
    const base = rel.slice(rel.lastIndexOf('/') + 1).toLowerCase();
    let list = byBase.get(base);
    if (!list) byBase.set(base, (list = []));
    list.push(rel);
  }
  return { dir, at, files, byWord, byBase, rels: new Set(rels) };
}

/**
 * The saved scans, one per music folder (the last few): switching between two (say your music at
 * /mnt/data/Music when running on the computer, and at /music in Docker) doesn't rescan each time.
 * → { [dir]: { at, files } } (an older file held just one: { dir, at, files })
 */
const KEEP_SCANS = 3;
async function savedScans() {
  if (!cacheFile) return {};
  try {
    const saved = JSON.parse(await fsp.readFile(cacheFile, 'utf8'));
    if (saved?.scans && typeof saved.scans === 'object') return saved.scans;
    if (typeof saved?.dir === 'string' && Array.isArray(saved.files)) return { [saved.dir]: { at: saved.at, files: saved.files } };
  } catch {}
  return {};
}

async function loadCached(dir) {
  const scan = (await savedScans())[dir];
  return scan && Array.isArray(scan.files) ? makeIndex(dir, scan.files, scan.at) : null;
}

async function saveScan(dir, at, files) {
  const scans = { ...(await savedScans()), [dir]: { at, files } };
  const kept = Object.entries(scans).sort((a, b) => (b[1].at ?? 0) - (a[1].at ?? 0)).slice(0, KEEP_SCANS);
  await writeAtomic(cacheFile, JSON.stringify({ scans: Object.fromEntries(kept) }));
}

function build(dir) {
  if (building?.dir === dir) return building.promise;
  const promise = (async () => {
    const rels = await walk(dir);
    index = makeIndex(dir, rels, Date.now());
    if (cacheFile) saveScan(dir, index.at, rels).catch(() => {});
    return index;
  })().finally(() => {
    if (building?.promise === promise) building = null;
  });
  building = { dir, promise };
  return promise;
}

/**
 * All media files under the music folder, with normalized words for matching. An index older
 * than 10 minutes (or loaded from the last run) is used while a fresh one is built in the background.
 */
export async function fileIndex(dir) {
  if (index?.dir !== dir) {
    const cached = building?.dir === dir ? null : await loadCached(dir);
    if (!cached) return build(dir);
    index = cached;
  }
  if (Date.now() - index.at > MAX_AGE) build(dir).catch(() => {});
  return index;
}

export const invalidateIndex = () => {
  index = null;
  statCache.clear();
};

/** Load the saved index (if any) and rescan in the background if it's old, e.g. at startup. */
export const warmIndex = (dir) => {
  loadCached(dir)
    .then((cached) => {
      if (cached && index?.dir !== dir) index = cached;
      // A restart (e.g. the dev server reloading) doesn't need a rescan of a recent scan.
      if (!cached || Date.now() - cached.at > MAX_AGE) return build(dir);
    })
    .catch(() => {});
};

/** Whether the music folder is being scanned right now (file reads then compete for threads). */
export const scanning = () => Boolean(building);

/** Makes sure the saved index is loaded (no scan), so file checks can be answered from it. */
export async function loadIndex(dir) {
  if (index?.dir === dir) return;
  const cached = building?.dir === dir ? null : await loadCached(dir);
  if (cached && index?.dir !== dir) index = cached;
}

/** How many media files the last scan of the music folder found (no scan is started). → { files, at } | null */
export async function indexInfo(dir) {
  await loadIndex(dir).catch(() => {});
  return index?.dir === dir ? { files: index.files.length, at: index.at } : null;
}

/** Files whose name contains every one of the given words. */
function candidates(idx, titleWords) {
  let smallest = null;
  for (const w of titleWords) {
    const list = idx.byWord.get(w);
    if (!list) return [];
    if (!smallest || list.length < smallest.length) smallest = list;
  }
  // (Not a file found gone since the scan: see forgetFile.)
  return (smallest ?? []).map((i) => idx.files[i]).filter((f) => titleWords.every((w) => f.words.has(w)) && idx.rels.has(f.rel));
}

/** Words that mean "a different recording" when the track's own title doesn't have them. */
const VARIANTS = ['remix', 'rmx', 'live', 'cover', 'instrumental', 'demo', 'acoustic', 'karaoke', 'reprise', 'acapella', 'unplugged', 'nightcore', 'sped', 'slowed'];

/** Do `nameWords` end with the word sequence `tail`? */
const endsWithSeq = (nameWords, tail) =>
  tail.length > 0 && tail.length <= nameWords.length && tail.every((w, i) => nameWords[nameWords.length - tail.length + i] === w);

function score(f, track) {
  const artist = norm(track.artist);
  const mainArtist = norm(String(track.artist ?? '').split(/\s*(?:,|;|&|\bfeat\.?\s|\bft\.?\s)\s*/i)[0]);
  const album = norm(track.album);
  const full = new Set(words(track.title));
  const artistWords = new Set(artist.split(' '));
  // Multi-word names also count in any order ("Utada Hikaru" for "Hikaru Utada").
  const around = new Set(`${f.dir} ${f.name}`.split(' '));
  const anyOrder = (a) => a.includes(' ') && a.split(' ').every((w) => around.has(w));
  const artistHit = [artist, mainArtist].some((a) => hasPhrase(f.dir, a) || hasPhrase(f.name, a) || anyOrder(a));
  const albumHit = hasPhrase(f.dir, album);
  let extra = 0;
  for (const w of f.words) if (!full.has(w) && !/^\d+$/.test(w) && !artistWords.has(w)) extra++;
  let missing = 0;
  for (const w of full) if (!f.words.has(w)) missing++;
  // A live/remix/… file for a studio track, or the other way round ("Chiquitita - Live" vs "Chiquitita.mp3").
  const variant = VARIANTS.some((v) => f.words.has(v) !== full.has(v));
  // "03 - Hour of the Wound.flac" (the title is how the name ends) beats "Hour of the Wound (Live).flac";
  // failing that, a name ending in the title's last word is the next best sign.
  const nameWords = f.name.split(' ').filter(Boolean);
  const fullSeq = words(track.title);
  const coreSeq = words(coreTitle(track.title));
  const endsWith = endsWithSeq(nameWords, fullSeq) || endsWithSeq(nameWords, coreSeq);
  const lastWord = !endsWith && nameWords.length > 0 && (nameWords.at(-1) === fullSeq.at(-1) || nameWords.at(-1) === coreSeq.at(-1));
  return {
    f,
    artistHit,
    albumHit,
    variant,
    endsWith,
    lastWord,
    exact: extra === 0 && missing === 0,
    off: extra + missing,
    score: (artistHit ? 4 : 0) + (albumHit ? 3 : 0) + (endsWith ? 1.5 : lastWord ? 0.75 : 0) - 0.3 * (extra + missing),
  };
}

const reasons = (s) =>
  [s.artistHit && 'artist', s.albumHit && 'album', s.endsWith ? 'ends with title' : s.lastWord && 'last word', s.variant && 'different version'].filter(Boolean);

const ranked = (idx, track) =>
  candidates(idx, words(coreTitle(track.title)))
    .map((f) => score(f, track))
    .sort((a, b) => b.score - a.score);

export async function suggestFiles(dir, track) {
  const idx = await fileIndex(dir);
  const out = ranked(idx, track)
    .slice(0, 8)
    .map((s) => s.f.rel);
  scanIfMissing(idx, out.length);
  return out;
}

/**
 * Proposes a file for each track — but only when there's one clear winner whose folder (or file
 * name) also matches the artist or album. Everything else is left for a human.
 */
/**
 * `prefer(rel)`: files to prefer (already copied to this computer, kept through a Start over: they
 * were linked before). Among a track's likely files, one of those wins, and they come first.
 */
export async function autoLink(dir, tracks, { prefer = () => false } = {}) {
  const idx = await fileIndex(dir);
  const links = [];
  const unsure = [];
  let none = 0;
  const view = (s) => (prefer(s.f.rel) ? { local: s.f.rel, by: [...reasons(s), 'already on this computer'], copied: true } : { local: s.f.rel, by: reasons(s) });
  for (const t of tracks) {
    const all = ranked(idx, t);
    if (!all.length) {
      none++;
      continue;
    }
    const good = all.filter((s) => (s.artistHit || s.albumHit) && !s.variant);
    // One likely file is already on this computer (it was linked before): that's the one.
    const kept = good.filter((s) => prefer(s.f.rel));
    if (kept.length === 1 && kept[0].score >= good[0].score - 2) {
      links.push({ id: t.id, ...view(kept[0]) });
      continue;
    }
    const [best, second] = good;
    const clear =
      best &&
      (!second
        ? best.off <= 3 || best.endsWith
        : (best.exact && !second.exact && best.score >= second.score) ||
          (best.endsWith && !second.endsWith && best.score > second.score) ||
          best.score - second.score >= 2.5);
    if (clear) {
      links.push({ id: t.id, ...view(best) });
      continue;
    }
    // Not clear: offer the likeliest files, best first. "close" = a file in a matching artist/album
    // folder; "weak" = only the title matches (or only a remix/live version does).
    const rest = all.filter((s) => !good.includes(s));
    const likely = [...good, ...rest];
    const first = [...likely.filter((s) => prefer(s.f.rel)), ...likely.filter((s) => !prefer(s.f.rel))]; // (copied ones first)
    unsure.push({ id: t.id, kind: good.length ? 'close' : 'weak', candidates: first.slice(0, 5).map(view) });
  }
  return { links, unsure, none, files: idx.files.length };
}

/**
 * Files dropped in from the desktop: browsers only tell us their name and size, so find the one
 * file in the music folder with that name (and size). Rescans once if the index might be stale.
 */
export async function matchDropped(dir, items) {
  const find = async (idx, { name, size }) => {
    const cands = idx.byBase.get(String(name ?? '').toLowerCase()) ?? [];
    if (!cands.length) return null;
    if (!Number(size)) return cands.length === 1 ? cands[0] : null;
    const same = [];
    for (const rel of cands.slice(0, 25)) {
      const st = await fsp.stat(path.join(dir, rel)).catch(() => null);
      if (st?.size === Number(size)) same.push(rel);
    }
    return same.length === 1 ? same[0] : null;
  };
  let idx = await fileIndex(dir);
  let out = await Promise.all(items.map(async (it) => ({ name: String(it?.name ?? ''), local: await find(idx, it ?? {}) })));
  if (out.some((o) => !o.local) && Date.now() - idx.at > 30_000) {
    idx = await build(dir);
    out = await Promise.all(out.map(async (o, i) => (o.local ? o : { ...o, local: await find(idx, items[i] ?? {}) })));
  }
  return out;
}

export async function searchFiles(dir, query) {
  const terms = words(query);
  if (!terms.length) return [];
  const out = [];
  const idx = await fileIndex(dir);
  for (const f of idx.files) {
    const hay = ` ${f.dir} ${f.name} `;
    if (terms.every((t) => hay.includes(t)) && out.push(f.rel) >= 50) break;
  }
  scanIfMissing(idx, out.length);
  return out;
}

// ── Folder guessing ──────────────────────────────────────────────────────

async function subdirs(dir) {
  const ds = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  return ds.filter((d) => !d.name.startsWith('.') && (d.isDirectory() || d.isSymbolicLink())).map((d) => d.name);
}

/** The folder name that best matches an artist/album name, or null. */
function bestDir(names, target) {
  const want = norm(target);
  if (!want) return null;
  const bare = (s) => s.replace(/^the /, '');
  let best = null;
  let bestScore = 0;
  for (const name of names) {
    const n = norm(name);
    const s = bare(n) === bare(want) ? 3 : want.length >= 3 && hasPhrase(n, want) ? 2 : n.length >= 4 && hasPhrase(want, n) ? 1 : 0;
    if (s > bestScore) [best, bestScore] = [name, s];
  }
  return best;
}

/** Where a track's file probably lives: "Artist/Album", "Artist" or "". */
export async function guessFolder(dir, track) {
  const top = await subdirs(dir);
  const main = String(track.artist ?? '').split(/\s*(?:,|;|&|\bfeat\.?\s|\bft\.?\s)\s*/i)[0];
  const artistDir = bestDir(top, track.artist) ?? bestDir(top, main);
  if (!artistDir) return bestDir(top, track.album) ?? '';
  const albumDir = bestDir(await subdirs(path.join(dir, artistDir)), track.album);
  return albumDir ? `${artistDir}/${albumDir}` : artistDir;
}

// ── Details for a new track from a file ──────────────────────────────────

/** Artist/Album/01 - Title.flac, Artist/Title.mp3, "Artist - Title.mp3" → best guesses. */
/** Title, artist and album from a file's path in the music folder (Artist/Album/03 - Title.flac). */
export function guessFromPath(rel) {
  const parts = rel.split('/');
  const file = parts.pop() ?? '';
  let title = file
    .replace(/\.[^.]+$/, '')
    .replace(/^(?:\d{1,2}[-.])?\d{1,3}\s*[-._)]\s*|^\d{1,2}-\d{2}\s+|^0\d\s+/, '')
    .replace(/_/g, ' ')
    .replace(/^[-–\s]+/, '')
    .trim();
  let artist = parts[0] ?? '';
  const album = parts.length >= 2 ? parts[parts.length - 1].replace(/^\(?\d{4}\)?\s*[-–.]?\s*|\s*[([]\d{4}[)\]]$/g, '') : '';
  const m = /^(.+?)\s+[-–]\s+(.+)$/.exec(title);
  if (m && (!artist || norm(m[1]) === norm(artist))) {
    artist ||= m[1];
    title = m[2];
  }
  return { title: tidy(title) || file, artist: tidy(artist), album: tidy(album) };
}

export async function readDetails(musicDir, value) {
  const file = resolveLocal(musicDir, value);
  if (!file) throw new HttpError(400, 'No file given');
  if (!mediaType(file)) throw new HttpError(415, 'That isn’t a supported audio file');
  const stat = await fsp.stat(file).catch(() => null);
  if (!stat?.isFile()) throw new HttpError(404, 'File not found');

  const rel = isInside(musicDir, file) ? slashes(path.relative(musicDir, file)) : path.basename(file);
  const guess = guessFromPath(rel);
  let tags = {};
  try {
    const m = await parseFile(file, { skipCovers: true, duration: false });
    tags = {
      title: tidy(m.common.title),
      artist: tidy(m.common.artist ?? m.common.albumartist),
      album: tidy(m.common.album),
      duration: m.format.duration,
    };
  } catch {} // unreadable tags: fall back to the path
  return {
    title: tags.title || guess.title,
    artist: tags.artist || guess.artist,
    album: tags.album || guess.album,
    duration: tags.duration ? String(Math.round(tags.duration)) : '',
    local: toStoredLocal(musicDir, file),
    from: tags.title || tags.artist ? 'tags' : 'path',
  };
}

// ── Browsing (the folder/file picker) ────────────────────────────────────

async function places() {
  const out = [{ name: 'Home', path: os.homedir(), icon: 'home' }];
  let user = '';
  try {
    user = os.userInfo().username;
  } catch {}
  const roots = [user && `/run/media/${user}`, user && `/media/${user}`, '/media', '/mnt', '/Volumes'].filter(Boolean);
  for (const base of roots) {
    for (const name of await subdirs(base)) {
      if (base === '/media' && name === user) continue;
      out.push({ name, path: path.join(base, name), icon: 'drive' });
    }
  }
  return out.slice(0, 12);
}

const SHOW = {
  audio: (name) => Boolean(mediaType(name)),
  csv: (name) => /\.csv$/i.test(name),
  json: (name) => /\.json$/i.test(name),
  export: (name) => /\.(json|zip)$/i.test(name), // a data download from a service: its zip, or the JSON in it
};
const MAX_ENTRIES = 5000;

/**
 * Lists a folder. scope "music": paths are relative to the music folder and can't leave it.
 * scope "fs": absolute paths anywhere (used to pick the music folder / export file).
 */
export async function browse(musicDir, { scope, at, show }) {
  const inMusic = scope !== 'fs';
  const top = musicDir;
  let dir;
  if (inMusic) {
    dir = path.resolve(top, String(at ?? '').replace(/^[\\/]+/, ''));
    if (!isInside(top, dir)) throw new HttpError(400, 'That’s outside your local music folder');
  } else {
    const p = expandHome(String(at ?? '').trim()) || os.homedir();
    if (!path.isAbsolute(p)) throw new HttpError(400, 'Expected an absolute path');
    dir = path.resolve(p);
  }

  let dirents;
  try {
    dirents = await fsp.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') {
      throw new HttpError(404, inMusic && dir === top ? `Your music folder (${tildify(top)}) doesn’t exist` : 'Folder not found');
    }
    if (err.code === 'ENOTDIR') throw new HttpError(400, 'Not a folder');
    if (err.code === 'EACCES' || err.code === 'EPERM') throw new HttpError(403, 'Permission denied');
    throw err;
  }

  const wants = SHOW[show] ?? (() => false);
  const entries = [];
  for (const d of dirents) {
    if (d.name.startsWith('.')) continue;
    let isDir = d.isDirectory();
    let isFile = d.isFile();
    if (d.isSymbolicLink()) {
      const st = await fsp.stat(path.join(dir, d.name)).catch(() => null);
      isDir = Boolean(st?.isDirectory());
      isFile = Boolean(st?.isFile());
    }
    if (isDir || (isFile && wants(d.name))) entries.push({ name: d.name, dir: isDir });
  }
  entries.sort((a, b) => Number(b.dir) - Number(a.dir) || collator.compare(a.name, b.name));

  const out = (p) => (inMusic ? slashes(path.relative(top, p)) : p);
  const crumbs = [];
  let base;
  if (inMusic) {
    crumbs.push({ name: path.basename(top) || top, path: '' });
    base = top;
  } else if (isInside(os.homedir(), dir)) {
    crumbs.push({ name: '~', path: os.homedir() });
    base = os.homedir();
  } else {
    base = path.parse(dir).root;
    crumbs.push({ name: base, path: base });
  }
  let acc = base;
  for (const part of path.relative(base, dir).split(path.sep).filter(Boolean)) {
    acc = path.join(acc, part);
    crumbs.push({ name: part, path: out(acc) });
  }

  const stop = inMusic ? top : path.parse(dir).root;
  return {
    scope: inMusic ? 'music' : 'fs',
    path: out(dir),
    display: inMusic ? slashes(path.relative(top, dir)) : tildify(dir),
    parent: dir === stop ? null : out(path.dirname(dir)),
    crumbs,
    entries: entries.slice(0, MAX_ENTRIES).map((e) => ({ ...e, path: out(path.join(dir, e.name)) })),
    truncated: entries.length > MAX_ENTRIES,
    places: inMusic ? null : await places(),
  };
}
