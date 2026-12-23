import { api } from './api.js';
import { store } from './store.svelte.js';

/**
 * Finds out (lazily, for the rows on screen) whether Spotify will play tracks' links here. Results
 * are saved on the server (spotify_status), so each link is only checked once.
 */
const asked = new Set(); // `${trackId} ${link}`: a changed link gets checked again
const queue = [];
const key = (t) => `${t.id} ${t.spotify}`;
let timer = 0;
let running = false;

const unchecked = (t) => t?.spotify && !t.spotify_status;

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
  const { statuses, durations } = await api('/spotify/check', { method: 'POST', body: { trackIds: ids } });
  store.patchSpotify(statuses);
  store.patchTracks(Object.fromEntries(Object.entries(durations ?? {}).filter(([id]) => !(Number(store.byId.get(id)?.duration) > 0)).map(([id, d]) => [id, { duration: d }])));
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
  if (!unchecked(t)) return t?.spotify_status ?? '';
  try {
    asked.add(key(t));
    return (await send([t.id]))[t.id] ?? '';
  } catch {
    asked.delete(key(t));
    return '';
  }
}
