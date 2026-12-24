/**
 * Deezer's public API (no key, no account): finding an artist by name, for artist pictures
 * (artistart.js) and genres (genres.js). Requests are spaced out: Deezer allows 50 every 5 s.
 */
import { norm } from './spotify.js';
import { pace } from './limits.js';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

/** A lookup that couldn't finish now (offline, Deezer busy), as opposed to "nothing there". */
export class TryLater extends Error {}

/** GET api.deezer.com<query> → its JSON (throws TryLater when Deezer can't answer now). */
export async function deezer(query) {
  await pace('deezer', 150);
  let res;
  try {
    res = await fetch(`https://api.deezer.com${query}`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new TryLater('Couldn’t reach Deezer');
  }
  if (!res.ok) throw new TryLater(`Deezer returned ${res.status}`);
  const data = await res.json().catch(() => ({}));
  if (data.error) throw new TryLater(`Deezer: ${data.error.message ?? 'error'}`); // (e.g. "Quota limit exceeded")
  return data;
}

const quoteless = (s) => String(s ?? '').replace(/"/g, ' ').trim();

/**
 * The Deezer artist with this name: by one of their tracks (`titles`), so a common name doesn't
 * bring someone else, else an artist search with exactly one exact match. → { id, name, picture_medium } | null
 */
export async function findDeezerArtist(name, titles = []) {
  const n = norm(name);
  if (!n) return null;
  for (const title of [...new Set(titles.map(quoteless).filter(Boolean))].slice(0, 3)) {
    const d = await deezer(`/search?q=${encodeURIComponent(`artist:"${quoteless(name)}" track:"${title}"`)}&limit=10`);
    const hit = (d.data ?? []).find((x) => norm(x.artist?.name) === n);
    if (hit) return hit.artist;
  }
  const d = await deezer(`/search/artist?q=${encodeURIComponent(quoteless(name))}&limit=10`);
  const same = (d.data ?? []).filter((x) => norm(x.name) === n);
  return same.length === 1 ? same[0] : null;
}

let genreNames = null; // Deezer genre id → name
/**
 * An artist's genres, from the genre of each of their albums on Deezer: { Metal: 0.8, Rock: 0.2 }
 * (shares of their albums; {} if Deezer has none).
 */
export async function deezerArtistGenres(id) {
  genreNames ??= Object.fromEntries(((await deezer('/genre')).data ?? []).map((g) => [g.id, g.name]));
  const albums = (await deezer(`/artist/${encodeURIComponent(id)}/albums?limit=100`)).data ?? [];
  const counts = {};
  let n = 0;
  for (const a of albums) {
    const g = genreNames[a.genre_id];
    if (!g || a.genre_id <= 0 || g === 'All') continue;
    counts[g] = (counts[g] ?? 0) + 1;
    n++;
  }
  return Object.fromEntries(Object.entries(counts).map(([g, c]) => [g, Math.round((c / n) * 1000) / 1000]));
}
