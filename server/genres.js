/**
 * Artists' genres, for suggesting which playlist a track fits (inbox.js). Spotify no longer gives
 * genres, so they come from Deezer: the genre of each of the artist's albums there, as shares
 * ({ Metal: 0.8, Rock: 0.2 }; Deezer has 27 broad genres). An artist is found by name and one of
 * their tracks (deezer.js). Learned in the background, a couple of requests per artist, and kept
 * in data/.cache/artist-genres.json (asked again after four months; "nothing found" after one).
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { TryLater, deezerArtistGenres, findDeezerArtist } from './deezer.js';
import { norm } from './spotify.js';
import { writeAtomic } from './util.js';

const FRESH_FOR = 120 * 86_400_000;
const NONE_FOR = 30 * 86_400_000;

export function createGenres(dataDir) {
  const file = path.join(dataDir, '.cache', 'artist-genres.json');
  let known = null; // norm(name) → { genres, at }
  let saveTimer = null;
  let run = null; // { total, done, promise }
  const queue = new Map(); // norm(name) → { name, titles }

  const load = async () => (known ??= await fsp.readFile(file, 'utf8').then(JSON.parse, () => ({})));
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => writeAtomic(file, JSON.stringify(known)).catch(() => {}), 2000);
  };
  const fresh = (e) => e && Date.now() - e.at < (Object.keys(e.genres).length ? FRESH_FOR : NONE_FOR);

  /** What's known now: norm(name) → genres ({} = none found). Loads the cache first. */
  async function all() {
    await load();
    return new Map(Object.entries(known).map(([k, e]) => [k, e.genres]));
  }

  /**
   * Learns the genres of these artists ([{ name, titles }]) that aren't known yet, in the
   * background (one run at a time; more can be added while it runs). → progress()
   */
  async function learn(artists) {
    await load();
    for (const a of artists) {
      const k = norm(a.name);
      if (!k || fresh(known[k]) || queue.has(k)) continue;
      queue.set(k, { name: a.name, titles: a.titles ?? [] });
    }
    if (queue.size && !run) {
      run = { total: queue.size, done: 0 };
      run.promise = work().finally(() => {
        run = null;
      });
    } else if (run) run.total = run.done + queue.size;
    return progress();
  }

  async function work() {
    while (queue.size) {
      const [k, a] = queue.entries().next().value;
      try {
        const found = await findDeezerArtist(a.name, a.titles);
        known[k] = { genres: found ? await deezerArtistGenres(found.id) : {}, at: Date.now() };
        save();
      } catch (err) {
        if (err instanceof TryLater) {
          queue.clear(); // (Deezer can't answer now: try again on a later visit)
          return;
        }
        known[k] = { genres: {}, at: Date.now() };
      }
      queue.delete(k);
      if (run) run.done++;
    }
  }

  /** { learning, done, total } while learning, else null. */
  const progress = () => (run ? { learning: true, done: run.done, total: run.total } : null);

  /** Stops learning (the dev server made a new library). */
  const stop = () => queue.clear();

  /** What's in memory dropped (a restore put the file back): read again when next needed. */
  function forget() {
    clearTimeout(saveTimer);
    known = null;
  }

  return { all, learn, progress, stop, forget };
}

/** Adds `share` × genres into `into` (a running total). */
export function addGenres(into, genres, share = 1) {
  for (const [g, w] of Object.entries(genres ?? {})) into[g] = (into[g] ?? 0) + w * share;
  return into;
}

/** How alike two genre mixes are: 0 (nothing shared) … 1 (the same mix). */
export function genreFit(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [g, w] of Object.entries(a)) {
    na += w * w;
    if (b[g]) dot += w * b[g];
  }
  for (const w of Object.values(b)) nb += w * w;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** The main genres of a mix, for showing: "Metal · Rock". */
export function genreLabel(mix, n = 2) {
  const total = Object.values(mix).reduce((s, w) => s + w, 0) || 1;
  return Object.entries(mix)
    .filter(([, w]) => w / total >= 0.15)
    .sort((x, y) => y[1] - x[1])
    .slice(0, n)
    .map(([g]) => g)
    .join(' · ');
}
