import { SvelteMap } from 'svelte/reactivity';
import { api } from './api.js';

/**
 * Artists' pictures in the page (see server/artistart.js): components ask with wantArtistPicture()
 * and read artistPicture(); the asks of one moment go to the server together.
 */

/** The first artist of a track's artist field: "A, B" and "A feat. B" → "A" ("A & B" stays: duos). */
export const mainArtist = (s) => String(s ?? '').split(/\s*[,;]\s*|\s+(?:feat\.?|ft\.?|featuring)\s+/i)[0].trim();

const keyOf = (name) => mainArtist(name).toLowerCase();
const pictures = new SvelteMap(); // key → url | null (none)
const asked = new Set();
let queue = new Map();
let timer = null;

/** The artist's picture URL, once known (null: none, or not yet). */
export const artistPicture = (name) => pictures.get(keyOf(name)) ?? null;

/** Asks for the artist's picture (once per page); `title` (one of their tracks) helps find the right one. */
export function wantArtistPicture(name, title = '') {
  const main = mainArtist(name);
  const key = main.toLowerCase();
  if (!key || asked.has(key)) return;
  asked.add(key);
  queue.set(key, { name: main, title });
  timer ??= setTimeout(send, 40);
}

async function send() {
  timer = null;
  const batch = [...queue.values()];
  queue = new Map();
  for (let i = 0; i < batch.length; i += 40) {
    const part = batch.slice(i, i + 40);
    try {
      const { art } = await api('/artists/art', { method: 'POST', body: { artists: part }, background: true });
      for (const a of part) {
        if (a.name in art) pictures.set(a.name.toLowerCase(), art[a.name]);
        else asked.delete(a.name.toLowerCase()); // (couldn't be looked up now: ask again next time it's shown)
      }
    } catch {
      for (const a of part) asked.delete(a.name.toLowerCase());
    }
  }
}
