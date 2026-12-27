import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function expandHome(p) {
  if (!p) return p;
  return p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p;
}

export function tildify(p) {
  const home = os.homedir();
  return p === home || p.startsWith(home + path.sep) ? '~' + p.slice(home.length) : p;
}

export const isInside = (parent, child) =>
  child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

export const slashes = (p) => p.split(path.sep).join('/');

export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** "mtime:size" for a regular file, or null if it doesn't exist. */
export async function fileSig(file) {
  try {
    const s = await fsp.stat(file);
    return s.isFile() ? `${s.mtimeMs}:${s.size}` : null;
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
    throw err;
  }
}

/**
 * Write via a temp file + rename so readers never see a half-written file. Writes to the same file
 * go one at a time, in the order asked (the last one asked wins), each through a temp file of its
 * own: two at once never mix.
 */
const writing = new Map(); // file → the last write to it (a promise)
let tmpCount = 0;
export function writeAtomic(file, data) {
  const run = (writing.get(file) ?? Promise.resolve()).catch(() => {}).then(async () => {
    let target = file;
    try {
      target = await fsp.realpath(file); // keep symlinks intact
    } catch {}
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${++tmpCount}.tmp`);
    try {
      await fsp.writeFile(tmp, data);
      await fsp.rename(tmp, target);
    } catch (err) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw err;
    }
  });
  writing.set(file, run);
  run.then(
    () => writing.get(file) === run && writing.delete(file),
    () => writing.get(file) === run && writing.delete(file),
  );
  return run;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
