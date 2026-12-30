/**
 * Fuzzy finding for the track list. Each word typed has to turn up in the title, artist, album or
 * a playlist name: as typed ("love"), as the starts of words ("rhcp" → Red Hot Chili Peppers), as
 * its letters in order, close together ("dglv" → Digital Love), or with a typo in a word of 5+
 * letters ("beyonse"). Case and accents don't count. → { score, hits } (higher is better; hits:
 * field → matched indexes)
 */

const FIELDS = [
  ['title', 1],
  ['artist', 0.95],
  ['album', 0.8],
  ['listNames', 0.6], // the playlists it's in
];

// Each character folded on its own, so indexes in the folded text are indexes in the original
// (for highlighting): "Beyoncé" → "beyonce".
const folded = new Map();
export function fold(s) {
  s = String(s ?? '');
  let out = folded.get(s);
  if (out !== undefined) return out;
  out = '';
  for (let i = 0; i < s.length; i++) {
    const n = s[i].normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
    out += n.length ? n[0] : s[i];
  }
  if (folded.size > 50_000) folded.clear();
  folded.set(s, out);
  return out;
}

// The words of a folded text with where they start, kept like fold()'s results.
const wordLists = new Map();
function wordsOf(f) {
  let out = wordLists.get(f);
  if (!out) {
    out = [...f.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => [m[0], m.index]);
    if (wordLists.size > 50_000) wordLists.clear();
    wordLists.set(f, out);
  }
  return out;
}

// Where each folded text's words start (a flag per character), kept like fold()'s results: asking a
// regex about every character on every keystroke adds up over thousands of tracks.
const startLists = new Map();
function startsOf(f) {
  let out = startLists.get(f);
  if (!out) {
    out = new Uint8Array(f.length);
    for (const [, at] of wordsOf(f)) out[at] = 1;
    if (startLists.size > 50_000) startLists.clear();
    startLists.set(f, out);
  }
  return out;
}

// (Bounded: gives up, returning max + 1, once every path costs more than `max`; reuses its rows.)
let rowA = new Int32Array(64);
let rowB = new Int32Array(64);
function distance(a, b, max = Infinity) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  if (rowA.length <= b.length) ((rowA = new Int32Array(b.length + 1)), (rowB = new Int32Array(b.length + 1)));
  let prev = rowA;
  let row = rowB;
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    row[0] = i;
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row[j] = v;
      if (v < low) low = v;
    }
    if (low > max) return max + 1;
    [prev, row] = [row, prev];
  }
  return prev[b.length];
}

const range = (from, n) => Array.from({ length: n }, (_, k) => from + k);

/** How well the word `w` matches the folded text `f`: { score, hits } or null. */
function matchIn(w, f, starts = startsOf(f)) {
  const wordStart = (_, i) => starts[i] === 1;
  // As typed (best at the start of a word).
  const at = f.indexOf(w);
  if (at >= 0) {
    let i = at;
    while (i >= 0 && !wordStart(f, i)) i = f.indexOf(w, i + 1);
    const start = i >= 0 ? i : at;
    return { score: (i >= 0 ? 100 : 80) + (f.length === w.length ? 10 : 0), hits: range(start, w.length) };
  }
  if (w.length < 2) return null;
  // The starts of words, in order ("rhcp").
  {
    const hits = [];
    for (let i = 0; i < f.length && hits.length < w.length; i++) if (wordStart(f, i) && f[i] === w[hits.length]) hits.push(i);
    if (hits.length === w.length) return { score: 70, hits };
  }
  // Its letters in order, close together ("dglv"): the most compact of a few starting points.
  let best = null;
  for (let s = f.indexOf(w[0]), tries = 0; s >= 0 && tries < 12; s = f.indexOf(w[0], s + 1), tries++) {
    const hits = [s];
    for (let i = s + 1; i < f.length && hits.length < w.length; i++) if (f[i] === w[hits.length]) hits.push(i);
    if (hits.length < w.length) break; // later starts won't fit either
    const span = hits.at(-1) - s + 1;
    if (span > w.length * 2 + 3) continue; // too spread out to mean anything
    const onStarts = hits.filter((i) => wordStart(f, i)).length;
    const score = 60 - (span - w.length) * 3 + onStarts * 3;
    if (!best || score > best.score) best = { score, hits };
  }
  if (best) return best;
  // A typo: one wrong, missing or extra letter (two in long words), against whole words or their
  // starts. Not for short words: "love" would find "live", "lose" and "move".
  if (w.length >= 5) {
    const allowed = w.length >= 8 ? 2 : 1;
    for (const [word, at] of wordsOf(f)) {
      if (word.length < w.length - allowed) continue;
      // (Quick no: a typo rarely hits both of the first two letters.)
      if (word[0] !== w[0] && word[1] !== w[1] && word[0] !== w[1] && word[1] !== w[0]) continue;
      const d = Math.min(distance(w, word, allowed), word.length > w.length ? distance(w, word.slice(0, w.length), allowed) : Infinity);
      if (d <= allowed) return { score: 40 - d * 10, hits: range(at, word.length) };
    }
  }
  return null;
}

/** Folded words of a search ("Beyoncé  Halo" → ["beyonce", "halo"]). */
export const terms = (query) => fold(query).split(/\s+/).filter(Boolean);

/**
 * How well a track matches the search words (see terms()): { score, hits } or null (it doesn't).
 * `t.listNames`: the names of the playlists it's in.
 */
// Each track's searchable fields, folded, with their word starts: worked out once per track
// object (patchTracks makes a new object only for the tracks it changes).
const prepared = new WeakMap();
function fieldsOf(t) {
  let out = prepared.get(t);
  if (!out) {
    out = [];
    for (const [field, weight] of FIELDS) {
      const text = t[field];
      if (!text) continue;
      const f = fold(text);
      out.push({ field, weight, f, starts: startsOf(f) });
    }
    prepared.set(t, out);
  }
  return out;
}

export function fuzzyMatch(words, t) {
  let score = 0;
  const hits = {};
  const fields = fieldsOf(t);
  for (const w of words) {
    let best = null;
    for (const { field, weight, f, starts } of fields) {
      const m = matchIn(w, f, starts);
      if (m && (!best || m.score * weight > best.score)) best = { score: m.score * weight, field, hits: m.hits };
    }
    if (!best) return null;
    score += best.score;
    (hits[best.field] ??= []).push(...best.hits);
  }
  return { score, hits };
}
