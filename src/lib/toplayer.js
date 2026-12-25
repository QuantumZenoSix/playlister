/**
 * What stays usable while a window is open: the player, and the menus and panels it opens.
 *
 * A window (a modal <dialog>) makes everything outside it inert: it can be seen but not clicked.
 * So these move into the topmost open window while there is one (as its last children, outside
 * any form in it), and back where they were when it closes. They're position: fixed, so nothing
 * moves on screen. A window that's just opening is waited for: mid-animation its transform would
 * carry them along. (The dock's YouTube, SoundCloud and Spotify players stay put: moving an iframe reloads it.)
 *
 * Use it on a wrapper (display: contents) that Svelte never re-creates or walks past: one placed
 * directly in a component's markup, not as the first or last node of an {#if} or {#each}.
 */
const open = []; // open windows, oldest first
const followers = new Set(); // { node, mark }
let target = null; // where they are now: the topmost window, or null (where they belong)
let seq = 0;
let watching = null;

function place(f) {
  if (target) {
    if (f.node.parentNode !== target) target.append(f.node);
  } else if (f.mark.isConnected && f.mark.nextSibling !== f.node) {
    f.mark.after(f.node);
  }
}

function update() {
  const top = open.at(-1) ?? null;
  const mine = ++seq;
  const go = () => {
    if (mine !== seq || top === target) return;
    target = top;
    for (const f of followers) place(f);
  };
  if (!top) return go();
  // (Once its opening animation is over.)
  Promise.allSettled(top.getAnimations().map((a) => a.finished)).then(go);
}

function watch() {
  if (watching || typeof MutationObserver === 'undefined') return;
  watching = new MutationObserver((records) => {
    for (const r of records) {
      const d = r.target;
      if (d.tagName !== 'DIALOG') continue;
      const i = open.indexOf(d);
      if (i >= 0) open.splice(i, 1);
      if (d.open && d.matches(':modal')) open.push(d);
    }
    for (let i = open.length - 1; i >= 0; i--) if (!open[i].isConnected || !open[i].open) open.splice(i, 1);
    update();
  });
  watching.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['open'] });
}

/** Attachment: keeps `node` usable while a window is open (see above). */
export function followWindows(node) {
  const f = { node, mark: document.createComment('') };
  node.before(f.mark);
  followers.add(f);
  watch();
  if (target) place(f);
  return () => {
    followers.delete(f);
    if (f.mark.nextSibling !== node) node.remove(); // (in a window when it went: Svelte won't find it there)
    f.mark.remove();
  };
}

/** Whether `node` is in an open window right now (so Esc there should close it, not the window). */
export const inWindow = (node) => Boolean(node?.closest?.('dialog[open]'));
