/**
 * Spotify Web API search, for Spotify auto-link. Uses the client-credentials flow with your own
 * (free) Spotify developer app: no user login, no Premium needed for search.
 */
import { norm } from './spotify.js';
import { inOrder, sameLength, similar } from './match.js';
import { coreTitle } from './files.js';
import { HttpError } from './util.js';
import { limitError, limitLeft, noteLimit, pace, retryAfter, whenReady } from './limits.js';

/** Spotify Web API requests (search, your account): at most ~150 a minute, all together. */
export const SPOTIFY_GAP = 400;

let token = null; // { value, expires, key }

async function accessToken({ clientId, clientSecret }) {
  const key = `${clientId}:${clientSecret}`;
  if (token?.key === key && Date.now() < token.expires - 60_000) return token.value;
  let res;
  try {
    res = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(key).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new HttpError(502, 'Couldn’t reach Spotify');
  }
  if (res.status === 429) {
    noteLimit('spotify-api', retryAfter(res, 5000));
    throw limitError('spotify-api', limitLeft('spotify-api'));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    token = null;
    if (data.error === 'invalid_client') throw new HttpError(400, 'Spotify didn’t accept that Client ID / Client secret');
    throw new HttpError(502, `Spotify login failed (${res.status}${data.error_description ? `: ${data.error_description}` : ''})`);
  }
  token = { value: data.access_token, expires: Date.now() + (data.expires_in ?? 3600) * 1000, key };
  return token.value;
}

/** Checks a Client ID / secret pair by asking for a token. */
export const checkCredentials = (creds) => accessToken(creds).then(() => true);

/**
 * Track search: [{ id, title, artists, album, seconds, thumb }]. When Spotify says "too many
 * requests", it waits (up to `maxWait` ms, for a search you're waiting on) or throws a 429 with
 * how long to wait (background work pauses for that long).
 */
export async function searchSpotify(creds, query, { limit = 10, maxWait = 0 } = {}) {
  const data = await search(creds, 'track', query, limit, maxWait);
  return (data.tracks?.items ?? []).filter(Boolean).map((i) => ({
    id: i.id,
    title: i.name,
    artists: (i.artists ?? []).map((a) => a.name),
    album: i.album?.name ?? '',
    seconds: Math.round((i.duration_ms ?? 0) / 1000),
    thumb: [...(i.album?.images ?? [])].sort((a, b) => a.width - b.width).find((im) => im.width >= 64)?.url ?? '',
  }));
}

/** Album search (for covers): [{ id, name, artists, cover (~300 px), year }]. */
export async function searchSpotifyAlbums(creds, query, { limit = 8, maxWait = 0 } = {}) {
  const data = await search(creds, 'album', query, limit, maxWait);
  return (data.albums?.items ?? []).filter(Boolean).map((a) => ({
    id: a.id,
    name: a.name,
    artists: (a.artists ?? []).map((x) => x.name),
    cover: [...(a.images ?? [])].sort((x, y) => x.width - y.width).find((im) => im.width >= 300)?.url ?? a.images?.[0]?.url ?? '',
    year: String(a.release_date ?? '').slice(0, 4),
  }));
}

