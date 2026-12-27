/**
 * Your Spotify account (optional): once you allow it on Spotify's own sign-in page, Playlister can
 * see what you're playing (or played last), to offer adding it to a playlist, read your playlist
 * named "Playlister" (the inbox, see inbox.js), and play full tracks in the page (Spotify's Web
 * Playback SDK, see src/lib/spotifysdk.svelte.js: the page becomes a Spotify player, and Playlister
 * starts each track on it). It uses your Spotify app (the API key in Settings) and asks to see
 * what's playing, what you played recently and your playlists, to stream, and to start playback,
 * and to change your playlists (Spotify Sync, see spotifysync.js: only playlists you sync).
 * Connections made before playlists were asked for still read public playlists; ones made before
 * playing was asked for can't play full tracks, and ones made before syncing can't sync (connect
 * again).
 */
import { HttpError } from './util.js';
import { limitError, limitLeft, noteLimit, pace, retryAfter, whenReady } from './limits.js';
import { SPOTIFY_GAP } from './spotifyapi.js';
import { decodeEntities } from './spotify.js';

// (The Web Playback SDK checks for streaming, user-read-email and user-read-private; starting a
// track on it takes user-modify-playback-state.)
const PLAY_SCOPES = ['streaming', 'user-read-email', 'user-read-private', 'user-modify-playback-state', 'user-read-playback-state'];
// (Spotify Sync reads your playlists, collaborative ones too, and changes the ones it syncs.)
const SYNC_SCOPES = ['playlist-read-private', 'playlist-read-collaborative', 'playlist-modify-private', 'playlist-modify-public'];
export const SCOPES = [...new Set(['user-read-currently-playing', 'user-read-recently-played', ...SYNC_SCOPES, ...PLAY_SCOPES])].join(' ');
const has = (scope, wanted) => wanted.every((s) => String(scope ?? '').split(/\s+/).includes(s));
/** The connection (its scope, as asked for) lets Playlister play full tracks in the page. */
export const canStream = (scope) => has(scope, ['streaming', 'user-modify-playback-state']);
/** …and sync playlists (Spotify Sync). */
export const canSync = (scope) => has(scope, SYNC_SCOPES);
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
    throw Object.assign(new HttpError(502, 'Couldn’t reach Spotify'), { spotify: { status: 0, method, path } });
  }
  if (res.status === 204 || res.status === 202) return null; // (nothing playing; done)
  // (What went wrong, as Spotify put it: Spotify Sync tells "Spotify is down" from "its API changed" by it.)
  const tag = async (err) => {
    let said = null;
    try {
      said = (await res.json())?.error ?? null;
    } catch {}
    return Object.assign(err, { spotify: { status: res.status, method, path, reason: said?.reason ?? '', message: said?.message ?? '' } });
  };
  if (res.status === 429) {
    noteLimit('spotify-api', retryAfter(res, 5000));
    throw await tag(limitError('spotify-api', limitLeft('spotify-api')));
  }
  if (res.status === 401) throw await tag(new HttpError(401, 'Spotify signed Playlister out: connect your account again in Settings'));
  if (res.status === 403) throw await tag(new HttpError(403, 'Spotify didn’t allow this. In your Spotify app’s settings (User Management), add your account'));
  if (res.status === 404) throw await tag(new HttpError(404, 'Spotify says that doesn’t exist'));
  if (!res.ok) throw await tag(new HttpError(502, `Spotify returned ${res.status}`));
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    throw Object.assign(new HttpError(502, 'Spotify answered with something that isn’t JSON'), { spotify: { status: res.status, method, path, shape: true } });
  }
}

