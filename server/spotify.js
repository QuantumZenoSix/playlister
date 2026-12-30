/**
 * Reads the playlists from a Spotify account data export: the download itself (my_spotify_data.zip,
 * read as it is) or "Spotify Account Data/Playlist1.json" from it.
 *
 *   { "playlists": [ { "name", "description", "items": [
 *       { "track": { "trackName", "artistName", "albumName", "trackUri" }, "addedDate" },
 *       { "localTrack": { "uri": "spotify:local:Artist:Album:Title:Seconds" }, "addedDate" } ] } ] }
 *
 * Big libraries are split into Playlist1.json, Playlist2.json, …: a zip's are all read, and so are
 * the siblings in the same folder as a picked one. Podcast episodes and audiobooks are skipped.
 */
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { unzipLimited } from './util.js';

export class ExportError extends Error {}

/** Loose text key for matching names: case/accents/punctuation-insensitive. */
export const norm = (s) =>
  String(s ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export const metaKey = (t) => [t.title, t.artist, t.album].map(norm).join('|');

const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function decodeEntities(s) {
  return String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

const clean = (s) => decodeEntities(s).replace(/\s+/g, ' ').trim();

function decodePart(s) {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s.replace(/\+/g, ' ');
  }
}

/** "spotify:local:Ad+Ombra:Almost+Eternity:Seabound:217" → { artist, album, title, duration } */
export function parseLocalUri(uri) {
  const parts = String(uri).replace(/^spotify:local:/, '').split(':');
  if (parts.length < 4) return { artist: '', album: '', title: decodePart(parts.join(':')), duration: '' };
  const seconds = parts.pop();
  const title = parts.pop();
  const album = parts.pop();
  return {
    artist: clean(decodePart(parts.join(':'))),
    album: clean(decodePart(album)),
    title: clean(decodePart(title)),
    duration: /^\d+$/.test(seconds) && seconds !== '0' ? seconds : '',
  };
}

const PLAYLIST_FILE = /^Playlist\d+\.json$/i;
const byNumber = (a, b) => Number(/(\d+)\.json$/i.exec(a)?.[1] ?? 0) - Number(/(\d+)\.json$/i.exec(b)?.[1] ?? 0);
const PICK = 'Pick my_spotify_data.zip (the “Account data” download), or Playlist1.json from its “Spotify Account Data” folder.';

/**
 * The export files to read, [{ name, read() → text }]: every PlaylistN.json in a zip, or the
 * chosen file plus its PlaylistN.json siblings.
 */
async function exportFiles(file) {
  if (/\.zip$/i.test(file)) {
    let buf;
    try {
      buf = new Uint8Array(await fsp.readFile(file));
    } catch (err) {
      if (err.code === 'ENOENT') throw new ExportError(`File not found: ${path.basename(file)}`);
      throw err;
    }
    // Only the names first (nothing unpacked), then just the playlist files.
    const names = new Map(); // file name → path in the zip (the first, if a zip has it twice)
    try {
      unzipSync(buf, {
        filter: (f) => {
          const base = f.name.split('/').pop();
          if (PLAYLIST_FILE.test(base) && !names.has(base)) names.set(base, f.name);
          return false;
        },
      });
    } catch (err) {
      throw new ExportError(`${path.basename(file)} isn’t a zip Playlister can open (${err.message}).`);
    }
    if (!names.size) {
      throw new ExportError(
        `${path.basename(file)} has no playlists in it. They’re in the “Account data” download (Spotify Account Data/Playlist1.json); the “Extended streaming history” one doesn’t have them.`,
      );
    }
    return [...names]
      .sort(([a], [b]) => byNumber(a, b))
      .map(([base, inZip]) => ({
        name: `${path.basename(file)} › ${base}`,
        read: () => strFromU8(unzipLimited(buf, (n) => n === inZip)[inZip]),
      }));
  }
  const one = (f) => ({ name: path.basename(f), read: () => fsp.readFile(f, 'utf8') });
  if (!PLAYLIST_FILE.test(path.basename(file))) return [one(file)];
  const dir = path.dirname(file);
  const names = (await fsp.readdir(dir).catch(() => [])).filter((n) => PLAYLIST_FILE.test(n));
  if (!names.includes(path.basename(file))) names.push(path.basename(file)); // (so a missing file says so)
  return names.sort(byNumber).map((n) => one(path.join(dir, n)));
}

export async function readSpotifyExport(file) {
  const files = await exportFiles(file);
  const lists = [];
  for (const f of files) {
    let data;
    try {
      data = JSON.parse(String(await f.read()).replace(/^\uFEFF/, '')); // (an editor may have added a BOM)
    } catch (err) {
      if (err.code === 'ENOENT') throw new ExportError(`File not found: ${f.name}`);
      throw new ExportError(`${f.name} isn’t valid JSON.`);
    }
    if (!Array.isArray(data?.playlists)) {
      const history = Array.isArray(data) && data.some((x) => x && typeof x === 'object' && ('endTime' in x || 'ts' in x));
      throw new ExportError(
        history
          ? `${f.name} is your listening history (for Stats → Add your Spotify history), not your playlists. ${PICK}`
          : `${f.name} doesn’t look like a Spotify playlist export. ${PICK}`,
      );
    }
    lists.push(...data.playlists);
  }
  return { files: files.map((f) => f.name), ...parsePlaylists(lists) };
}

export function parsePlaylists(lists) {
  const tracks = new Map();
  const playlists = [];
  let skipped = 0;
  let newest = ''; // (the last change to any of its playlists: how recent the export is, at least)

  for (const p of lists) {
    const changed = String(p?.lastModifiedDate ?? '').slice(0, 10);
    if (/^\d{4}-\d\d-\d\d$/.test(changed) && changed > newest) newest = changed;
    const playlist = {
      name: clean(p?.name) || 'Untitled playlist',
      description: clean(p?.description),
      items: [],
    };
    for (const item of Array.isArray(p?.items) ? p.items : []) {
      let track;
      if (item?.track) {
        const t = item.track;
        const sid = /^spotify:track:([0-9A-Za-z]{22})$/.exec(t.trackUri ?? '')?.[1];
        track = {
          id: sid ?? hash(`track:${t.trackUri ?? ''}:${t.trackName}:${t.artistName}:${t.albumName}`),
          title: clean(t.trackName),
          artist: clean(t.artistName),
          album: clean(t.albumName),
          duration: '',
          spotify: sid ? `https://open.spotify.com/track/${sid}` : '',
        };
      } else if (item?.localTrack?.uri) {
        // Spotify "local files": no streaming link, but the URI carries the tags and length.
        track = { id: hash(item.localTrack.uri), ...parseLocalUri(item.localTrack.uri), spotify: '' };
      } else {
        skipped++; // podcast episode, audiobook, …
        continue;
      }
      const added = String(item.addedDate ?? '');
      const known = tracks.get(track.id);
      if (!known) tracks.set(track.id, { ...track, added_at: added });
      else if (added && (!known.added_at || added < known.added_at)) known.added_at = added;
      playlist.items.push({ id: track.id, added_at: added });
    }
    playlists.push(playlist);
  }

  return { tracks: [...tracks.values()], playlists, skipped, newest };
}
