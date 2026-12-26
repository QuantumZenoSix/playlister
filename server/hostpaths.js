/**
 * Paths as they are on your computer, when Playlister runs in a container. There your music is
 * mounted at /music (the folder DOCKER_MUSIC_DIR names) and the library at /data: the app sees
 * those, you know the others. Compose passes the other side in (PLAYLISTER_HOST_MUSIC,
 * PLAYLISTER_HOST_DATA, and PLAYLISTER_HOST_HOME for a ~ in them), so every path the page shows is
 * the one on your computer, and a path you type or paste is understood either way.
 *
 * Without them (not in a container, or `docker run` without them) paths are as they are, shown
 * with ~ for the home folder.
 */
import path from 'node:path';
import { tildify } from './util.js';

/** Forward slashes, ./ and // tidied ("./music/" → "music"), no slash at the end. */
const tidy = (p) => {
  const s = String(p ?? '').trim().replace(/\\/g, '/');
  return s ? trimEnd(path.posix.normalize(s)) : s;
};
function trimEnd(p) {
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}
const under = (p, dir) => p === dir || p.startsWith(dir === '/' ? '/' : `${dir}/`);

/**
 * @param {{ mounts: { inside: string, host: string }[], hostHome?: string }} options mounts: a folder
 *   as the app sees it (absolute) and as it is on the host (absolute, ~/…, or relative: "data", next
 *   to compose.yaml); hostHome: the host's home folder, for ~.
 */
export function createHostPaths({ mounts = [], hostHome = '' } = {}) {
  const home = tidy(hostHome);
  /** A host path in one form, for comparing: ~ expanded (when the host's home is known). */
  const expand = (p) => (home && (p === '~' || p.startsWith('~/')) ? home + p.slice(1) : p);
  /** …and shown: ~ for the host's home. */
  const tilde = (p) => (home && under(p, home) ? `~${p.slice(home.length)}` : p);
  const list = mounts
    .filter((m) => m?.inside && m?.host)
    .map((m) => ({ inside: tidy(path.resolve(m.inside)), host: tidy(expand(tidy(m.host))) }));

  /** The host's form of a path the app sees, or null if it isn't in a mounted folder. */
  function hostOf(p) {
    const s = tidy(p);
    for (const m of list) if (under(s, m.inside)) return tilde(m.host + s.slice(m.inside.length));
    return null;
  }

  return {
    /** Whether paths are translated at all (in a container, told the host's side). */
    active: list.length > 0,
    /** A path the app sees, as you'd know it: the host's (in a mounted folder), else with ~. */
    shown: (p) => (p == null || p === '' ? p : (hostOf(p) ?? tildify(String(p)))),
    /** Only when it's in a mounted folder (else null). */
    hostOf,
    /** A path from you (typed, pasted, or one the page was shown): the one the app can open. */
    real(p) {
      if (p == null) return p;
      const s = expand(tidy(p));
      for (const m of list) if (under(s, m.host)) return m.inside + s.slice(m.host.length);
      return String(p).trim();
    },
  };
}
