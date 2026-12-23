/**
 * Small helpers for telling whether a search result is the track: title words in order, names
 * that are nearly the same, lengths that agree.
 */
import { norm } from './spotify.js';

const words = (s) => norm(s).split(' ').filter(Boolean);

/** How much of `want` (words) appears in `have` (words) in the same order, 0–1. */
export function inOrder(want, have) {
  if (!want.length) return 0;
  // Longest common subsequence of words.
  let prev = new Array(have.length + 1).fill(0);
  for (const w of want) {
    const row = [0];
    for (let j = 0; j < have.length; j++) row.push(w === have[j] ? prev[j] + 1 : Math.max(prev[j + 1], row[j]));
    prev = row;
  }
  return prev[have.length] / want.length;
}

function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row.push(Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    prev = row;
  }
  return prev[b.length];
}

/**
 * How alike two names are, 0–1: case, accents, punctuation, a leading "The" and word order don't
 * count ("Utada Hikaru" = "Hikaru Utada"); small spelling differences cost a little.
 */
export function similar(a, b) {
  const key = (s) =>
    words(s)
      .filter((w, i) => !(i === 0 && w === 'the'))
      .sort()
      .join(' ');
  const x = key(a);
  const y = key(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  return 1 - distance(x, y) / Math.max(x.length, y.length);
}

/** Lengths (seconds) that agree: within 5 s, or 3% for long tracks. */
export const sameLength = (a, b) => a > 0 && b > 0 && Math.abs(a - b) <= Math.max(5, 0.03 * a);

// "(Deluxe Edition)", "[2011 Remaster]", "(2xCD)": the same album.
const EDITION = /\s*[([][^)\]]*\b(deluxe|remaster(ed)?|edition|expanded|anniversary|bonus|version|reissue|\d+ ?x ?cd|cd ?\d+|disc ?\d+)\b[^)\]]*[)\]]/gi;
// A live recording, by its album: "Live at …", "Unplugged", "Weeze, Germany 08/19/2000".
const LIVE = /\b(live|concert|unplugged|bootleg|sessions?)\b|\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/i;
const mainArtist = (a) => norm(String(a ?? '').split(/,|;|&|\s(?:feat|ft)\.?\s/i)[0]);
const albumName = (s) => norm(String(s ?? '').replace(EDITION, ''));
const within = (small, big) => small.length > 0 && small.every((w) => big.includes(w));

/**
 * Whether two tracks in the library are the same recording (the album version and a compilation's,
 * a copy added from YouTube or a file…): the same title, lengths that agree (or the same album when
 * a length is missing), not a live album unless both are from it, and the same artist, or, credited
 * differently ("Moonchild Trio" / "John Zorn"), the same album and length.
 */
export function sameSong(a, b) {
  const title = norm(a.title);
  if (!title || title !== norm(b.title)) return false;
  const albumA = albumName(a.album);
  const albumB = albumName(b.album);
  const sameAlbum = Boolean(albumA && albumB) && (albumA === albumB || similar(albumA, albumB) >= 0.9);
  if (!sameAlbum && (LIVE.test(a.album ?? '') || LIVE.test(b.album ?? ''))) return false;
  const lengthA = Number(a.duration) || 0;
  const lengthB = Number(b.duration) || 0;
  const lengths = lengthA > 0 && lengthB > 0;
  if (lengths ? !sameLength(lengthA, lengthB) : !sameAlbum) return false;
  const x = mainArtist(a.artist);
  const y = mainArtist(b.artist);
  if (x && y && (x === y || similar(x, y) >= 0.9)) return true;
  // "MULK - PRESSTERROR" / "Mulk"
  if (x && y && (within(words(y), words(a.artist)) || within(words(x), words(b.artist)))) return true;
  return sameAlbum && lengths;
}

const core = (title) =>
  String(title ?? '')
    .replace(/\s+[-–—]\s+.*$/, '')
    .replace(/\s*[([][^)\]]*[)\]]/g, '')
    .trim() || String(title ?? '');

/**
 * Whether two copies of a track have titles that agree ("Song" / "Song - 2011 Remaster" / "song"):
 * a link shared by tracks whose titles don't (one full-album video for several songs) doesn't make
 * them the same track.
 */
export function titlesAgree(a, b) {
  const x = norm(core(a.title));
  const y = norm(core(b.title));
  return Boolean(x && y) && (x === y || similar(x, y) >= 0.8);
}

/** A track's album, for sharing its cover: main artist + album name (null without an album). */
export function albumKey(t) {
  const album = norm(t.album);
  return album ? `${mainArtist(t.artist)}|${album}` : null;
}

export { words };
