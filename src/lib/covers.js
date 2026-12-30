/**
 * The image to load for a cover URL shown at `px` CSS pixels: Spotify serves each cover at 64, 300
 * and 640 px, Bandcamp at _3 (100 px), _9 (210 px) and up, SoundCloud at -large (100 px), -t300x300
 * and -t500x500; others are used as they are.
 * → { src, srcset? }
 */
export function coverSrc(url, px) {
  if (!url) return null;
  if (px <= 48 && url.includes('ab67616d00001e02')) {
    const small = url.replace('ab67616d00001e02', 'ab67616d00004851'); // 64 px
    return px <= 24 ? { src: small } : { src: small, srcset: `${small} 1x, ${url} 2x` };
  }
  if (px <= 48 && /bcbits\.com\/img\/a\d+_\d+\.jpg$/.test(url)) return { src: url.replace(/_\d+\.jpg$/, '_3.jpg') };
  if (px <= 48 && /sndcdn\.com\/artworks-.+-t500x500\.(jpg|png)$/.test(url)) return { src: url.replace(/-t500x500\./, '-large.') };
  return { src: url };
}

const isThumbnail = (url) => url.includes('ytimg.com');

/** The biggest version of a cover there is, for showing it large. */
export function bigCover(url) {
  if (!url) return '';
  if (/ab67616d0000(1e02|4851)/.test(url)) return url.replace(/ab67616d0000(1e02|4851)/, 'ab67616d0000b273'); // Spotify: 640 px
  if (/bcbits\.com\/img\/a\d+_\d+\.jpg$/.test(url)) return url.replace(/_\d+\.jpg$/, '_10.jpg'); // Bandcamp: 1200 px
  if (url.includes('ytimg.com')) return url.replace(/\/(mq|hq|sd)default\.jpg$/, '/hqdefault.jpg');
  if (url.includes('mzstatic.com')) return url.replace(/\/\d+x\d+bb\.(jpg|png)$/, '/1000x1000bb.$1'); // Apple Music
  return url;
}

// "(Deluxe Edition)", "[2011 Remaster]", " - Remastered 2009": still the same album.
const EDITION = /\s*[([][^)\]]*\b(deluxe|remaster(ed)?|edition|expanded|anniversary|bonus|version|reissue|mono|stereo)\b[^)\]]*[)\]]/gi;
const EDITION_SUFFIX = /\s+-\s+[^-]*\b(deluxe|remaster(ed)?|edition|expanded|anniversary|reissue)\b.*$/i;
const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Which album a track is from (its main artist + album name), or null when it has no album. */
const albums = new WeakMap();
export function albumOf(t) {
  if (albums.has(t)) return albums.get(t);
  const k = albumKey(t);
  albums.set(t, k);
  return k;
}
function albumKey(t) {
  const raw = String(t.album ?? '').trim();
  // (An album called "+" or "…" is still an album.)
  const album = plain(raw.replace(EDITION, '').replace(EDITION_SUFFIX, '')) || raw.toLowerCase();
  if (!album) return null;
  const artist = plain(String(t.artist ?? '').split(/,|&|;|\b(?:feat|ft)\.?\s/i)[0]);
  return `${artist}|${album}`;
}

/**
 * A playlist's covers for its mosaic, best first: one per album, in playlist order (album covers
 * before YouTube thumbnails), then, when there aren't 4 different albums, other images of albums
 * already shown. A few spares come along in case an image doesn't load.
 */
export function playlistCovers(ids, byId, want = 8) {
  const seenUrl = new Set();
  const seenAlbum = new Set();
  const tiers = [[], [], [], []]; // new-album covers, new-album thumbnails, repeat covers, repeat thumbnails
  for (const id of ids) {
    const t = byId.get(id);
    const url = t?.cover;
    if (!url || seenUrl.has(url)) continue;
    seenUrl.add(url);
    const album = albumOf(t);
    const repeat = album !== null && seenAlbum.has(album);
    if (album !== null) seenAlbum.add(album);
    tiers[(repeat ? 2 : 0) + (isThumbnail(url) ? 1 : 0)].push(url);
    if (tiers[0].length >= want) break; // enough different album covers
  }
  return tiers.flat().slice(0, want);
}
