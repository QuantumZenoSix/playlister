import { api } from './api.js';
import { store } from './store.svelte.js';

/**
 * Finds out (lazily, for the rows on screen) whether Spotify will play tracks' links here, and their
 * length and album cover. Results are saved on the server, so each link is only checked once.
 */
const asked = new Set(); // `${trackId} ${link}`: a changed link gets checked again
const queue = [];
const key = (t) => `${t.id} ${t.spotify}`;
let timer = 0;
let running = false;

/** A Spotify cover (or Bandcamp/SoundCloud one) rather than a local/YouTube stand-in. */
const hasSavedCover = (t) => /^https:\/\//.test(t?.cover ?? '') && !t.cover.includes('ytimg.com');
const unchecked = (t) => t?.spotify && (!t.spotify_status || !hasSavedCover(t));

/** Queues tracks whose Spotify link hasn't been checked yet. */
export function checkSpotify(tracks) {
  let added = false;
  for (const t of tracks) {
    if (unchecked(t) && !asked.has(key(t))) {
      asked.add(key(t));
      queue.push(t);
      added = true;
    }
  }
  if (added && !running) {
    clearTimeout(timer);
    timer = setTimeout(drain, 350);
  }
}

async function send(ids) {
  const { statuses, durations, covers } = await api('/spotify/check', { method: 'POST', body: { trackIds: ids }, background: true });
  store.patchSpotify(statuses);
  const extra = {};
  for (const [id, d] of Object.entries(durations ?? {})) if (!(Number(store.byId.get(id)?.duration) > 0)) extra[id] = { duration: d };
  for (const [id, cover] of Object.entries(covers ?? {})) if (!hasSavedCover(store.byId.get(id))) extra[id] = { ...extra[id], cover };
  store.patchTracks(extra);
  return statuses;
}

async function drain() {
  running = true;
  try {
    while (queue.length) {
      const batch = queue.splice(-20); // newest first: what's on screen now
      try {
        await send(batch.map((t) => t.id));
      } catch {
        for (const t of [...batch, ...queue.splice(0)]) asked.delete(key(t)); // try again later
        break;
      }
    }
  } finally {
    running = false;
  }
}

/** Checks one track right away (before playing it from Spotify). → its status, or '' if unknown. */
export async function spotifyStatusNow(t) {
  if (!t?.spotify || t.spotify_status) return t?.spotify_status ?? '';
  try {
    asked.add(key(t));
    return (await send([t.id]))[t.id] ?? '';
  } catch {
    asked.delete(key(t));
    return '';
  }
}
