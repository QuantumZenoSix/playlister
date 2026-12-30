/**
 * Cover art for local files, one per album folder: an image in the folder (cover.jpg, folder.jpg,
 * front.png…) or else the picture embedded in the audio file. Reading either over a network share
 * takes seconds, so each folder's cover is extracted once into data/.cache/art/ (and "this folder
 * has none" is remembered for a week, in case art is added later).
 */
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { parseFile } from 'music-metadata';
import { writeAtomic } from './util.js';

const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
const EXT = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const NONE_FOR = 7 * 24 * 3600_000;
const COVER_NAME = /^(cover|folder|front|album|albumart)\b/i;

export function createArtCache(dir) {
  const known = new Map(); // folder key → { file, type } | null (none)
  const noneSince = new Map(); // folder key → when "none" was found (it's looked for again a week on)
  /** What's known for a folder key: an entry, null (none, this week), or undefined (look). */
  const lookup = (key) => {
    if (known.get(key) === null && Date.now() - (noneSince.get(key) ?? 0) >= NONE_FOR) {
      known.delete(key); // (a cover may have been added since: Playlister runs for weeks)
      noneSince.delete(key);
    }
    return known.get(key);
  };
  const sources = new Map(); // folder key → an audio file in it (to extract from)
  const inFlight = new Map();
  let queue = Promise.resolve(); // one extraction at a time: each holds a file thread for seconds
  const keyOf = (folder) => crypto.createHash('sha1').update(folder).digest('hex').slice(0, 20);

  const loadAll = async () => {
    const names = await fsp.readdir(dir).catch(() => []);
    await Promise.all(
      names.map(async (name) => {
        const [key, ext] = name.split('.');
        if (ext === 'none') {
          const st = await fsp.stat(path.join(dir, name)).catch(() => null);
          if (st && Date.now() - st.mtimeMs < NONE_FOR) {
            known.set(key, null);
            noneSince.set(key, st.mtimeMs);
          }
        } else if (TYPES[ext]) known.set(key, { file: path.join(dir, name), type: TYPES[ext] });
      }),
    );
  };
  let ready = loadAll();

  async function extract(folder, audioFile, key) {
    let data = null;
    let type = '';
    const images = (await fsp.readdir(folder).catch(() => [])).filter((n) => TYPES[n.split('.').pop().toLowerCase()]);
    const pick = images.find((n) => COVER_NAME.test(n)) ?? images[0];
    if (pick) {
      data = await fsp.readFile(path.join(folder, pick)).catch(() => null);
      type = TYPES[pick.split('.').pop().toLowerCase()];
    }
    if (!data) {
      try {
        const m = await parseFile(audioFile, { skipCovers: false, duration: false, skipPostHeaders: true });
        const pics = m.common.picture ?? [];
        const pic = pics.find((p) => /front/i.test(p.type ?? '')) ?? pics[0];
        if (pic?.data?.length) [data, type] = [pic.data, pic.format];
      } catch {}
    }
    if (!data || !EXT[type]) {
      await writeAtomic(path.join(dir, `${key}.none`), '').catch(() => {});
      known.set(key, null);
      noneSince.set(key, Date.now());
      return null;
    }
    const entry = { file: path.join(dir, `${key}.${EXT[type]}`), type: TYPES[EXT[type]] };
    await writeAtomic(entry.file, data);
    known.set(key, entry);
    return entry;
  }

  return {
    ready,
    /** Read the folder again (a restore put covers back). */
    reload() {
      known.clear();
      noneSince.clear();
      ready = loadAll();
      return ready;
    },

    /** What's known about the cover for this audio file's folder: an entry, null (none) or undefined. */
    known: (audioFile) => lookup(keyOf(path.dirname(audioFile))),

    /** The folder's key (the same for every track of an album), remembering the file to extract from. */
    key(audioFile) {
      const k = keyOf(path.dirname(audioFile));
      sources.set(k, audioFile);
      return k;
    },

    /** The cover for a folder key (from key()), extracting it if needed; null if none or unknown. */
    async byKey(k) {
      await ready;
      if (lookup(k) !== undefined) return known.get(k);
      const file = sources.get(k);
      return file ? this.get(file) : null;
    },

    /** The cover for an audio file's folder ({ file, type } or null), extracting it if needed. */
    async get(audioFile) {
      await ready;
      const folder = path.dirname(audioFile);
      const key = keyOf(folder);
      if (lookup(key) !== undefined) return known.get(key);
      if (!inFlight.has(key)) {
        const job = queue.then(() => extract(folder, audioFile, key)).finally(() => inFlight.delete(key));
        queue = job.catch(() => {});
        inFlight.set(key, job);
      }
      return inFlight.get(key);
    },
  };
}