/** Spotify answered, but not as expected (a field gone: its API changed?). */
export const shapeError = (path, what) => Object.assign(new HttpError(502, `Spotify’s answer to ${path} has no ${what}`), { spotify: { status: 200, path, shape: true } });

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
  // (`complete`: every one Spotify says there is was read. Spotify Sync takes one missing from a
  // list that isn't for deleted only when it is.)
  out.complete = false;
  let read = 0;
  for (let offset = 0; offset < 2000; ) {
    const page = await api(accessToken, `/me/playlists?limit=50&offset=${offset}`);
    const items = page?.items ?? [];
    read += items.length;
    for (const p of items) {
      if (p?.id) {
        out.push({
          id: p.id,
          name: String(p.name ?? '').trim(),
          description: decodeEntities(p.description), // (Spotify sends descriptions HTML-escaped: I&#x27;m)
          owner: p.owner?.id ?? '',
          ownerName: p.owner?.display_name ?? '',
          public: p.public !== false,
          collaborative: p.collaborative === true,
          snapshot: p.snapshot_id ?? '',
          // (Spotify's newer apps call a playlist's tracks "items", older ones "tracks".)
          total: Number(p.items?.total ?? p.tracks?.total ?? 0) || 0,
          art: p.images?.find((i) => i.width && i.width <= 300)?.url ?? p.images?.[0]?.url ?? '',
        });
      }
    }
    if (!page?.next || !items.length) {
      const total = Number(page?.total);
      out.complete = !Number.isFinite(total) || read >= total;
      break;
    }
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

// ── Changing your playlists (Spotify Sync: spotifysync.js) ───────────────
// The endpoints Spotify's personal apps use since February 2026: /me/playlists to make one,
// /playlists/{id}/items for its tracks (100 at a time), /playlists/{id} for its name.

/**
 * Every item of a playlist, in order, read in full: [{ sid, uri, local, track }] (`sid`: a
 * Spotify track's id; a local file or a podcast episode has none, and is left as it is), or an
 * error: a read that's short of what Spotify said it holds is never taken as the playlist.
 */
export async function playlistItems(accessToken, id) {
  const items = [];
  let total = null;
  for (let offset = 0; offset < 20_000; ) {
    const path = `/playlists/${encodeURIComponent(id)}/items?limit=100&offset=${offset}`;
    const page = await api(accessToken, path);
    if (!Array.isArray(page?.items)) throw shapeError('/playlists/{id}/items', 'items');
    total ??= Number(page.total);
    for (const it of page.items) {
      const t = it?.item ?? it?.track;
      const track = asTrack(t);
      items.push({ sid: track?.id ?? '', uri: String(t?.uri ?? ''), local: Boolean(it?.is_local), track, addedAt: it?.added_at ?? '' });
    }
    if (!page.next || !page.items.length) break;
    offset += page.items.length;
  }
  if (Number.isFinite(total) && items.length !== total) {
    throw Object.assign(new HttpError(502, `Spotify listed ${items.length} of the ${total} tracks of a playlist`), { spotify: { status: 200, path: '/playlists/{id}/items', shape: true } });
  }
  return items;
}

/** A playlist's name, description, owner and version: { id, name, description, public, owner, snapshot } */
export async function playlistInfo(accessToken, id) {
  const p = await api(accessToken, `/playlists/${encodeURIComponent(id)}`);
  if (!p?.id) throw shapeError('/playlists/{id}', 'id');
  return { id: p.id, name: String(p.name ?? ''), description: decodeEntities(p.description), public: p.public !== false, owner: p.owner?.id ?? '', snapshot: p.snapshot_id ?? '' };
}

/** Makes a playlist of yours. → { id, snapshot } */
export async function createPlaylist(accessToken, { name, description = '', isPublic = false }) {
  const p = await api(accessToken, '/me/playlists', { method: 'POST', body: { name, description, public: isPublic, collaborative: false } });
  if (!p?.id) throw shapeError('/me/playlists', 'id');
  return { id: p.id, snapshot: p.snapshot_id ?? '' };
}

/** Adds tracks (up to 100) at `position` (the end without one). → the new snapshot */
export async function addItems(accessToken, id, uris, position = null) {
  const r = await api(accessToken, `/playlists/${encodeURIComponent(id)}/items`, { method: 'POST', body: { uris, ...(position == null ? {} : { position }) } });
  return r?.snapshot_id ?? '';
}

/** Removes tracks (up to 100; every copy of each). → the new snapshot */
export async function removeItems(accessToken, id, uris, snapshot = '') {
  const r = await api(accessToken, `/playlists/${encodeURIComponent(id)}/items`, {
    method: 'DELETE',
    body: { items: uris.map((uri) => ({ uri })), ...(snapshot ? { snapshot_id: snapshot } : {}) },
  });
  return r?.snapshot_id ?? '';
}

/** Replaces a playlist's tracks with these (up to 100: add the rest after). → the new snapshot */
export async function replaceItems(accessToken, id, uris) {
  const r = await api(accessToken, `/playlists/${encodeURIComponent(id)}/items`, { method: 'PUT', body: { uris } });
  return r?.snapshot_id ?? '';
}

/** Changes a playlist's name, description or whether it's public (yours only). */
export async function changePlaylist(accessToken, id, details) {
  await api(accessToken, `/playlists/${encodeURIComponent(id)}`, { method: 'PUT', body: details });
}
