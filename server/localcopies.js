/**
 * Local copies of the music files your tracks use, for a music folder on a network share.
 *
 * Reading from a share can be slow (a second before the first bytes, a few hundred KB/s), so each
 * linked file is copied once, in the background, into data/local-copies/ and played from there:
 * instantly, with instant seeking, and even while the share is away. What's playing and coming up
 * is copied first, then the playlist you're looking at, then the rest. While a track plays from the
 * share, copying waits (playback comes first), and that track is saved as it streams, so the share
 * isn't read twice. A copy is checked against the share now and then when it's played, and copied
 * again if the file changed. Copies aren't in backups: they're made again from the share.
 *
 * Copies can be kept through a Start over ("spare": kept although no track links to them yet);
 * when a track links one of those files again, its copy is used as it is (and local auto-link
 * prefers them: they were linked before).
 *
 * Only one copier works on a data folder at a time (a lock file, refreshed while it works), each
 * writes its own temporary files, and a copy only counts if it hasn't changed since it was
 * recorded: two Playlisters on one data folder, or a dev-server reload, can't spoil a copy.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sleep, writeAtomic } from './util.js';

const run = promisify(execFile);

// Filesystems that live on another machine.
const NETWORK_FS = new Set(['cifs', 'smb3', 'smbfs', 'smb', 'smb2', 'nfs', 'nfs4', '9p', 'afs', 'ceph', 'glusterfs', 'davfs', 'webdav', 'afpfs', 'ncpfs', 'lustre']);
const NETWORK_FUSE = /^fuse\.(sshfs|rclone|s3fs|gcsfuse|smbnetfs|davfs2?|curlftpfs|goofys|mergerfs-remote)$/;
// statfs() magic numbers (Linux), for when the mount table can't be read.
const MAGIC = { ff534d42: 'cifs', fe534d42: 'smb2', '0000517b': 'smb', '00006969': 'nfs', '01021997': '9p' };
const unescape = (s) => s.replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));

/**
 * Whether `dir` is on a network share. → { remote, fs, source } (fs: the filesystem type, source:
 * where it's mounted from, e.g. //host/share); remote is false when it can't tell.
 */
export async function detectShare(dir) {
  const real = await fsp.realpath(dir).catch(() => dir);
  if (process.platform === 'win32') {
    return { remote: real.startsWith('\\\\'), fs: real.startsWith('\\\\') ? 'smb' : '', source: real.startsWith('\\\\') ? real.split('\\').slice(0, 4).join('\\') : '' };
  }
  // The mount table: the longest mount point that holds the folder (the last entry wins, so an
  // automount's real filesystem beats its placeholder).
  let mounts = [];
  if (process.platform === 'linux') {
    const text = await fsp.readFile('/proc/mounts', 'utf8').catch(() => '');
    mounts = text
      .split('\n')
      .map((l) => l.split(' '))
      .filter((p) => p.length >= 3)
      .map(([source, at, type]) => ({ source: unescape(source), at: unescape(at), type }));
  } else if (process.platform === 'darwin') {
    const { stdout } = await run('mount').catch(() => ({ stdout: '' }));
    mounts = stdout
      .split('\n')
      .map((l) => /^(.+) on (.+) \(([^,)]+)/.exec(l))
      .filter(Boolean)
      .map(([, source, at, type]) => ({ source, at, type }));
  }
  let best = null;
  for (const m of mounts) {
    const inside = real === m.at || real.startsWith(m.at.endsWith('/') ? m.at : `${m.at}/`);
    if (inside && (!best || m.at.length >= best.at.length)) best = m;
  }
  if (best && best.type !== 'autofs') {
    const remote = NETWORK_FS.has(best.type) || NETWORK_FUSE.test(best.type);
    return { remote, fs: best.type, source: remote ? best.source : '' };
  }
  const st = await fsp.statfs(real).catch(() => null);
  const type = st ? MAGIC[st.type.toString(16).padStart(8, '0')] : undefined;
  return { remote: Boolean(type), fs: type ?? best?.type ?? '', source: '' };
}

