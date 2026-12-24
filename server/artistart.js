/**
 * Artist pictures, for Stats and the now-playing panel. An artist is the first name in a track's
 * artist ("A, B" and "A feat. B" are A's), and their picture the first of:
 *
 * 1. artist.jpg (.png, .webp) in their folder of your music folder: the folder holding the album
 *    folders of their tracks (Artist/Album/track), or an album folder;
 * 2. Spotify: the artist's page, from one of their tracks with a Spotify link (the same lookup as
 *    the clickable artist names), then the picture Spotify's oEmbed gives for that page. No API key;
 * 3. Deezer's public search: one of their tracks by title and artist, so that a common name doesn't
 *    bring someone else's face; else an artist search with exactly one exact match.
 *
 * Each picture is downloaded once into data/.cache/artist-art/ (with index.json) and served from
 * there (GET /api/artist-art/:key), so the page never asks Spotify or Deezer itself. "None found"
 * is remembered for 30 days; a lookup that couldn't finish (offline, a service asking us to wait)
 * is tried again on a later visit.
 */
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { resolveLocal } from './files.js';
import { spotifyArtistPicture, spotifyTrackId } from './links.js';
import { norm } from './spotify.js';
import { isInside, writeAtomic } from './util.js';

const NONE_FOR = 30 * 86_400_000;
const RETRY_IN = 15 * 60_000;
const MAX_BYTES = 3_000_000;
const EXT = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const ARTIST_FILE = /^artist\.(jpe?g|png|webp)$/i;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

/** The first artist of a track's artist field: "A, B" and "A feat. B" → "A" ("A & B" stays: duos). */
export const mainArtist = (s) => String(s ?? '').split(/\s*[,;]\s*|\s+(?:feat\.?|ft\.?|featuring)\s+/i)[0].trim();

/** A lookup that couldn't finish now (not "there's no picture"). */
class TryLater extends Error {}

/**
 * dir: where pictures go. tracks(): the library's track rows. musicDir(): the music folder.
 * trackPage(spotifyId): a track's { artistUrls } (library.js keeps those).
 */
