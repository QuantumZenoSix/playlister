/**
 * Your Spotify account (optional): once you allow it on Spotify's own sign-in page, Playlister can
 * see what you're playing (or played last), to offer adding it to a playlist, read your playlist
 * named "Playlister" (the inbox, see inbox.js), and play full tracks in the page (Spotify's Web
 * Playback SDK, see src/lib/spotifysdk.svelte.js: the page becomes a Spotify player, and Playlister
 * starts each track on it). It uses your Spotify app (the API key in Settings) and asks to see
 * what's playing, what you played recently and your playlists, to stream, and to start playback;
 * it changes nothing else. Connections made before playlists were asked for still read public
 * playlists; ones made before playing was asked for can't play full tracks (connect again).
 */
import { HttpError } from './util.js';
import { limitError, limitLeft, noteLimit, pace, retryAfter, whenReady } from './limits.js';
import { SPOTIFY_GAP } from './spotifyapi.js';

// (The Web Playback SDK checks for streaming, user-read-email and user-read-private; starting a
// track on it takes user-modify-playback-state.)
const PLAY_SCOPES = ['streaming', 'user-read-email', 'user-read-private', 'user-modify-playback-state', 'user-read-playback-state'];
export const SCOPES = ['user-read-currently-playing', 'user-read-recently-played', 'playlist-read-private', ...PLAY_SCOPES].join(' ');
/** The connection (its scope, as asked for) lets Playlister play full tracks in the page. */
export const canStream = (scope) => ['streaming', 'user-modify-playback-state'].every((s) => String(scope ?? '').split(/\s+/).includes(s));
const basic = ({ clientId, clientSecret }) => `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;

/** Spotify's sign-in page for your app. */
export function authorizeUrl({ clientId, redirectUri, state }) {
  const q = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirectUri, scope: SCOPES, state });
  return `https://accounts.spotify.com/authorize?${q}`;
}

async function token(creds, body) {
  let res;
  try {
    res = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { Authorization: basic(creds), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new HttpError(502, 'Couldn’t reach Spotify');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const why = data?.error_description || data?.error || `Spotify returned ${res.status}`;
    throw new HttpError(res.status === 400 || res.status === 401 ? 400 : 502, `Spotify sign-in failed: ${why}`);
  }
  return data;
}

/** The code from Spotify's redirect → { accessToken, refreshToken, expiresAt }. */
export async function exchangeCode(creds, { code, redirectUri }) {
  const t = await token(creds, { grant_type: 'authorization_code', code, redirect_uri: redirectUri });
  return { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + (t.expires_in - 60) * 1000 };
}

/** A fresh access token (Spotify may hand out a new refresh token too). */
export async function refreshAccess(creds, refreshToken) {
  const t = await token(creds, { grant_type: 'refresh_token', refresh_token: refreshToken });
  return { accessToken: t.access_token, refreshToken: t.refresh_token || refreshToken, expiresAt: Date.now() + (t.expires_in - 60) * 1000 };
}

async function api(accessToken, path, { method = 'GET', body } = {}) {
  await whenReady('spotify-api', 5000);
  await pace('spotify-api', SPOTIFY_GAP);
  let res;
  try {
    res = await fetch(`https://api.spotify.com/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new HttpError(502, 'Couldn’t reach Spotify');
  }
  if (res.status === 204 || res.status === 202) return null; // (nothing playing; done)
  if (res.status === 429) {
    noteLimit('spotify-api', retryAfter(res, 5000));
    throw limitError('spotify-api', limitLeft('spotify-api'));
  }
  if (res.status === 401) throw new HttpError(401, 'Spotify signed Playlister out: connect your account again in Settings');
  if (res.status === 403) throw new HttpError(403, 'Spotify didn’t allow this. In your Spotify app’s settings (User Management), add your account');
  if (res.status === 404) throw new HttpError(404, 'Spotify says that doesn’t exist');
  if (!res.ok) throw new HttpError(502, `Spotify returned ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/**
 * Starts a track (spotify:track:…) on a Spotify player, `positionMs` in: the page's own, its
 * Web Playback SDK device. Errors with code 'no-device' when Spotify doesn't know that player
 * (any more: the page reconnects it), 'forbidden' when it won't play for this account.
 */
export async function playOn(accessToken, { deviceId, uri, positionMs = 0 }) {
  try {
    await api(accessToken, `/me/player/play?device_id=${encodeURIComponent(deviceId)}`, {
      method: 'PUT',
      body: { uris: [uri], position_ms: Math.max(0, Math.round(positionMs)) },
    });
  } catch (err) {
    if (err.status === 404) throw Object.assign(new HttpError(404, 'Spotify doesn’t know this browser’s player (any more)'), { code: 'no-device' });
    if (err.status === 403) throw Object.assign(new HttpError(403, 'Spotify won’t play it here: full tracks need Spotify Premium'), { code: 'forbidden' });
    throw err;
  }
}

export const me = (accessToken) => api(accessToken, '/me');

const asTrack = (t) =>
  t?.type === 'track' && t.id
    ? {
        id: t.id,
        title: t.name,
        artist: (t.artists ?? []).map((a) => a.name).join(', '),
        album: t.album?.name ?? '',
        duration: Math.round((t.duration_ms ?? 0) / 1000),
        art: (t.album?.images ?? []).find((i) => i.width === 300)?.url ?? t.album?.images?.[0]?.url ?? '',
      }
    : null;

/** Your playlists (yours and ones you follow; public ones at least): [{ id, name, owner, public, snapshot }] */
export async function myPlaylists(accessToken) {
  const out = [];
  for (let offset = 0; offset < 2000; ) {
    const page = await api(accessToken, `/me/playlists?limit=50&offset=${offset}`);
    const items = page?.items ?? [];
    for (const p of items) {
      if (p?.id) out.push({ id: p.id, name: String(p.name ?? '').trim(), owner: p.owner?.id ?? '', public: p.public !== false, snapshot: p.snapshot_id ?? '' });
    }
    if (!page?.next || !items.length) break;
    offset += items.length;
  }
  return out;
}

/**
 * A playlist's tracks, in its order: [{ id, title, artist, album, duration, art, addedAt }] (local
 * files and podcast episodes left out). Spotify's newer apps read playlists at /items, older ones
 * at /tracks: /items first.
 */
export async function playlistTracks(accessToken, id) {
  const out = [];
  let route = 'items';
  for (let offset = 0; offset < 20_000; ) {
    let page;
    try {
      page = await api(accessToken, `/playlists/${encodeURIComponent(id)}/${route}?limit=100&offset=${offset}`);
    } catch (err) {
      if (route === 'items' && offset === 0 && err.status === 404) {
        route = 'tracks';
        continue;
      }
      throw err;
    }
    const items = page?.items ?? [];
    for (const it of items) {
      const t = asTrack(it?.item ?? it?.track);
      if (t && !it.is_local) out.push({ ...t, addedAt: it.added_at ?? '' });
    }
    if (!page?.next || !items.length) break;
    offset += items.length; // (pages can be shorter than asked for)
  }
  return out;
}

/** What you're playing on Spotify, else what you played last. → { track, playing, playedAt } | null */
export async function nowPlaying(accessToken) {
  const now = await api(accessToken, '/me/player/currently-playing');
  const track = asTrack(now?.item);
  if (track) return { track, playing: Boolean(now.is_playing), playedAt: null };
  const recent = await api(accessToken, '/me/player/recently-played?limit=1');
  const last = recent?.items?.[0];
  const t = asTrack(last?.track);
  return t ? { track: t, playing: false, playedAt: last.played_at } : null;
}
