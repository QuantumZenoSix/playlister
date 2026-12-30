/**
 * Track details from a pasted link — no API keys needed.
 *
 * - Spotify: the public embed page (track, album or playlist) carries the data as JSON
 * - Bandcamp: track and album pages carry schema.org JSON-LD
 * - YouTube: oEmbed (see youtube.js)
 * - SoundCloud: oEmbed (see soundcloud.js); a set's tracks are read by the page, from SoundCloud's player
 *
 * Every lookup resolves to { source, kind: 'track' | 'album' | 'playlist', name?, tracks: [...] }
 * where each track is { title, artist, album, duration (seconds), <source link> }.
 */
import { HttpError } from './util.js';
import { publicFetch } from './safefetch.js';
import { limitError, limitLeft, noteLimit, whenReady } from './limits.js';
import { videoId, youtubeDetails } from './youtube.js';
import { soundcloudDetails, soundcloudRef } from './soundcloud.js';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.8',
};
const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

async function getHtml(url, site, headers = HEADERS) {
  // (A site that asked to wait isn't asked again meanwhile.)
  const limitKey = { Bandcamp: 'bandcamp', YouTube: 'youtube' }[site];
  if (limitKey) await whenReady(limitKey);
  let res;
  try {
    // (From the public internet only, a few MB at most: see safefetch.js.)
    res = await publicFetch(url, { headers });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, `Couldn’t reach ${site}`);
  }
  if (res.status === 404) throw new HttpError(404, `${site} says that page doesn’t exist`);
  if (res.status === 429) {
    // (Spotify pages escalate their own pause, see spotifyHtml.)
    const key = { Bandcamp: 'bandcamp', YouTube: 'youtube' }[site];
    if (key) noteLimit(key, 60_000);
    throw limitError(key ?? 'spotify-web', limitLeft(key ?? 'spotify-web') || 60_000);
  }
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

// When Spotify says "too many requests", every lookup waits a while (1 min, doubling up to
// 30 min) instead of asking again and again.
let coolMs = 60_000;
/** How long until Spotify page lookups resume (ms; 0 = now). */
export const spotifyCoolDown = () => limitLeft('spotify-web');

/** A page on open.spotify.com, respecting Spotify's "too many requests" pauses (1 min, doubling up to 30). */
async function spotifyHtml(url, headers) {
  if (spotifyCoolDown()) throw limitError('spotify-web', spotifyCoolDown());
  let html;
  try {
    html = await getHtml(url, 'Spotify', headers);
  } catch (err) {
    if (err.status === 429) {
      noteLimit('spotify-web', coolMs);
      coolMs = Math.min(coolMs * 2, 30 * 60_000);
      throw limitError('spotify-web', spotifyCoolDown());
    }
    throw err;
  }
  coolMs = 60_000;
  return html;
}

/** The data behind Spotify's embed page for a track/album/playlist. */
async function embedEntity(type, id) {
  const html = await spotifyHtml(`https://open.spotify.com/embed/${type}/${id}`);
  let props;
  try {
    props = JSON.parse(/<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/s.exec(html)[1]).props.pageProps;
  } catch {}
  // A track that's gone from Spotify still gets a page, marked 404.
  if (props?.status === 404) throw new HttpError(404, 'Spotify says that doesn’t exist');
  const entity = props?.state?.data?.entity;
  if (!entity) throw new HttpError(502, 'Couldn’t read that Spotify page');
  return entity;
}

/**
 * Whether a Spotify track can be played here (Spotify answers for the country this computer is in),
 * its length and album cover. → { playable, reason, duration, art } with reason e.g. PLAYABLE,
 * COUNTRY_RESTRICTED, NOT_FOUND, duration in seconds (0 if unknown) and art an image URL ('' if none). Lookups of the same track at the same time
 * share one request.
 */