async function search(creds, type, query, limit, maxWait) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await whenReady('spotify-api', maxWait);
    await pace('spotify-api', SPOTIFY_GAP);
    const url = `https://api.spotify.com/v1/search?type=${type}&limit=${limit}&q=${encodeURIComponent(query)}`;
    let res;
    try {
      res = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken(creds)}` }, signal: AbortSignal.timeout(15_000) });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new Error('Couldn’t reach Spotify');
    }
    if (res.status === 401) {
      token = null; // expired early: get a new one
      continue;
    }
    if (res.status === 429) {
      noteLimit('spotify-api', retryAfter(res, 5000));
      continue; // waits (or throws) at the top
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(`Spotify search failed (${res.status}${data.error?.message ? `: ${data.error.message}` : ''})`);
    }
    return res.json();
  }
  throw limitError('spotify-api', limitLeft('spotify-api') || 30_000);
}

const VARIANTS = ['live', 'remix', 'rmx', 'acoustic', 'instrumental', 'demo', 'karaoke', 'cover', 'reprise', 'unplugged', 'acapella', 'extended'];
const words = (s) => norm(s).split(' ').filter(Boolean);
const mainArtist = (a) => String(a ?? '').split(/\s*(?:,|;|&|\bfeat\.?\s|\bft\.?\s)\s*/i)[0];

/**
 * Searches Spotify for a track and sorts the results into "clear" (same title and artist, same
 * version, and the same length when we know it), "close" (the artist matches, but something
 * doesn't) or "weak" (only the title matches).
 */
export async function findOnSpotify(creds, track) {
  const title = coreTitle(track.title);
  const artist = mainArtist(track.artist);
  let results = await searchSpotify(creds, artist ? `track:"${title}" artist:"${artist}"` : `track:"${title}"`);
  if (!results.length) results = await searchSpotify(creds, `${artist} ${title}`.trim());
  return judge(rankSpotify(results, track));
}

/** Search results that are the track (same title words), best first, with why. */
export function rankSpotify(results, track) {
  const title = coreTitle(track.title);
  const artist = mainArtist(track.artist);
  const coreN = norm(title);
  const fullN = norm(track.title);
  const coreWords = words(title);
  const artistsN = [norm(track.artist), norm(artist)].filter(Boolean);
  const albumN = norm(track.album);
  const len = Number(track.duration) || 0;
  const ownVariants = new Set(VARIANTS.filter((v) => words(track.title).includes(v)));

  const ranked = [];
  results.forEach((r, i) => {
    const rWords = new Set(words(r.title));
    const rFull = norm(r.title);
    const rCore = norm(coreTitle(r.title));
    const exact = rCore === coreN || rFull === fullN;
    // Both titles say which version ("- Radio Edit", "- Part 1"), and not the same one: another
    // version, even with the song's name the same. (One plain title and one "- Remastered" are fine.)
    const otherVersion = fullN !== coreN && rFull !== rCore && rFull !== fullN;
    if (!exact && !coreWords.every((w) => rWords.has(w))) return;
    const artistHit = r.artists.some((a) => {
      const an = norm(a);
      const set = new Set(an.split(' '));
      return artistsN.some((x) => x === an || (x.includes(' ') && x.split(' ').every((w) => set.has(w))));
    });
    const albumHit = Boolean(albumN) && norm(r.album) === albumN;
    const diff = len && r.seconds ? Math.abs(r.seconds - len) : null;
    const variant = otherVersion || VARIANTS.some((v) => rWords.has(v) !== ownVariants.has(v));
    const score =
      (exact ? 2 : 0) +
      (rFull === fullN ? 1 : 0) +
      (artistHit ? 4 : -1) +
      (albumHit ? 2 : 0) +
      (diff == null ? 0 : diff <= 3 ? 2 : diff <= 10 ? 1 : diff > 30 ? -2 : 0) -
      (variant ? 2 : 0) -
      0.2 * i;
    // "Very close": the title's words in order, the artist nearly right, and the same length.
    const titleOrder = inOrder(coreWords, words(r.title));
    const artistClose = artistHit || r.artists.some((a) => artistsN.some((x) => similar(a, x) >= 0.85));
    const sameLen = sameLength(len, r.seconds);
    ranked.push({ r, score, exact, artistHit, albumHit, diff, variant, titleOrder, artistClose, sameLen });
  });
  return ranked.sort((a, b) => b.score - a.score);
}

/** The result that's clearly the track (title, artist, version, length), or null. */
export function bestSpotifyMatch(results, track) {
  const v = judge(rankSpotify(results, track));
  return v.kind === 'clear' || v.kind === 'veryclose' ? results.find((r) => r.id === v.candidates[0].id) : null;
}

const isClear = (x) => x.exact && x.artistHit && !x.variant && (x.diff == null || x.diff <= 5);
const isVeryClose = (x) => !x.variant && x.sameLen && x.titleOrder >= 0.75 && x.artistClose;

function judge(ranked) {
  if (!ranked.length) return { kind: 'none', candidates: [] };

  let [best] = ranked;
  let kind;
  if (isClear(best)) kind = 'clear';
  else {
    const veryClose = ranked.find(isVeryClose);
    if (veryClose) {
      kind = 'veryclose';
      ranked = [veryClose, ...ranked.filter((x) => x !== veryClose)];
      best = veryClose;
    } else kind = best.artistHit ? 'close' : 'weak';
  }
  const why = (x) =>
    [
      x.artistHit ? 'artist' : x.artistClose ? 'artist (nearly)' : 'title only',
      x.albumHit && 'album',
      x.diff != null && (x.diff <= 5 ? 'same length' : `${x.diff}s off`),
      x.variant && 'different version',
    ].filter(Boolean);
  return {
    kind,
    candidates: ranked.slice(0, 4).map((x) => ({
      id: x.r.id,
      title: x.r.title,
      sub: [x.r.artists.join(', '), x.r.album].filter(Boolean).join(' · '),
      seconds: x.r.seconds,
      thumb: x.r.thumb,
      by: why(x),
    })),
  };
}
