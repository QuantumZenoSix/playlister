/**
 * Spotify Sync's merge (spotifysync.js), pure: a playlist as it was last synced (`base`), as it is
 * on Spotify now (`remote`) and as it is in Playlister now (`local`) → what each side becomes, and
 * the requests that make Spotify's so.
 *
 * Tracks are compared by their Spotify ids, as multisets (a playlist can hold a song twice). Each
 * side's changes since the last sync are kept: what one side added is added to the other, what one
 * side removed is removed from the other (both added the same: once). Playlister's tracks without
 * a Spotify version (sid null) are none of Spotify's business: they stay where they are. The
 * order: Spotify's if only Spotify's changed, else Playlister's.
 *
 * Which side is the source of truth on a first sync is a choice of `base`: Spotify's list (what
 * Playlister has that Spotify hasn't was added in Playlister), Playlister's (the other way round),
 * or none (both sides' tracks, together).
 */

const counts = (xs) => {
  const m = new Map();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return m;
};

/** Whether `xs`'s order differs from `base`'s, over what they have in common. */
function reordered(base, xs) {
  const inBase = counts(base);
  const inXs = counts(xs);
  const keep = (list, other) => {
    const left = new Map(other);
    return list.filter((x) => {
      const n = left.get(x) ?? 0;
      if (n <= 0) return false;
      left.set(x, n - 1);
      return true;
    });
  };
  const a = keep(base, inXs);
  const b = keep(xs, inBase);
  return a.length !== b.length || a.some((x, i) => x !== b[i]);
}

/**
 * @param {object} p
 * @param {string[]} p.base sids, as last synced
 * @param {string[]} p.remote sids on Spotify now (its local files and episodes left out)
 * @param {{ key: string, sid: string | null }[]} p.local Playlister's entries, in order (key: the track's id)
 * @returns {{ local: ({ key: string, sid: string | null } | { key: null, sid: string })[], remote: string[],
 *   addedLocal: string[], removedLocal: number, addedRemote: number, removedRemote: number, order: 'local' | 'remote' }}
 *   local: Playlister's entries after (new ones: key null, a sid to find or make a track for);
 *   remote: Spotify's sids after
 */
export function mergeSync({ base, remote, local }) {
  const B = counts(base);
  const R = counts(remote);
  const L = counts(local.filter((e) => e.sid).map((e) => e.sid));
  const want = new Map();
  for (const sid of new Set([...B.keys(), ...R.keys(), ...L.keys()])) {
    const b = B.get(sid) ?? 0;
    const dr = (R.get(sid) ?? 0) - b;
    const dl = (L.get(sid) ?? 0) - b;
    let n;
    if (!dr) n = b + dl;
    else if (!dl) n = b + dr;
    else if (Math.sign(dr) === Math.sign(dl)) n = b + (Math.abs(dr) >= Math.abs(dl) ? dr : dl);
    else n = b + dr + dl;
    want.set(sid, Math.max(0, n));
  }

  // Playlister's side: what it has too many of goes (the last copies), what Spotify added comes in,
  // after the track before it on Spotify.
  let out = local.map((e) => ({ ...e }));
  let removedLocal = 0;
  for (const [sid, n] of want) {
    let extra = (L.get(sid) ?? 0) - n;
    for (let i = out.length - 1; i >= 0 && extra > 0; i--) {
      if (out[i].sid !== sid) continue;
      out.splice(i, 1);
      extra--;
      removedLocal++;
    }
  }
  const have = counts(out.filter((e) => e.sid).map((e) => e.sid));
  const addedLocal = [];
  for (let i = 0; i < remote.length; i++) {
    const sid = remote[i];
    if ((have.get(sid) ?? 0) >= (want.get(sid) ?? 0)) continue;
    // (After the nearest track before it on Spotify that Playlister has; first if there's none.)
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      let k = -1;
      for (let x = out.length - 1; x >= 0; x--) if (out[x].sid === remote[j]) (k = x), (x = -1);
      if (k >= 0) {
        at = k + 1;
        break;
      }
    }
    out.splice(at, 0, { key: null, sid });
    have.set(sid, (have.get(sid) ?? 0) + 1);
    addedLocal.push(sid);
  }

  // The order: Spotify's, if only it changed (Playlister's other tracks keep their places).
  const localSids = local.filter((e) => e.sid).map((e) => e.sid);
  const remoteMoved = reordered(base, remote);
  const localMoved = reordered(base, localSids);
  let order = 'local';
  if (remoteMoved && !localMoved) {
    order = 'remote';
    const left = counts(remote);
    const slots = [];
    const pool = new Map();
    out.forEach((e, i) => {
      if (!e.sid || !(left.get(e.sid) > 0)) return;
      left.set(e.sid, left.get(e.sid) - 1);
      slots.push(i);
      if (!pool.has(e.sid)) pool.set(e.sid, []);
      pool.get(e.sid).push(e);
    });
    const placed = remote.map((sid) => pool.get(sid)?.shift()).filter(Boolean);
    const moved = [...out];
    slots.forEach((slot, n) => (moved[slot] = placed[n]));
    out = moved;
  }

  const after = out.filter((e) => e.sid).map((e) => e.sid);
  const A = counts(after);
  let addedRemote = 0;
  let removedRemote = 0;
  for (const sid of new Set([...R.keys(), ...A.keys()])) {
    const d = (A.get(sid) ?? 0) - (R.get(sid) ?? 0);
    if (d > 0) addedRemote += d;
    else removedRemote -= d;
  }
  return { local: out, remote: after, addedLocal, removedLocal, addedRemote, removedRemote, order };
}

