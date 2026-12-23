/**
 * Reads the playlists from a Spotify account data export ("Spotify Account Data/Playlist1.json").
 *
 *   { "playlists": [ { "name", "description", "items": [
 *       { "track": { "trackName", "artistName", "albumName", "trackUri" }, "addedDate" },
 *       { "localTrack": { "uri": "spotify:local:Artist:Album:Title:Seconds" }, "addedDate" } ] } ] }
 *
 * Big libraries are split into Playlist1.json, Playlist2.json, …; pick any one of them and the
 * siblings in the same folder are read too. Podcast episodes and audiobooks are skipped.
 */
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';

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
function decodeEntities(s) {
  return String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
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

/** The export files to read: the chosen one plus its PlaylistN.json siblings. */
async function exportFiles(file) {
  if (!/^Playlist\d+\.json$/i.test(path.basename(file))) return [file];
  const dir = path.dirname(file);
  const names = (await fsp.readdir(dir)).filter((n) => /^Playlist\d+\.json$/i.test(n));
  names.sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  return names.map((n) => path.join(dir, n));
}

export async function readSpotifyExport(file) {
  const files = await exportFiles(file);
  const lists = [];
  for (const f of files) {
    let data;
    try {
      data = JSON.parse(await fsp.readFile(f, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') throw new ExportError(`File not found: ${path.basename(f)}`);
      throw new ExportError(`${path.basename(f)} isn’t valid JSON.`);
    }
    if (!Array.isArray(data?.playlists)) {
      throw new ExportError(
        `${path.basename(f)} doesn’t look like a Spotify playlist export. Pick Playlist1.json from your “Spotify Account Data” folder.`,
      );
    }
    lists.push(...data.playlists);
  }
  return { files: files.map((f) => path.basename(f)), ...parsePlaylists(lists) };
}

export function parsePlaylists(lists) {
  const tracks = new Map();
  const playlists = [];
  let skipped = 0;

  for (const p of lists) {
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

  return { tracks: [...tracks.values()], playlists, skipped };
}