export function createArtistArt({ dir, tracks, musicDir, trackPage }) {
  const indexFile = path.join(dir, 'index.json');
  let index = null; // key → { name, file?, from?, at }
  let saveTimer = null;
  const inFlight = new Map();
  const failed = new Map(); // key → when to try again
  let running = 0;
  const waiting = [];

  const keyOf = (name) => crypto.createHash('sha1').update(norm(name)).digest('hex').slice(0, 16);
  const load = async () => (index ??= await fsp.readFile(indexFile, 'utf8').then(JSON.parse, () => ({})));
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => writeAtomic(indexFile, JSON.stringify(index)).catch(() => {}), 1000);
  };
  const urlOf = (key, e) => (e?.file ? `/api/artist-art/${key}?v=${e.at}` : null);

  /** Three lookups at a time (each is a few requests to a service). */
  async function slot(fn) {
    if (running >= 3) await new Promise((r) => waiting.push(r));
    running++;
    try {
      return await fn();
    } finally {
      running--;
      waiting.shift()?.();
    }
  }

  // The library's tracks by their first artist (worked out again when the tracks change).
  let byArtistOf = { rows: null, map: null };
  function byArtist(rows) {
    if (byArtistOf.rows !== rows) {
      const map = new Map();
      for (const r of rows) {
        const k = norm(mainArtist(r.artist));
        if (!k) continue;
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(r);
      }
      byArtistOf = { rows, map };
    }
    return byArtistOf.map;
  }

  /**
   * Pictures for these artists: [{ name, title? }] (title: one of their tracks, to tell artists
   * of the same name apart). → { [name]: url | null }; names left out couldn't be looked up now.
   */
  async function pictures(list) {
    await load();
    const out = {};
    const wanted = new Map();
    for (const item of Array.isArray(list) ? list.slice(0, 60) : []) {
      const name = mainArtist(item?.name).slice(0, 200);
      if (!name || !norm(name) || wanted.has(name)) continue;
      wanted.set(name, String(item?.title ?? '').slice(0, 200));
    }
    const rows = await tracks();
    const found = await Promise.all(
      [...wanted].map(async ([name, title]) => {
        const key = keyOf(name);
        const e = index[key];
        if (e && (e.file || Date.now() - e.at < NONE_FOR)) return urlOf(key, e);
        if (failed.get(key) > Date.now()) return undefined;
        try {
          if (!inFlight.has(key)) {
            inFlight.set(key, slot(() => lookUp(key, name, title, rows)).finally(() => inFlight.delete(key)));
          }
          return urlOf(key, await inFlight.get(key));
        } catch {
          failed.set(key, Date.now() + RETRY_IN);
          return undefined;
        }
      }),
    );
    [...wanted.keys()].forEach((name, i) => found[i] !== undefined && (out[name] = found[i])); // (in the order asked)
    return out;
  }

  async function lookUp(key, name, title, rows) {
    const mine = byArtist(rows).get(norm(name)) ?? [];
    const found = (await fromFolder(mine)) ?? (await fromSpotify(mine)) ?? (await fromDeezer(name, [title, ...mine.map((r) => r.title)]));
    const entry = { name, at: Date.now() };
    if (found) {
      await fsp.mkdir(dir, { recursive: true });
      entry.file = `${key}.${found.ext}`;
      entry.from = found.from;
      await writeAtomic(path.join(dir, entry.file), found.data);
    }
    index[key] = entry;
    save();
    return entry;
  }

  /** artist.jpg next to (or in) their album folders. */
  async function fromFolder(mine) {
    const root = await musicDir();
    const folders = new Set();
    for (const r of mine) {
      const file = r.local && resolveLocal(root, r.local);
      if (!file) continue;
      const album = path.dirname(file);
      const up = path.dirname(album);
      if (up !== root && isInside(root, up)) folders.add(up);
      folders.add(album);
      if (folders.size >= 4) break;
    }
    for (const folder of folders) {
      const pick = (await fsp.readdir(folder).catch(() => [])).find((n) => ARTIST_FILE.test(n));
      if (!pick) continue;
      const data = await fsp.readFile(path.join(folder, pick)).catch(() => null);
      if (data?.length && data.length <= MAX_BYTES) return { data, ext: pick.split('.').pop().toLowerCase().replace('jpeg', 'jpg'), from: 'folder' };
    }
    return null;
  }

  /** From the artist's Spotify page (through one of their tracks). */
  async function fromSpotify(mine) {
    const sid = mine.map((r) => spotifyTrackId(r.spotify)).find(Boolean);
    if (!sid) return null;
    try {
      const page = await trackPage(sid);
      const url = page?.artistUrls?.[0] && (await spotifyArtistPicture(page.artistUrls[0]));
      return url ? await download(url, 'spotify') : null;
    } catch (err) {
      if (err.status === 429 || err.status >= 500 || err.retryAfter) throw new TryLater(err.message);
      return null; // (the track or artist is gone from Spotify)
    }
  }

  /** Deezer: by one of their tracks, else by an unambiguous name. */
  async function fromDeezer(name, titles) {
    const n = norm(name);
    const clean = (s) => String(s ?? '').replace(/"/g, ' ').trim();
    const real = (a) => (a?.picture_medium && !/\/artist\/\//.test(a.picture_medium) ? a.picture_medium : '');
    for (const title of [...new Set(titles.map(clean).filter(Boolean))].slice(0, 3)) {
      const d = await deezer(`/search?q=${encodeURIComponent(`artist:"${clean(name)}" track:"${title}"`)}&limit=10`);
      const hit = (d.data ?? []).find((x) => norm(x.artist?.name) === n);
      if (hit) return real(hit.artist) ? download(real(hit.artist), 'deezer') : null;
    }
    const d = await deezer(`/search/artist?q=${encodeURIComponent(clean(name))}&limit=10`);
    const same = (d.data ?? []).filter((x) => norm(x.name) === n);
    return same.length === 1 && real(same[0]) ? download(real(same[0]), 'deezer') : null;
  }

  async function deezer(query) {
    let res;
    try {
      res = await fetch(`https://api.deezer.com${query}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new TryLater('Couldn’t reach Deezer');
    }
    if (!res.ok) throw new TryLater(`Deezer returned ${res.status}`);
    const data = await res.json().catch(() => ({}));
    if (data.error) throw new TryLater(`Deezer: ${data.error.message ?? 'error'}`); // (e.g. "Quota limit exceeded")
    return data;
  }

  async function download(url, from) {
    let res;
    try {
      res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new TryLater('Couldn’t download the picture');
    }
    if (!res.ok) throw new TryLater(`The picture’s server returned ${res.status}`);
    const ext = EXT[(res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()];
    const data = Buffer.from(await res.arrayBuffer());
    return ext && data.length && data.length <= MAX_BYTES ? { data, ext, from } : null;
  }

  /** A downloaded picture: { file, type } (or null). */
  async function file(key) {
    if (!/^[0-9a-f]{16}$/.test(String(key))) return null;
    const e = (await load())[key];
    return e?.file ? { file: path.join(dir, e.file), type: TYPES[e.file.split('.').pop()] } : null;
  }

  return { pictures, file };
}