const inFlight = new Map();
export function spotifyAvailability(id) {
  if (inFlight.has(id)) return inFlight.get(id);
  const p = (async () => {
    let entity;
    try {
      entity = await embedEntity('track', id);
    } catch (err) {
      if (err.status === 404) return { playable: false, reason: 'NOT_FOUND', duration: 0, art: '' };
      throw err;
    }
    const playable = entity.isPlayable !== false;
    // The album cover: the ~300 px one (64 and 640 px versions come along too).
    const images = (entity.visualIdentity?.image ?? []).filter((i) => i?.url);
    const art = (images.find((i) => i.maxWidth === 300) ?? images.sort((a, b) => b.maxWidth - a.maxWidth)[0])?.url ?? '';
    return {
      playable,
      reason: entity.playabilityReason || (playable ? 'PLAYABLE' : 'UNAVAILABLE'),
      duration: Math.round((Number(entity.duration) || 0) / 1000),
      art,
    };
  })().finally(() => inFlight.delete(id));
  inFlight.set(id, p);
  return p;
}

const unescape = (s) =>
  String(s ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/**
 * A track's album (name and link) and its artists' links. Spotify only puts these in the track
 * page's link-preview tags, which it serves to link-preview crawlers; the page is ~200 KB, so
 * this is for one track at a time (and cached). → { album, albumUrl, artistUrls }
 */
const trackPages = new Map();
export async function spotifyTrackPage(id) {
  if (trackPages.has(id)) return trackPages.get(id);
  const html = await spotifyHtml(`https://open.spotify.com/track/${id}`, {
    ...HEADERS,
    'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  });
  const meta = (name) => [...html.matchAll(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`, 'g'))].map((m) => unescape(m[1]));
  // "Daft Punk · Discovery · Song · 2001"
  const parts = (meta('og:description')[0] ?? '').split(' · ');
  const page = {
    album: parts.length >= 4 ? parts.slice(1, -2).join(' · ') : '',
    albumUrl: meta('music:album')[0] ?? '',
    artistUrls: meta('music:musician'),
  };
  // (A page without its link-preview tags, say a consent or region page: not this track's answer,
  // and not to be remembered as "no album, no artist" for good.)
  if (!parts[0] && !page.albumUrl && !page.artistUrls.length) throw new HttpError(502, 'Spotify’s page for that track didn’t say');
  trackPages.set(id, page);
  if (trackPages.size > 2000) trackPages.delete(trackPages.keys().next().value);
  return page;
}

/**
 * The picture Spotify shows for an artist, from their page's link (open.spotify.com/artist/…):
 * the thumbnail its oEmbed endpoint gives (320 px; no key needed). → an image URL, or ''
 */
export async function spotifyArtistPicture(artistUrl) {
  const id = /artist\/([0-9A-Za-z]{22})/.exec(String(artistUrl))?.[1];
  if (!id) return '';
  const text = await spotifyHtml(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/artist/${id}`)}`);
  try {
    const url = JSON.parse(text).thumbnail_url;
    return /^https:\/\//.test(url ?? '') ? url : '';
  } catch {
    return '';
  }
}

export async function spotifyDetails(value) {
  const ref = spotifyRef(value);
  if (!ref) throw new HttpError(400, 'That doesn’t look like a Spotify track, album or playlist link');
  const entity = await embedEntity(ref.type, ref.id);

  if (ref.type === 'track') {
    return {
      source: 'spotify',
      kind: 'track',
      tracks: [
        {
          title: tidy(entity.name ?? entity.title),
          artist: tidy((entity.artists ?? []).map((a) => a.name).join(', ')),
          // The embed doesn't name the album; the track page does.
          album: tidy((await spotifyTrackPage(ref.id).catch(() => null))?.album),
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
  const v = String(value ?? '').trim();
  if (!v) return null; // (most tracks have none: see videoId)
  let url;
  try {
    url = new URL(v);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  if (!/(^|\.)bandcamp\.com$/i.test(url.hostname) && !/^\/(track|album)\//.test(url.pathname)) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** A page's JSON-LD block (found by position: a pattern for it took minutes on a big page). */
function jsonLd(html) {
  const tag = html.indexOf('<script type="application/ld+json"');
  if (tag < 0) return null;
  const open = html.indexOf('>', tag) + 1;
  const end = html.indexOf('</script>', open);
  if (!open || end < 0) return null;
  try {
    return JSON.parse(html.slice(open, end));
  } catch {
    return null;
  }
}
/** A cover from a page: https addresses only (it becomes an <img> here and on shared pages). */
const httpsOnly = (v) => (/^https:\/\/[^\s"'<>]+$/i.test(String(v ?? '')) ? String(v) : '');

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
  const data = jsonLd(html);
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
          art: httpsOnly([data.image].flat()[0]),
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

const unescapeHtml = (s) =>
  s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/**
 * The audio stream of a Bandcamp track page (a signed MP3 URL that expires, so it's looked up at
 * play time). Only tracks the artist lets you stream have one.
 */
export async function bandcampStream(value) {
  const link = bandcampUrl(value);
  if (!link || !/\/track\//.test(new URL(link).pathname)) throw new HttpError(400, 'Only Bandcamp track links can be played');
  const html = await getHtml(link, 'Bandcamp');
  let info;
  try {
    info = JSON.parse(unescapeHtml(/data-tralbum="([^"]+)"/.exec(html)[1])).trackinfo?.[0];
  } catch {}
  const stream = info?.file?.['mp3-128'];
  if (!stream) throw new HttpError(404, 'Bandcamp doesn’t offer a stream for this track');
  return { stream, duration: Number(info.duration) || 0 };
}

/**
 * Whether a Bandcamp track link still plays here: 'ok', 'NOT_FOUND' (the page is gone, or isn't a
 * track's any more: Bandcamp sends a removed track's link to the artist's page) or 'NO_STREAM' (the
 * artist no longer lets it stream). null when it can't tell.
 */
export async function bandcampCheck(value) {
  const link = bandcampUrl(value);
  if (!link || !/\/track\//.test(new URL(link).pathname)) return null;
  await whenReady('bandcamp');
  let res;
  try {
    res = await publicFetch(link, { headers: HEADERS });
  } catch {
    return null;
  }
  if (res.status === 404 || res.status === 410) return 'NOT_FOUND';
  if (res.status === 429) {
    noteLimit('bandcamp', 60_000);
    throw limitError('bandcamp', limitLeft('bandcamp') || 60_000);
  }
  if (!res.ok) return null;
  if (res.url && !/\/track\//.test(new URL(res.url).pathname)) return 'NOT_FOUND';
  let info;
  try {
    info = JSON.parse(unescapeHtml(/data-tralbum="([^"]+)"/.exec(await res.text())[1])).trackinfo?.[0];
  } catch {}
  if (!info) return null; // (not a page Playlister can read, or too big)
  return info.file?.['mp3-128'] ? 'ok' : 'NO_STREAM';
}

// ── Any link ─────────────────────────────────────────────────────────────

/** Which platform a link belongs to (or null). */
export function linkSource(value) {
  if (spotifyRef(value)) return 'spotify';
  if (/youtu\.?be/i.test(String(value)) && videoId(value)) return 'youtube';
  if (bandcampUrl(value)) return 'bandcamp';
  if (soundcloudRef(value)) return 'soundcloud';
  return null;
}

export async function linkDetails(value) {
  const source = linkSource(value);
  if (source === 'spotify') return spotifyDetails(value);
  if (source === 'bandcamp') return bandcampDetails(value);
  if (source === 'soundcloud') return soundcloudDetails(value);
  if (source === 'youtube') {
    const d = await youtubeDetails(value);
    return { source, kind: 'track', tracks: [{ title: d.title, artist: d.artist, album: '', duration: '', youtube: d.youtube }] };
  }
  throw new HttpError(400, 'Paste a Spotify, YouTube, Bandcamp or SoundCloud link');
}
