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

export { words };
