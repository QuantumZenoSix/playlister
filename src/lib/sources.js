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