/**
 * The requests that turn Spotify's playlist (`current`: its sids, in order) into `target`:
 * removals and additions where that's enough (each track's "added" date kept), else the whole
 * list rewritten (100 at a time). A playlist with Spotify local files or episodes in it (`foreign`)
 * is never rewritten (they can't be put back): what's new is added at the end, and its order is
 * left as it is.
 * → [{ op: 'remove', sids } | { op: 'add', sids, position: number | null } | { op: 'replace', sids }]
 */
export function remoteOps(current, target, { foreign = false } = {}) {
  if (current.length === target.length && current.every((x, i) => x === target[i])) return [];
  const C = counts(current);
  const T = counts(target);
  const gone = [...C.keys()].filter((sid) => (T.get(sid) ?? 0) < C.get(sid));
  // (Removing by id removes every copy: only safe for tracks none of whose copies stay.)
  const safe = gone.every((sid) => !T.get(sid));
  const kept = current.filter((sid) => !gone.includes(sid));
  const ops = [];
  const chunk = (xs) => Array.from({ length: Math.ceil(xs.length / 100) }, (_, i) => xs.slice(i * 100, i * 100 + 100));
  if (foreign) {
    const removable = gone.filter((sid) => !T.get(sid));
    for (const part of chunk(removable)) ops.push({ op: 'remove', sids: part });
    const left = counts(current.filter((sid) => !removable.includes(sid)));
    const adds = [];
    for (const sid of target) {
      if ((left.get(sid) ?? 0) > 0) left.set(sid, left.get(sid) - 1);
      else adds.push(sid);
    }
    for (const part of chunk(adds)) ops.push({ op: 'add', sids: part, position: null });
    return ops;
  }
  // Removals, then additions where they belong: if what's left is in the target's order.
  const keptInTarget = target.filter((sid) => C.get(sid));
  const inOrder = safe && kept.length <= target.length && kept.every((sid, i) => sid === keptInTarget[i]) && kept.length === keptInTarget.length;
  if (!inOrder) {
    const parts = chunk(target);
    ops.push({ op: 'replace', sids: parts[0] ?? [] });
    for (const part of parts.slice(1)) ops.push({ op: 'add', sids: part, position: null });
    return ops;
  }
  for (const part of chunk(gone)) ops.push({ op: 'remove', sids: part });
  // Runs of new tracks, each added at its place (positions in the list as it is by then).
  let k = 0;
  let run = null;
  target.forEach((sid, i) => {
    if (k < kept.length && kept[k] === sid) {
      k++;
      run = null;
      return;
    }
    if (run && run.sids.length < 100) run.sids.push(sid);
    else ops.push((run = { op: 'add', sids: [sid], position: i }));
  });
  return ops;
}
