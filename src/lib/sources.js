import { titleCase } from './util.js';

/** Display info for known source columns. Unknown columns fall back to a generic link. */
export const SOURCE_META = {
  spotify: {
    label: 'Spotify',
    color: '#1ed760',
    icon: 'spotify',
    placeholder: 'https://open.spotify.com/track/…',
    search: (q) => `https://open.spotify.com/search/${q}`,
  },
  youtube: {
    label: 'YouTube',
    color: '#ff4e45',
    icon: 'youtube',
    placeholder: 'https://www.youtube.com/watch?v=…',
    search: (q) => `https://www.youtube.com/results?search_query=${q}`,
  },
  youtube_music: {
    label: 'YouTube Music',
    color: '#ff4e45',
    icon: 'youtube',
    search: (q) => `https://music.youtube.com/search?q=${q}`,
  },
  soundcloud: {
    label: 'SoundCloud',
    color: '#ff7a1a',
    icon: 'cloud',
    search: (q) => `https://soundcloud.com/search?q=${q}`,
  },
  bandcamp: {
    label: 'Bandcamp',
    color: '#4fc3dc',
    icon: 'bandcamp',
    placeholder: 'https://artist.bandcamp.com/track/…',
    search: (q) => `https://bandcamp.com/search?q=${q}&item_type=t`,
  },
  apple_music: {
    label: 'Apple Music',
    color: '#fc5c7d',
    icon: 'note',
    search: (q) => `https://music.apple.com/search?term=${q}`,
  },
  tidal: { label: 'TIDAL', color: '#e4e4e7', icon: 'wave', search: (q) => `https://listen.tidal.com/search?q=${q}` },
  deezer: { label: 'Deezer', color: '#a238ff', icon: 'wave', search: (q) => `https://www.deezer.com/search/${q}` },
  local: { label: 'Local', color: '#f5b544', icon: 'drive' },
};

const baseKey = (key) => key.replace(/_(url|link)$/, '');

export function sourceMeta(key) {
  return SOURCE_META[baseKey(key)] ?? { label: titleCase(baseKey(key)), color: '#a1a1aa', icon: 'link' };
}

/**
 * Turns a cell value into a safe http(s) URL, or null.
 * Accepts full URLs, `spotify:track:…` URIs, bare YouTube video ids and scheme-less URLs.
 */
export function sourceHref(key, value) {
  let v = String(value ?? '').trim();
  if (!v) return null;
  const k = baseKey(key);
  const spotifyUri = /^spotify:(track|album|playlist|artist|episode|show):([A-Za-z0-9]+)$/.exec(v);
  if (spotifyUri) v = `https://open.spotify.com/${spotifyUri[1]}/${spotifyUri[2]}`;
  else if ((k === 'youtube' || k === 'youtube_music') && /^[\w-]{11}$/.test(v))
    v = `https://${k === 'youtube_music' ? 'music' : 'www'}.youtube.com/watch?v=${v}`;
  else if (!/^[a-z][a-z0-9+.-]*:/i.test(v) && /^[\w-]+(\.[\w-]+)+(\/|$)/.test(v)) v = `https://${v}`;
  try {
    const url = new URL(v);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** A "search for this track" URL on the given platform, if it supports it. */
export function searchUrl(key, { title = '', artist = '' } = {}) {
  const meta = SOURCE_META[baseKey(key)];
  const q = `${artist} ${title}`.trim();
  return meta?.search && q ? meta.search(encodeURIComponent(q)) : null;
}

/**
 * Remembers what a link parser said about each link: they're asked about every track in a list on
 * every update (what can play, from where), and parsing a URL, or failing to parse an empty one,
 * adds up over thousands of tracks. Empty values are answered at once.
 */
function remembered(parse) {
  const known = new Map();
  return (value) => {
    const v = String(value ?? '').trim();
    if (!v) return null;
    let r = known.get(v);
    if (r === undefined) {
      r = parse(v);
      if (known.size > 50_000) known.clear();
      known.set(v, r);
    }
    return r;
  };
}

/** YouTube video id from a link (or a bare id), else null. */
export const youtubeId = remembered((v) => {
  if (/^[\w-]{11}$/.test(v)) return v;
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  const id =
    host === 'youtu.be'
      ? url.pathname.slice(1).split('/')[0]
      : host === 'youtube.com' || host === 'youtube-nocookie.com'
        ? (url.searchParams.get('v') ?? /^\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(url.pathname)?.[1])
        : null;
  return id && /^[\w-]{11}$/.test(id) ? id : null;
});

/** Spotify track id from a link or URI, else null. */
export const spotifyTrackId = remembered(
  (v) =>
    /^(?:spotify:track:|https?:\/\/open\.spotify\.com\/(?:intl-[\w-]+\/)?(?:embed\/)?track\/)([0-9A-Za-z]{22})/.exec(v)?.[1] ??
    (/^[0-9A-Za-z]{22}$/.test(v) ? v : null),
);

/** Bandcamp *track* page (albums can't be played as one track), else null. */
export const bandcampTrack = remembered((v) => {
  try {
    const url = new URL(v);
    return /^https?:$/.test(url.protocol) && /^\/track\//.test(url.pathname) ? url.href : null;
  } catch {
    return null;
  }
});

/** Spotify has the track but won't play it here (checked, and not 'ok'). */
export const spotifyBlocked = (t) => Boolean(t?.spotify && t.spotify_status && t.spotify_status !== 'ok');

const SPOTIFY_REASONS = {
  COUNTRY_RESTRICTED: 'not available in your country',
  NOT_FOUND: 'removed from Spotify',
  NOT_IN_CATALOGUE: 'no longer on Spotify',
  UNAVAILABLE: 'unavailable on Spotify',
};

/** The track's YouTube video won't play here (its owner doesn't allow other sites, or it's gone). */
export const youtubeBlocked = (t) => Boolean(t?.youtube && t.youtube_status && t.youtube_status !== 'ok');

const YOUTUBE_REASONS = {
  NOT_EMBEDDABLE: 'its owner doesn’t allow playing it on other sites',
  NOT_FOUND: 'the video was removed or made private',
};

/** Why YouTube won't play a track's video here, in a few words. */
export function youtubeReason(t) {
  const s = String(t?.youtube_status ?? '');
  return YOUTUBE_REASONS[s] ?? (s ? `YouTube says ${s.toLowerCase().replace(/_/g, ' ')}` : '');
}

/** Why Spotify won't play a track, in a few words. */
export function spotifyReason(t) {
  const s = String(t?.spotify_status ?? '');
  return SPOTIFY_REASONS[s] ?? (s ? `Spotify says ${s.toLowerCase().replace(/_/g, ' ')}` : '');
}
