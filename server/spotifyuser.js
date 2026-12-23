/**
 * Your Spotify account (optional): once you allow it on Spotify's own sign-in page, Playlister can
 * see what you're playing (or played last), to offer adding it to a playlist. It uses your Spotify
 * app (the API key in Settings) and asks only for "currently playing" and "recently played".
 */
import { HttpError } from './util.js';
import { limitError, limitLeft, noteLimit, pace, retryAfter, whenReady } from './limits.js';
import { SPOTIFY_GAP } from './spotifyapi.js';

export const SCOPES = 'user-read-currently-playing user-read-recently-played';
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

async function api(accessToken, path) {
  await whenReady('spotify-api', 5000);
  await pace('spotify-api', SPOTIFY_GAP);
  let res;
  try {
    res = await fetch(`https://api.spotify.com/v1${path}`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new HttpError(502, 'Couldn’t reach Spotify');
  }
  if (res.status === 204) return null; // nothing playing
  if (res.status === 429) {
    noteLimit('spotify-api', retryAfter(res, 5000));
    throw limitError('spotify-api', limitLeft('spotify-api'));
  }
  if (res.status === 401) throw new HttpError(401, 'Spotify signed Playlister out: connect your account again in Settings');
  if (res.status === 403) throw new HttpError(403, 'Spotify didn’t allow this. In your Spotify app’s settings (User Management), add your account');
  if (!res.ok) throw new HttpError(502, `Spotify returned ${res.status}`);
  return res.json();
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
