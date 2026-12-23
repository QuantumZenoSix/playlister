/**
 * Track details from a pasted link — no API keys needed.
 *
 * - Spotify: the public embed page (track, album or playlist) carries the data as JSON
 * - Bandcamp: track and album pages carry schema.org JSON-LD
 * - YouTube: oEmbed (see youtube.js)
 *
 * Every lookup resolves to { source, kind: 'track' | 'album' | 'playlist', name?, tracks: [...] }
 * where each track is { title, artist, album, duration (seconds), <source link> }.
 */
import { HttpError } from './util.js';
import { videoId, youtubeDetails } from './youtube.js';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.8',
};
const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

async function getHtml(url, site) {
  let res;
  try {
    res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15_000), redirect: 'follow' });
  } catch {
    throw new HttpError(502, `Couldn’t reach ${site}`);
  }
  if (res.status === 404) throw new HttpError(404, `${site} says that page doesn’t exist`);
  if (!res.ok) throw new HttpError(502, `${site} returned ${res.status}`);
  return res.text();
}

// ── Spotify ──────────────────────────────────────────────────────────────

const SPOTIFY =
  /^(?:spotify:(track|album|playlist):|https?:\/\/open\.spotify\.com\/(?:intl-[\w-]+\/)?(?:embed\/)?(track|album|playlist)\/)([0-9A-Za-z]{22})/;

/** { type, id } for a Spotify track/album/playlist link or URI, else null. */
export function spotifyRef(value) {
  const m = SPOTIFY.exec(String(value ?? '').trim());
  return m ? { type: m[1] ?? m[2], id: m[3] } : null;
}

/** The track id in a Spotify track link/URI (or a bare id), else null. */
export function spotifyTrackId(value) {
  const v = String(value ?? '').trim();
  if (/^[0-9A-Za-z]{22}$/.test(v)) return v;
  const ref = spotifyRef(v);
  return ref?.type === 'track' ? ref.id : null;
}

export const spotifyUrl = (id) => `https://open.spotify.com/track/${id}`;
const fromMs = (ms) => (Number(ms) > 0 ? String(Math.round(Number(ms) / 1000)) : '');

export async function spotifyDetails(value) {
  const ref = spotifyRef(value);
  if (!ref) throw new HttpError(400, 'That doesn’t look like a Spotify track, album or playlist link');
  const html = await getHtml(`https://open.spotify.com/embed/${ref.type}/${ref.id}`, 'Spotify');
  let entity;
  try {
    const m = /<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/s.exec(html);
    entity = JSON.parse(m[1]).props.pageProps.state.data.entity;
  } catch {}
  if (!entity) throw new HttpError(502, 'Couldn’t read that Spotify page');

  if (ref.type === 'track') {
    return {
      source: 'spotify',
      kind: 'track',
      tracks: [
        {
          title: tidy(entity.name ?? entity.title),
          artist: tidy((entity.artists ?? []).map((a) => a.name).join(', ')),
          album: '',
          duration: fromMs(entity.duration),
          spotify: spotifyUrl(ref.id),
        },
      ],
    };
  }
  const tracks = (entity.trackList ?? [])
    .filter((t) => /^spotify:track:[0-9A-Za-z]{22}$/.test(t.uri ?? ''))
    .map((t) => ({
      title: tidy(t.title),
      artist: tidy(t.subtitle),
      album: ref.type === 'album' ? tidy(entity.name) : '',
      duration: fromMs(t.duration),
      spotify: spotifyUrl(t.uri.split(':')[2]),
    }));
  if (!tracks.length) throw new HttpError(404, 'No tracks found on that Spotify page');
  return { source: 'spotify', kind: ref.type, name: tidy(entity.name), tracks };
}

// ── Bandcamp ─────────────────────────────────────────────────────────────

/** Bandcamp page URL without query/hash, or null. Artists' custom domains are allowed. */
export function bandcampUrl(value) {
  let url;
  try {
    url = new URL(String(value ?? '').trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  if (!/(^|\.)bandcamp\.com$/i.test(url.hostname) && !/^\/(track|album)\//.test(url.pathname)) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** "P00H04M33S" / "PT4M33S" → "273" */
function fromIso(d) {
  const m = /^P(?:\d+D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/.exec(String(d ?? ''));
  if (!m) return '';
  const s = Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Math.round(Number(m[3] ?? 0));
  return s > 0 ? String(s) : '';
}

export async function bandcampDetails(value) {
  const link = bandcampUrl(value);
  if (!link) throw new HttpError(400, 'That doesn’t look like a Bandcamp track or album link');
  const html = await getHtml(link, 'Bandcamp');
  let data;
  try {
    data = JSON.parse(/<script type="application\/ld\+json"[^>]*>\s*(\{.+?\})\s*<\/script>/s.exec(html)[1]);
  } catch {}
  if (data?.['@type'] === 'MusicRecording') {
    return {
      source: 'bandcamp',
      kind: 'track',
      tracks: [
        {
          title: tidy(data.name),
          artist: tidy(data.byArtist?.name),
          album: tidy(data.inAlbum?.name),
          duration: fromIso(data.duration),
          bandcamp: link,
        },
      ],
    };
  }
  if (data?.['@type'] === 'MusicAlbum') {
    const tracks = (data.track?.itemListElement ?? [])
      .map((e) => e?.item)
      .filter((t) => t?.name)
      .map((t) => ({
        title: tidy(t.name),
        artist: tidy(t.byArtist?.name ?? data.byArtist?.name),
        album: tidy(data.name),
        duration: fromIso(t.duration),
        bandcamp: bandcampUrl(t['@id'] ?? t.url ?? '') ?? '',
      }));
    if (!tracks.length) throw new HttpError(404, 'No tracks found on that Bandcamp page');
    return { source: 'bandcamp', kind: 'album', name: tidy(data.name), tracks };
  }
  throw new HttpError(400, 'That doesn’t look like a Bandcamp track or album page');
}

// ── Any link ─────────────────────────────────────────────────────────────

/** Which platform a link belongs to (or null). */
export function linkSource(value) {
  if (spotifyRef(value)) return 'spotify';
  if (/youtu\.?be/i.test(String(value)) && videoId(value)) return 'youtube';
  if (bandcampUrl(value)) return 'bandcamp';
  return null;
}

export async function linkDetails(value) {
  const source = linkSource(value);
  if (source === 'spotify') return spotifyDetails(value);
  if (source === 'bandcamp') return bandcampDetails(value);
  if (source === 'youtube') {
    const d = await youtubeDetails(value);
    return { source, kind: 'track', tracks: [{ title: d.title, artist: d.artist, album: '', duration: '', youtube: d.youtube }] };
  }
  throw new HttpError(400, 'Paste a Spotify, YouTube or Bandcamp link');
}
