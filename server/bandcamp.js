/**
 * Bandcamp search for the in-page "Find on Bandcamp" window. Bandcamp's search page sits behind a
 * bot check, so this uses the JSON endpoint its own search box calls (tracks only, no key needed).
 */
import { norm } from './spotify.js';
import { coreTitle } from './files.js';
import { HttpError } from './util.js';
import { limitError, limitLeft, noteLimit, retryAfter, whenReady } from './limits.js';

const ENDPOINT = 'https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic';
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'Content-Type': 'application/json',
  Accept: 'application/json',
};

/** Words that mark another version of a song (unless the track's own title has them too). */
const VARIANTS = ['live', 'remix', 'rmx', 'edit', 'acoustic', 'instrumental', 'demo', 'karaoke', 'cover', 'acapella', 'reprise', 'unplugged', 'bootleg', 'mashup'];

async function query(text, maxWait = 0) {
  // Told to slow down: wait (up to `maxWait`) and try again; otherwise the 429 goes to the caller.
  for (let attempt = 0; ; attempt++) {
    await whenReady('bandcamp', maxWait);
    try {
      return await queryOnce(text);
    } catch (err) {
      if (err.status !== 429 || attempt >= 2) throw err;
    }
  }
}

async function queryOnce(text) {
  let res;
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ search_text: text, search_filter: 't', full_page: true, fan_id: null }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new HttpError(502, 'Couldn’t reach Bandcamp');
  }
  if (res.status === 429) {
    noteLimit('bandcamp', retryAfter(res, 60_000));
    throw limitError('bandcamp', limitLeft('bandcamp'));
  }
  if (!res.ok) throw new HttpError(502, `Bandcamp search returned ${res.status}`);
  const data = await res.json().catch(() => null);
  return (data?.auto?.results ?? [])
    .filter((r) => r.type === 't' && r.item_url_path)
    .map((r) => ({
      id: String(r.id),
      title: String(r.name ?? '').trim(),
      artist: String(r.band_name ?? '').trim(),
      album: String(r.album_name ?? '').trim(),
      url: String(r.item_url_path).split('?')[0],
      // Cover art lives at a<art_id> (the `img` field points at a non-existent image).
      thumb: r.art_id ? `https://f4.bcbits.com/img/a${r.art_id}_3.jpg` : r.img || '',
    }));
}

/** Track results for `q` (up to 20). With a track, a looser title-only search fills in. */
export async function searchBandcamp(q, track = null, { maxWait = 0 } = {}) {
  const results = await query(q, maxWait);
  if (track?.title && results.length < 5) {
    const seen = new Set(results.map((r) => r.id));
    for (const r of await query(coreTitle(track.title), maxWait).catch(() => [])) if (!seen.has(r.id)) results.push(r);
  }
  return results.slice(0, 20);
}

/** How well a result fits a track (higher is better). */
function score(r, track) {
  const want = norm(coreTitle(track.title));
  const artist = norm(track.artist);
  const name = norm(r.title);
  // Uploads are often titled "Artist - Song".
  const bare = norm(r.title.replace(/^.+?\s[-–—]\s/, ''));
  let s = 0;
  if (name === want || bare === want) s += 3;
  else if (want && (name.includes(want) || want.includes(bare))) s += 1.5;
  if (artist) {
    const band = norm(r.artist);
    if (band === artist) s += 2.5;
    else if (band.includes(artist) || artist.includes(band) || name.startsWith(`${artist} `)) s += 1.25;
  }
  if (track.album && norm(r.album) === norm(track.album)) s += 0.75;
  const mine = new Set(norm(track.title).split(' '));
  const theirs = name.split(' ');
  if (VARIANTS.some((v) => theirs.includes(v) !== mine.has(v))) s -= 2;
  return s;
}

/** Results best-first for a track. */
export function rankBandcamp(results, track) {
  return results
    .map((r, i) => ({ r, s: score(r, track), i }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.r);
}

/** The best result for a track, or null if none looks like the same song by the same artist. */
export function pickBandcamp(results, track) {
  let best = null;
  let top = -Infinity;
  for (const r of results) {
    const s = score(r, track);
    if (s > top) [best, top] = [r, s];
  }
  return top >= 4.5 ? best : null;
}
