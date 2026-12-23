/**
 * The image to load for a cover URL shown at `px` CSS pixels: Spotify serves each cover at 64, 300
 * and 640 px, Bandcamp at _3 (100 px), _9 (210 px) and up; others are used as they are.
 * → { src, srcset? }
 */
export function coverSrc(url, px) {
  if (!url) return null;
  if (px <= 48 && url.includes('ab67616d00001e02')) {
    const small = url.replace('ab67616d00001e02', 'ab67616d00004851');
    return { src: small, srcset: `${small} 1x, ${url} 2x` };
  }
  if (px <= 48 && /bcbits\.com\/img\/a\d+_\d+\.jpg$/.test(url)) return { src: url.replace(/_\d+\.jpg$/, '_3.jpg') };
  return { src: url };
}

const isThumbnail = (url) => url.includes('ytimg.com');

/**
 * A playlist's first 4 different covers, in playlist order. Album covers come first; YouTube
 * thumbnails only fill in when there aren't 4 album covers.
 */
export function playlistCovers(ids, byId) {
  const albums = [];
  const thumbs = [];
  for (const id of ids) {
    const c = byId.get(id)?.cover;
    if (!c) continue;
    const list = isThumbnail(c) ? thumbs : albums;
    if (!list.includes(c)) list.push(c);
    if (albums.length === 4) break;
  }
  return [...albums, ...thumbs].slice(0, 4);
}