/**
 * Gentle on the share, and on this server: Node does file work on 4 threads, and a read from a
 * slow share holds one for as long as it takes (a 1 MB read at 0.2 MB/s: 5 s). So copying reads
 * small pieces (64 KB), one file at a time, sizes are looked up one at a time, and nothing is
 * copied while the music folder is being scanned. Otherwise everything else (even the page itself)
 * waits behind it.
 *
 * @param {{ dir: string, onCopied?: (key: string) => void, busy?: () => boolean }} options
 *   dir: where the copies go; onCopied: a file was copied (or its copy removed), for the page;
 *   busy: the share is busy with something else (a folder scan): wait
 */
export function createLocalCopies({ dir, onCopied = () => {}, busy = () => false }) {
  const VERSION = 2; // copies recorded by earlier versions aren't trusted (they could clash)
  const indexFile = path.join(dir, 'index.json');
  const lockFile = path.join(dir, 'copier.lock');
  const me = `${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  /** key (a track's `local` value) → { size, mtime, at, v } */
  let index = {};
  /** Temporary files a copy left behind when it was interrupted (another copier's, or an older version's). */
  async function sweep(folder = path.join(dir, 'files')) {
    for (const entry of await fsp.readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(folder, entry.name);
      if (entry.isDirectory()) await sweep(p);
      else if (/\.part$/.test(entry.name) && !entry.name.includes(me)) {
        const st = await fsp.stat(p).catch(() => null);
        if (st && Date.now() - st.mtimeMs > 60_000) await fsp.rm(p, { force: true }).catch(() => {});
      }
    }
  }

  const ready = fsp
    .readFile(indexFile, 'utf8')
    .then(JSON.parse)
    .then(async (saved) => {
      // Only copies that are really there, complete, and untouched since they were recorded count;
      // the rest are removed (and made again).
      for (const [key, e] of Object.entries(saved?.files ?? {})) {
        const st = await fsp.stat(copyPath(key)).catch(() => null);
        if (e?.v === VERSION && st?.size === e.size && st.mtimeMs <= e.at + 3000) index[key] = e;
        else if (st) await fsp.rm(copyPath(key), { force: true }).catch(() => {});
      }
    })
    .catch(() => {})
    .then(() => sweep())
    .catch(() => {});
  // (A restart leaves the copy it was making as a .part file under a minute old, which the sweep
  // above leaves alone in case another copier is writing it: looked at again once it's older.)
  setTimeout(() => sweep().catch(() => {}), 120_000).unref?.();
  // The list of copies is saved a second after a change, but at most every 20 s: during a first
  // copy, files land every few seconds, and the list is hundreds of KB. (stop() saves at once; a
  // copy the list missed after a crash is made again.)
  let saveTimer = 0;
  let savedAt = 0;
  const save = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(
      () => {
        savedAt = Date.now();
        writeAtomic(indexFile, JSON.stringify({ files: index })).catch(() => {});
      },
      Math.max(1000, 20_000 - (Date.now() - savedAt)),
    );
  };

  const state = {
    on: false, // copying for this music folder (a network share, or "always")
    paused: false, // paused by you
    share: null, // { remote, fs, source }
    wanted: new Map(), // key → absolute path of the file on the share
    sizes: new Map(), // key → bytes (once known)
    queue: [], // [{ key, priority, why? }] (why: see prioritize)
    current: null, // { key, done, size, priority, why }
    speed: 0, // bytes/s, smoothed
    error: '',
    full: false, // not enough room left on this computer
    streaming: 0, // tracks playing from the share right now
    fromShare: new Map(), // key → how many plays of it from the share are under way (for the page)
    holdUntil: 0, // copying steps aside until then (see holdFor)
    saving: new Set(), // keys being saved as they stream (one at a time each: they'd share a file)
    dropped: null, // the key of the file under way when the copies were removed: its copy stops
    working: false,
    stopped: false, // this copier was shut down (the server reloaded): it does nothing more
    other: false, // another copier (another Playlister, or one not yet shut down) is at work
  };

  /** Where `key`'s copy lives: the same Artist/Album/file layout; files outside the music folder by a hash. */
  function copyPath(key) {
    const rel = path.normalize(String(key));
    if (!path.isAbsolute(rel) && !rel.startsWith('..') && !rel.startsWith('~')) return path.join(dir, 'files', rel);
    const hash = crypto.createHash('sha1').update(String(key)).digest('hex').slice(0, 16);
    return path.join(dir, 'files', '_elsewhere', `${hash}${path.extname(rel)}`);
  }

  const has = (key) => Boolean(index[key]);

  /** The copy to play for `key`, if there is one. */
  const playable = (key) => (has(key) ? copyPath(key) : null);

  /**
   * What should be copied: { key → absolute path on the share } for every linked file. Copies of
   * files no track links to any more are removed.
   */
  async function sync(wanted, { on, share }) {
    await ready;
    if (state.stopped) return;
    state.on = on;
    state.share = share;
    state.wanted = wanted;
    for (const [key, e] of Object.entries(index)) {
      if (wanted.has(key)) {
        if (e.spare) {
          delete e.spare; // linked again: an ordinary copy now
          save();
        }
      } else if (!e.spare) {
        delete index[key];
        await fsp.rm(copyPath(key), { force: true }).catch(() => {});
        save();
      }
    }
    const queued = new Set(state.queue.map((q) => q.key));
    for (const key of wanted.keys()) if (!has(key) && !queued.has(key) && state.current?.key !== key) state.queue.push({ key, priority: 0 });
    state.queue = state.queue.filter((q) => wanted.has(q.key) && !has(q.key));
    sortQueue();
    if (on) measure(); // sizes, for "how much and how long"
    work();
  }

  const sortQueue = () => state.queue.sort((a, b) => b.priority - a.priority);

  /**
   * The music folder is being browsed or read for you (the file picker, reading a file's details):
   * copying steps aside (keeping what it has of the file under way) until `ms` after the last of it,
   * so the share answers that first.
   */
  function holdFor(ms = 20_000) {
    state.holdUntil = Math.max(state.holdUntil, Date.now() + ms);
  }
  const held = () => Date.now() < state.holdUntil;

  /**
   * Copy these first (3: playing, 2: coming up, 1: the open playlist). `why`, for the page:
   * 'playing', 'coming-up', 'playlist', 'changed' (on the share since it was copied); and
   * 'interrupted' (its copy stopped for playback from the share, or a pause: it starts again first).
   */
  function prioritize(keys, priority, why = '') {
    // (A playlist on screen is hundreds of keys, the queue thousands: looked up, not searched.)
    const queued = new Map(state.queue.map((x) => [x.key, x]));
    for (const key of keys) {
      if (!state.wanted.has(key) || has(key)) continue;
      const q = queued.get(key);
      if (q) {
        if (priority >= q.priority && why) q.why = why;
        q.priority = Math.max(q.priority, priority);
      } else if (state.current?.key !== key) {
        const added = { key, priority, why };
        state.queue.push(added);
        queued.set(key, added); // (a key given twice)
      }
    }
    sortQueue();
    work();
  }

  let measuring = false;
  const missing = new Map(); // key → when its size couldn't be found (not asked again for 10 minutes)
  async function measure() {
    if (measuring) return;
    measuring = true;
    try {
      // One at a time (see above), skipping files that weren't there a moment ago.
      for (const [key, file] of state.wanted) {
        if (state.sizes.has(key) || Date.now() - (missing.get(key) ?? 0) < 600_000) continue;
        if (has(key)) state.sizes.set(key, index[key].size);
        else {
          while (busy()) await sleep(2000);
          const st = await fsp.stat(file).catch(() => null);
          if (st) state.sizes.set(key, st.size);
          else missing.set(key, Date.now());
        }
      }
    } finally {
      measuring = false;
    }
  }

  async function roomFor(bytes) {
    await fsp.mkdir(dir, { recursive: true });
    const st = await fsp.statfs(dir).catch(() => null);
    if (!st) return true;
    const free = st.bavail * st.bsize;
    const total = st.blocks * st.bsize;
    return free - bytes > Math.max(2e9, total * 0.05); // always leave 2 GB (or 5%) free
  }

  /** Takes (or keeps) the copier lock: one copier per data folder. → whether it's ours */
  async function lock() {
    await fsp.mkdir(dir, { recursive: true });
    const held = await fsp.readFile(lockFile, 'utf8').then((t) => JSON.parse(t)).catch(() => null);
    if (held && held.id !== me && Date.now() - held.at < 30_000) return false;
    await writeAtomic(lockFile, JSON.stringify({ id: me, at: Date.now() }));
    const now = await fsp.readFile(lockFile, 'utf8').then((t) => JSON.parse(t)).catch(() => null);
    return now?.id === me;
  }
  async function unlock() {
    const held = await fsp.readFile(lockFile, 'utf8').then((t) => JSON.parse(t)).catch(() => null);
    if (held?.id === me) await fsp.rm(lockFile, { force: true }).catch(() => {});
  }

  /** Copies the queue, one file at a time, while it's on, not paused, and nothing plays from the share. */
  async function work() {
    if (state.working || state.stopped) return;
    state.working = true;
    try {
      while (state.on && !state.paused && !state.stopped && state.queue.length) {
        if (!(await lock())) {
          state.other = true; // someone else is copying: wait for them
          await sleep(10_000);
          continue;
        }
        state.other = false;
        if (state.streaming || busy() || held()) {
          await sleep(1500); // playback from the share, browsing it, or a folder scan comes first
          continue;
        }
        const next = state.queue.shift(); // (emptied meanwhile, say its file was deleted: nothing to do)
        if (!next) continue;
        const { key, priority, why } = next;
        const file = state.wanted.get(key);
        if (!file || has(key)) continue;
        const st = await fsp.stat(file).catch(() => null);
        if (!st?.isFile()) continue; // not there (the share may be away): it's tried again next time
        state.sizes.set(key, st.size);
        if (!(await roomFor(st.size))) {
          state.full = true;
          state.queue.unshift({ key, priority: 3, why });
          break;
        }
        state.full = false;
        state.current = { key, done: 0, size: st.size, priority, why };
        try {
          await copyFile(key, file, st);
          state.error = '';
        } catch (err) {
          state.error = `Couldn’t copy ${path.basename(file)}: ${err.message}`;
          state.current = null;
          await sleep(5000);
        } finally {
          state.current = null;
          if (state.dropped === key) state.dropped = null;
        }
      }
    } catch (err) {
      // (A full or read-only disk, say: noted, never a crash of the whole server. It's tried again
      // when something's next queued.)
      state.error = `Copying stopped: ${err.message}`;
    } finally {
      state.working = false;
      await unlock().catch(() => {});
    }
  }

  async function copyFile(key, file, st) {
    const to = copyPath(key);
    const part = `${to}.${me}.part`;
    await fsp.mkdir(path.dirname(to), { recursive: true });
    const started = Date.now();
    let done = 0;
    let stopped = false;
    let locked = Date.now(); // (the lock is renewed every 10 s while copying)
    let stepped = 0; // ms spent stepping aside (not counted in the speed)
    try {
      await new Promise((resolve, reject) => {
        const from = fs.createReadStream(file, { highWaterMark: 64 * 1024 });
        const out = fs.createWriteStream(part);
        let behind = false; // writing is behind: wait for it
        let aside = 0; // a timer while copying steps aside (see holdFor)
        let asideFrom = 0;
        const renew = () => {
          if (Date.now() - locked > 10_000) {
            locked = Date.now();
            lock().catch(() => {});
          }
        };
        // Something started playing from the share (or copying was paused, or the copies removed):
        // stop, carry on later.
        const mustStop = () => state.streaming || busy() || !state.on || state.paused || state.stopped || state.dropped === key;
        const halt = () => {
          stopped = true;
          clearInterval(aside);
          from.destroy();
          out.destroy();
          resolve();
        };
        from.on('data', (chunk) => {
          done += chunk.length;
          state.current.done = done;
          const secs = (Date.now() - started - stepped) / 1000;
          if (secs > 2) state.speed = done / secs;
          renew();
          if (mustStop()) return halt();
          if (!out.write(chunk)) {
            behind = true;
            from.pause();
          }
          // The music folder is being browsed (choosing a file): step aside, keeping what's copied,
          // and carry on when that's done.
          if (held() && !aside) {
            from.pause();
            asideFrom = Date.now();
            aside = setInterval(() => {
              renew();
              if (mustStop()) return halt();
              if (held()) return;
              clearInterval(aside);
              aside = 0;
              stepped += Date.now() - asideFrom;
              if (!behind) from.resume();
            }, 500);
          }
        });
        out.on('drain', () => {
          behind = false;
          if (!aside) from.resume();
        });
        from.on('end', () => out.end());
        const fail = (err) => {
          clearInterval(aside);
          reject(err);
        };
        from.on('error', fail);
        out.on('error', fail);
        out.on('finish', () => {
          clearInterval(aside);
          resolve();
        });
      });
    } catch (err) {
      await fsp.rm(part, { force: true }).catch(() => {});
      throw err;
    }
    // (Its copies removed meanwhile: this one goes too, and the file is copied again.)
    const dropped = state.dropped === key;
    if (dropped) {
      state.dropped = null;
      stopped = true;
    }
    if (stopped || done !== st.size) {
      await fsp.rm(part, { force: true }).catch(() => {});
      // (Again first, for the same reason it was copied, or as "interrupted".)
      if (stopped && !state.stopped) state.queue.unshift({ key, priority: 2, why: state.current?.why || 'interrupted' });
      return;
    }
    await fsp.rename(part, to);
    index[key] = { size: st.size, mtime: Math.round(st.mtimeMs), at: Date.now(), v: VERSION };
    save();
    onCopied(key);
  }

  /**
   * Playing `key` from the share (the whole file): copying waits meanwhile, and the bytes are
   * saved as they go by, so it needn't be read again. → { write(chunk), end(ok) } or null
   */
  function streaming(key, st, { whole }) {
    state.streaming++;
    state.fromShare.set(key, (state.fromShare.get(key) ?? 0) + 1);
    let ended = false;
    const finish = () => {
      if (ended) return;
      ended = true;
      state.streaming--;
      const n = (state.fromShare.get(key) ?? 1) - 1;
      if (n > 0) state.fromShare.set(key, n);
      else state.fromShare.delete(key);
      if (!state.streaming) work();
    };
    // (Already being saved by another read of it, say a second tab, or the waveform: that one does it.)
    if (!whole || !state.on || state.stopped || has(key) || state.current?.key === key || state.saving.has(key)) return { write() {}, end: finish };
    // (Kept to the same free-space floor as copying: playing everything once mustn't fill the disk.)
    try {
      const fsInfo = fs.statfsSync(dir);
      const free = fsInfo.bavail * fsInfo.bsize;
      if (free - st.size <= Math.max(2e9, fsInfo.blocks * fsInfo.bsize * 0.05)) {
        state.full = true;
        return { write() {}, end: finish };
      }
    } catch {}
    const to = copyPath(key);
    const part = `${to}.${me}.stream.part`;
    let out = null;
    let written = 0;
    let failed = false;
    try {
      fs.mkdirSync(path.dirname(to), { recursive: true });
    } catch {
      return { write() {}, end: finish }; // (can't save it here: it still plays)
    }
    state.saving.add(key);
    out = fs.createWriteStream(part);
    out.on('error', () => (failed = true));
    return {
      write(chunk) {
        if (failed) return;
        written += chunk.length;
        out.write(chunk);
      },
      end(ok) {
        finish();
        out.end(async () => {
          state.saving.delete(key);
          if (ok && !failed && written === st.size && !has(key) && !state.stopped) {
            await fsp.rename(part, to).catch(() => (failed = true));
            if (!failed) {
              index[key] = { size: st.size, mtime: Math.round(st.mtimeMs), at: Date.now(), v: VERSION };
              state.queue = state.queue.filter((q) => q.key !== key);
              save();
              onCopied(key);
              return;
            }
          }
          await fsp.rm(part, { force: true }).catch(() => {});
        });
      },
    };
  }

  /**
   * A copy was played: now and then (at most hourly), check it against the share, and copy it again
   * if the file there changed (re-tagged, replaced).
   */
  const checked = new Map();
  async function verify(key) {
    const e = index[key];
    const file = state.wanted.get(key);
    if (!e || !file || Date.now() - (checked.get(key) ?? 0) < 3600_000) return;
    checked.set(key, Date.now());
    const st = await fsp.stat(file).catch(() => null);
    if (!st) return; // the share is away: the copy is all there is
    if (st.size !== e.size || Math.abs(Math.round(st.mtimeMs) - e.mtime) > 2000) {
      delete index[key];
      await fsp.rm(copyPath(key), { force: true }).catch(() => {});
      save();
      onCopied(key);
      prioritize([key], 2, 'changed');
    }
  }

  /** Shuts this copier down for good (the server is reloading): what's under way stops and is redone later. */
  async function stop() {
    state.stopped = true;
    state.on = false;
    clearTimeout(saveTimer);
    await writeAtomic(indexFile, JSON.stringify({ files: index })).catch(() => {});
    await unlock().catch(() => {});
  }

  /** Start over, keeping the copies: they stay (as spares) until a track links their file again. */
  async function keepAsSpares() {
    await ready;
    for (const e of Object.values(index)) e.spare = true;
    await writeAtomic(indexFile, JSON.stringify({ files: index })).catch(() => {});
  }

  /** Removes the copies no track links to (kept through a Start over). */
  async function removeSpares() {
    for (const [key, e] of Object.entries(index)) {
      if (!e.spare) continue;
      delete index[key];
      await fsp.rm(copyPath(key), { force: true }).catch(() => {});
    }
    save();
  }

  function setPaused(paused) {
    state.paused = paused;
    if (!paused) work();
  }

  /** Removes every copy (they're made again while copying is on). */
  async function removeAll() {
    // (The file under way stops, and goes back in the queue itself.)
    if (state.current) state.dropped = state.current.key;
    const keys = Object.keys(index);
    index = {};
    await fsp.rm(path.join(dir, 'files'), { recursive: true, force: true }).catch(() => {});
    await writeAtomic(indexFile, JSON.stringify({ files: {} })).catch(() => {});
    for (const key of keys) onCopied(key);
    for (const key of state.wanted.keys()) if (key !== state.current?.key && !state.queue.some((q) => q.key === key)) state.queue.push({ key, priority: 0 });
  }

  /**
   * For the page. `next`: how many of the files waiting to be copied to list, in the order they'll
   * be copied (copying window).
   */
  function view({ next = 0 } = {}) {
    const keys = [...state.wanted.keys()];
    const copied = keys.filter(has).length;
    let bytes = 0;
    let bytesCopied = 0;
    let unknown = 0;
    for (const key of keys) {
      const size = has(key) ? index[key].size : state.sizes.get(key);
      if (size == null) unknown++;
      else {
        bytes += size;
        if (has(key)) bytesCopied += size;
      }
    }
    if (state.current) bytesCopied += state.current.done;
    const spare = Object.values(index).filter((e) => e.spare);
    const left = bytes - bytesCopied;
    const status = !state.on
      ? 'off'
      : copied === keys.length
        ? 'done'
        : state.paused
          ? 'paused'
          : state.full
            ? 'full'
            : state.streaming || state.other || held()
              ? 'waiting'
              : state.current
                ? 'copying'
                : 'idle';
    return {
      status,
      remote: Boolean(state.share?.remote),
      looked: Boolean(state.share), // whether the music folder was looked at yet (is it a share?)
      fs: state.share?.fs ?? '',
      source: state.share?.source ?? '',
      files: keys.length,
      copied,
      bytes,
      bytesCopied,
      sizesKnown: unknown === 0,
      speed: Math.round(state.speed),
      eta: state.speed > 0 && status === 'copying' ? Math.round(left / state.speed) : null,
      error: state.error,
      spares: spare.length, // kept through a Start over, not linked again yet
      sparesBytes: spare.reduce((n, e) => n + e.size, 0),
      // What's being copied (why it's early: see prioritize), what's next, and why copying might be waiting.
      current: state.current ? { key: state.current.key, done: state.current.done, size: state.current.size, why: state.current.why || '' } : null,
      queued: state.queue.length,
      ...(next > 0 ? { next: state.queue.slice(0, next).map((q) => ({ key: q.key, why: q.why || '', size: state.sizes.get(q.key) ?? null })) } : {}),
      fromShare: [...state.fromShare.keys()],
      other: state.other, // another Playlister is copying into this data folder
      scanning: busy(), // the music folder is being scanned: copying waits
      browsing: held(), // …or browsed, or a file in it read for you
    };
  }

  return { ready, sync, prioritize, holdFor, playable, has, streaming, verify, setPaused, removeAll, keepAsSpares, removeSpares, stop, view, copyPath };
}
