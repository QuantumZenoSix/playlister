/**
 * SoundCloud, without an API key.
 *
 * - Details for a link (title, uploader, artwork): SoundCloud's public oEmbed endpoint, the one
 *   sites use to embed its player. It also says whether a track can play in an embedded player:
 *   404 for one that's gone or private.
 * - Playing: SoundCloud's own embedded player (its Widget API), in the page (engines.js).
 *
 * There's no in-page search or auto-link for SoundCloud: that needs SoundCloud's API, whose keys
 * only Artist Pro accounts can get, and whose terms (for apps using the API) rule out playback that
 * mixes SoundCloud with other services. Playlister doesn't use the API: no key, no client ID; only
 * the embedded player and oEmbed, what any site embedding a track uses. Links are pasted (or found
 * on soundcloud.com).
 */
import { HttpError } from './util.js';
import { limitError, limitLeft, noteLimit, retryAfter, whenReady } from './limits.js';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.8',
};
const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// soundcloud.com/<first>/… that aren't someone's page.
const NOT_USERS = new Set(
  'discover search stream you upload charts pages settings messages notifications people terms-of-use jobs imprint popular tags mobile login signin signup logout go artists for press creators community-guidelines feed home'.split(
    ' ',
  ),
);
// soundcloud.com/<user>/<second>: the user's own pages, not a track.
const USER_PAGES = new Set(
  'sets tracks albums likes reposts popular-tracks following followers comments spotlight playlists toptracks'.split(' '),
);

/**
 * A SoundCloud link, tidied: { url, kind: 'track' | 'set' } (url: https://soundcloud.com/<user>/<track>,
 * or …/sets/<set>, with a private link's secret part kept), { url, kind: 'short' } for an
 * on.soundcloud.com share link (resolveShortLink turns it into one of the others), or null.
 */
export function soundcloudRef(value) {
  const v = String(value ?? '').trim();
  if (!v) return null;
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);
  if (host === 'on.soundcloud.com') return parts.length === 1 ? { url: `https://on.soundcloud.com/${parts[0]}`, kind: 'short' } : null;
  if (!/^(www\.|m\.)?soundcloud\.com$/.test(host)) return null;
  const [user, second, third, fourth] = parts;
  if (!user || NOT_USERS.has(user.toLowerCase()) || !second) return null;
  const secret = (s) => (s && /^s-[A-Za-z0-9]+$/.test(s) ? `/${s}` : '');
  if (second.toLowerCase() === 'sets') {
    if (!third || parts.length > 4 || (fourth && !secret(fourth))) return null;
    return { url: `https://soundcloud.com/${user.toLowerCase()}/sets/${third.toLowerCase()}${secret(fourth)}`, kind: 'set' };
  }
  if (USER_PAGES.has(second.toLowerCase()) || parts.length > 3 || (third && !secret(third))) return null;
  return { url: `https://soundcloud.com/${user.toLowerCase()}/${second.toLowerCase()}${secret(third)}`, kind: 'track' };
}

/** The tidied link of a SoundCloud *track* (not a set or a short link), else null. */
export function soundcloudUrl(value) {
  const ref = soundcloudRef(value);
  return ref?.kind === 'track' ? ref.url : null;
}

/** SoundCloud said "too many requests": everyone waits (a minute unless it says otherwise). */
function tooMany(res) {
  noteLimit('soundcloud', retryAfter(res, 60_000));
  return limitError('soundcloud', limitLeft('soundcloud'));
}

/**
 * Where an on.soundcloud.com share link leads (only its redirect is read). → a soundcloudRef of
 * the track or set, or null.
 */
