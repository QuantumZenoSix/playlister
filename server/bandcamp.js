/**
 * Bandcamp search for the in-page "Find on Bandcamp" window. Bandcamp's search page sits behind a
 * bot check, so this uses the JSON endpoint its own search box calls (tracks only, no key needed).
 */
import { norm } from './spotify.js';
import { coreTitle } from './files.js';
import { inOrder, sameLength, similar, words } from './match.js';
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

const mainArtist = (a) => String(a ?? '').split(/\s*(?:,|;|&|\sfeat\.?\s|\sft\.?\s)\s*/i)[0];

/**
 * Auto-link: sorts search results for a track into
 *   clear      the same title, credited to the same artist, the same version (not live/remix/…),
 *              and the same length when both lengths are known;
 *   veryclose  the title's words in order, the artist nearly the same, the same length;
 *   close      the artist matches and the title partly (or the album does);
 *   weak       only the title matches;
 *   none.
 * Search results don't say how long a track is: `lengthOf(url)` (its page) is asked for the best
 * result only, when the track's own length is known and it could be the one.
 * → { kind, candidates: [{ id (its link), title, sub, seconds, thumb, by }] }
 */
export async function judgeBandcamp(results, track, { lengthOf = null } = {}) {
  if (!results.length) return { kind: 'none', candidates: [] };
  const want = norm(coreTitle(track.title));
  const artist = norm(mainArtist(track.artist));
  const mine = new Set(norm(track.title).split(' '));
  const look = (r) => {
    const name = norm(r.title);
    const bare = norm(r.title.replace(/^.+?\s[-–—]\s/, '')); // ("Artist - Song" uploads)
    const theirs = name.split(' ');
    const band = norm(r.artist);
    const artistSame = Boolean(artist) && (band === artist || similar(band, artist) >= 0.9);
    return {
      r,
      s: score(r, track),
      variant: VARIANTS.some((v) => theirs.includes(v) !== mine.has(v)),
      titleSame: Boolean(want) && (name === want || bare === want),
      order: want ? Math.max(inOrder(words(want), words(name)), inOrder(words(want), words(bare))) : 0,
      artistSame,
      artistClose:
        artistSame ||
        (Boolean(artist) && Boolean(band) && (similar(band, artist) >= 0.75 || band.includes(artist) || artist.includes(band) || name.startsWith(`${artist} `))),
      albumSame: Boolean(track.album) && Boolean(r.album) && similar(r.album, track.album) >= 0.9,
    };
  };
  const ranked = results.map(look).sort((a, b) => b.s - a.s);
  const top = ranked[0];
  const length = Number(track.duration) || 0;
  let seconds = 0;
  if (lengthOf && length && (top.titleSame || top.order >= 0.8) && top.artistClose && !top.variant) {
    seconds = Number(await lengthOf(top.r.url).catch(() => 0)) || 0; // (a page gives it as text)
  }
  const same = seconds && length ? sameLength(length, seconds) : null; // null: can't tell
  const kind =
    top.titleSame && top.artistSame && !top.variant && same !== false
      ? 'clear'
      : top.order >= 0.8 && top.artistClose && !top.variant && same === true
        ? 'veryclose'
        : top.artistClose && (top.order >= 0.5 || top.albumSame)
          ? 'close'
          : top.titleSame || top.order >= 0.8
            ? 'weak'
            : 'none';
  if (kind === 'none') return { kind, candidates: [] };
  const why = (x, secs) =>
    [
      x.artistSame ? 'by the artist' : x.artistClose ? 'artist nearly the same' : 'another artist',
      x.titleSame ? 'same title' : x.order >= 0.8 ? 'title words in order' : '',
      x.albumSame ? 'same album' : '',
      x.variant ? 'different version' : '',
      secs && length ? (sameLength(length, secs) ? 'same length' : `${Math.round(Math.abs(secs - length))} s off`) : '',
    ].filter(Boolean);
  return {
    kind,
    candidates: ranked.slice(0, 4).map((x, i) => ({
      id: x.r.url,
      title: x.r.title,
      sub: [x.r.artist, x.r.album].filter(Boolean).join(' · '),
      seconds: i === 0 ? seconds : 0,
      thumb: x.r.thumb.replace(/_\d+\.jpg$/, '_9.jpg'), // (210 px)
      by: why(x, i === 0 ? seconds : 0),
    })),
  };
}
