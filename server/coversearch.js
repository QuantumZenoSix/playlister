/**
 * Album covers found by searching, for "Choose cover…": Apple Music (iTunes search: no key needed,
 * covers up to 600 px), Spotify's album search (with your API key) and Bandcamp's. Only asked when
 * you open the cover picker. → [{ url, thumb, label, from }]
 */
import { searchBandcamp } from './bandcamp.js';
import { searchSpotifyAlbums } from './spotifyapi.js';

export async function appleCovers(query) {
  let res;
  try {
    res = await fetch(`https://itunes.apple.com/search?media=music&entity=album&limit=10&term=${encodeURIComponent(query)}`, {
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error('Couldn’t reach Apple Music');
  }
  if (!res.ok) throw new Error(`Apple Music returned ${res.status}`);
  const data = await res.json().catch(() => ({}));
  const size = (url, px) => url.replace(/\/\d+x\d+bb\.(jpg|png)$/, `/${px}x${px}bb.$1`);
  return (data.results ?? [])
    .filter((r) => r.artworkUrl100)
    .map((r) => ({
      url: size(r.artworkUrl100, 600),
      thumb: size(r.artworkUrl100, 200),
      label: [r.collectionName, r.artistName, String(r.releaseDate ?? '').slice(0, 4)].filter(Boolean).join(' · '),
      from: 'Apple Music',
    }));
}

export async function spotifyCovers(creds, query) {
  const albums = await searchSpotifyAlbums(creds, query, { maxWait: 5000 });
  return albums
    .filter((a) => a.cover)
    .map((a) => ({ url: a.cover, thumb: a.cover, label: [a.name, a.artists.join(', '), a.year].filter(Boolean).join(' · '), from: 'Spotify' }));
}

export async function bandcampCovers(query) {
  const seen = new Set();
  const out = [];
  for (const r of await searchBandcamp(query, null, { maxWait: 5000 })) {
    const m = /\/img\/a(\d+)_\d+\.jpg$/.exec(r.thumb ?? '');
    if (!m || seen.has(m[1])) continue; // (tracks of one album share its cover)
    seen.add(m[1]);
    out.push({
      url: `https://f4.bcbits.com/img/a${m[1]}_10.jpg`,
      thumb: `https://f4.bcbits.com/img/a${m[1]}_9.jpg`,
      label: [r.album || r.title, r.artist].filter(Boolean).join(' · '),
      from: 'Bandcamp',
    });
  }
  return out;
}