export async function resolveShortLink(value) {
  let next = soundcloudRef(value)?.url;
  for (let hop = 0; hop < 4 && next; hop++) {
    const ref = soundcloudRef(next);
    if (ref && ref.kind !== 'short') return ref;
    let res;
    try {
      res = await fetch(next, { headers: HEADERS, redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new HttpError(502, 'Couldn’t reach SoundCloud');
    }
    if (res.status === 429) throw tooMany(res);
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !location) return null;
    next = new URL(location, next).href;
    // (Only followed within SoundCloud: its share links, and the app links they once went through.)
    if (!/(^|\.)soundcloud\.com$|^soundcloud\.app\.goo\.gl$/i.test(new URL(next).hostname)) return null;
  }
  return null;
}

/** A track or set link, with a share link followed first. → soundcloudRef, or null */
export async function soundcloudLink(value) {
  const ref = soundcloudRef(value);
  return ref?.kind === 'short' ? resolveShortLink(ref.url) : ref;
}

/** SoundCloud's oEmbed answer for a link: { status, data } (data null unless it's 200). */
async function oembed(url, maxWait = 0) {
  await whenReady('soundcloud', maxWait);
  let res;
  try {
    res = await fetch(`https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(url)}`, {
      headers: { ...HEADERS, Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new HttpError(502, 'Couldn’t reach SoundCloud');
  }
  if (res.status === 429) throw tooMany(res);
  return { status: res.status, data: res.ok ? await res.json().catch(() => null) : null };
}

/**
 * Whether a track can play in SoundCloud's embedded player: 'ok', 'NOT_FOUND' (removed, or
 * private) or 'NOT_EMBEDDABLE' (its owner doesn't allow it on other sites). null when it can't tell.
 */
export async function soundcloudPlayable(url) {
  if (!url) return null;
  let status;
  try {
    ({ status } = await oembed(url));
  } catch (err) {
    if (err.status === 429) throw err;
    return null;
  }
  if (status === 200) return 'ok';
  if (status === 401 || status === 403) return 'NOT_EMBEDDABLE';
  if (status === 404) return 'NOT_FOUND';
  return null;
}

/**
 * Title and artist from oEmbed's "<title> by <uploader>": uploads by labels and channels are often
 * titled "Artist - Title", so that's split; otherwise the uploader is the artist.
 */
export function splitTitle(title, uploader) {
  let t = tidy(title);
  const by = tidy(uploader);
  if (by && t.toLowerCase().endsWith(` by ${by.toLowerCase()}`)) t = t.slice(0, -(by.length + 4)).trim();
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(t);
  return m ? { title: m[2].trim(), artist: m[1].trim() } : { title: t, artist: by };
}

/** Its artwork (500 px), when the link has its own (not just the uploader's picture). */
const artOf = (data) => (/^https:\/\/[^/]+\.sndcdn\.com\/artworks-/.test(data?.thumbnail_url ?? '') ? data.thumbnail_url : '');

/**
 * Details for a SoundCloud link → { source: 'soundcloud', kind: 'track', tracks: [one] }, or for a
 * set { source, kind: 'set', name, url, tracks: [] }: oEmbed doesn't list a set's tracks, so the page
 * reads them from SoundCloud's player (see soundcloudSet in the page).
 */
export async function soundcloudDetails(value, { maxWait = 0 } = {}) {
  const ref = await soundcloudLink(value);
  if (!ref) throw new HttpError(400, 'That doesn’t look like a SoundCloud track or set link');
  const { status, data } = await oembed(ref.url, maxWait);
  if (status === 404) throw new HttpError(404, 'SoundCloud says that doesn’t exist (or it’s private)');
  if (status === 401 || status === 403) throw new HttpError(404, 'Its owner doesn’t allow it to be played outside SoundCloud');
  if (!data) throw new HttpError(502, `SoundCloud returned ${status}`);
  if (ref.kind === 'set') {
    const by = tidy(data.author_name);
    const name = tidy(data.title).replace(new RegExp(` by ${by.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), '');
    return { source: 'soundcloud', kind: 'set', name, url: ref.url, tracks: [] };
  }
  return {
    source: 'soundcloud',
    kind: 'track',
    tracks: [{ ...splitTitle(data.title, data.author_name), album: '', duration: '', soundcloud: ref.url, art: artOf(data) }],
  };
}

/** A track's artwork and whether it plays embedded, in one oEmbed request. → { status, art } */
export async function soundcloudCheck(url) {
  const { status, data } = await oembed(url);
  const verdict = status === 200 ? 'ok' : status === 404 ? 'NOT_FOUND' : status === 401 || status === 403 ? 'NOT_EMBEDDABLE' : null;
  return { status: verdict, art: artOf(data) };
}
