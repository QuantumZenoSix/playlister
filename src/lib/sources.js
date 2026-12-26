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
    icon: 'soundcloud',
    placeholder: 'https://soundcloud.com/artist/track',
    search: (q) => `https://soundcloud.com/search/sounds?q=${q}`,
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

// soundcloud.com/<first>/… that aren't someone's page, and soundcloud.com/<user>/<second> that are
// the user's own pages (as in server/soundcloud.js).
const SC_NOT_USERS = new Set('discover search stream you upload charts pages settings messages notifications people terms-of-use jobs imprint popular tags mobile login signin signup logout go artists for press creators community-guidelines feed home'.split(' '));
const SC_USER_PAGES = new Set('sets tracks albums likes reposts popular-tracks following followers comments spotlight playlists toptracks'.split(' '));

/** A SoundCloud *track* page, tidied (https://soundcloud.com/<user>/<track>, a private one's secret part kept), else null. */
export const soundcloudTrack = remembered((v) => {
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !/^(www\.|m\.)?soundcloud\.com$/i.test(url.hostname)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  const [user, track, secret] = parts;
  if (!user || !track || parts.length > 3 || SC_NOT_USERS.has(user.toLowerCase()) || SC_USER_PAGES.has(track.toLowerCase())) return null;
  if (secret && !/^s-[A-Za-z0-9]+$/.test(secret)) return null;
  return `https://soundcloud.com/${user.toLowerCase()}/${track.toLowerCase()}${secret ? `/${secret}` : ''}`;
});

/** A SoundCloud set (playlist or album) page, tidied, else null. */
export const soundcloudSet = remembered((v) => {
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || !/^(www\.|m\.)?soundcloud\.com$/i.test(url.hostname)) return null;
  const [user, sets, name, secret, ...rest] = url.pathname.split('/').filter(Boolean);
  if (!user || sets?.toLowerCase() !== 'sets' || !name || rest.length || SC_NOT_USERS.has(user.toLowerCase())) return null;
  if (secret && !/^s-[A-Za-z0-9]+$/.test(secret)) return null;
  return `https://soundcloud.com/${user.toLowerCase()}/sets/${name.toLowerCase()}${secret ? `/${secret}` : ''}`;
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

/** The track's SoundCloud link won't play here (gone, private, or its owner keeps it on SoundCloud). */
export const soundcloudBlocked = (t) => Boolean(t?.soundcloud && t.soundcloud_status && t.soundcloud_status !== 'ok');

const SOUNDCLOUD_REASONS = {
  NOT_EMBEDDABLE: 'its owner doesn’t allow playing it outside SoundCloud',
  NOT_FOUND: 'it was removed or made private',
};

/** Why SoundCloud won't play a track here, in a few words. */
export function soundcloudReason(t) {
  const s = String(t?.soundcloud_status ?? '');
  return SOUNDCLOUD_REASONS[s] ?? (s ? `SoundCloud says ${s.toLowerCase().replace(/_/g, ' ')}` : '');
}

/** The track's Bandcamp link no longer plays (its page is gone, or the artist stopped streaming it). */
export const bandcampBlocked = (t) => Boolean(t?.bandcamp && t.bandcamp_status && t.bandcamp_status !== 'ok');

const BANDCAMP_REASONS = {
  NOT_FOUND: 'the page is gone',
  NO_STREAM: 'the artist no longer lets it stream',
};

/** Why Bandcamp won't play a track, in a few words. */
export function bandcampReason(t) {
  const s = String(t?.bandcamp_status ?? '');
  return BANDCAMP_REASONS[s] ?? (s ? `Bandcamp says ${s.toLowerCase().replace(/_/g, ' ')}` : '');
}

/** A link of `source` known not to play here (they're all checked: see server/health.js). */
export const sourceBlocked = (t, source) =>
  source === 'spotify'
    ? spotifyBlocked(t)
    : source === 'youtube'
      ? youtubeBlocked(t)
      : source === 'soundcloud'
        ? soundcloudBlocked(t)
        : source === 'bandcamp'
          ? bandcampBlocked(t)
          : false;

/** Why a source's link won't play here, in a few words ('' if it does, or isn't checked). */
export const sourceReason = (t, source) =>
  source === 'spotify'
    ? spotifyReason(t)
    : source === 'youtube'
      ? youtubeReason(t)
      : source === 'soundcloud'
        ? soundcloudReason(t)
        : source === 'bandcamp'
          ? bandcampReason(t)
          : '';

/** The track field saying whether a source's link plays here (a local file's: local_status). */
export const STATUS_COLUMN = { spotify: 'spotify_status', youtube: 'youtube_status', bandcamp: 'bandcamp_status', soundcloud: 'soundcloud_status' };

/** What a check found wrong with a link (server/health.js's problem codes), in a few words. */
export function problemText(source, problem) {
  if (source === 'local') return problem === 'MISSING' ? 'the file isn’t in your music folder any more' : 'the file can’t be played';
  const status = STATUS_COLUMN[source];
  return status ? sourceReason({ [source]: 'x', [status]: problem }, source) : String(problem ?? '').toLowerCase().replace(/_/g, ' ');
}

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
