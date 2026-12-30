export const toasts = $state([]);

let seq = 0;
const MAX = 3;

/**
 * Shows a toast. `action: { label, run }` adds a button (e.g. Undo) and keeps it up longer;
 * `duration` (ms) overrides how long it stays.
 */
/** kind: 'info' | 'error' | 'wait' (something is slow or paused, and why) */
export function toast(message, kind = 'info', { action = null, duration = 0 } = {}) {
  // (The same one already up: not twice. Three at most: a run of failures doesn't bury the page.)
  const key = typeof message === 'string' ? message : JSON.stringify(message);
  const same = toasts.find((t) => t.key === key && t.kind === kind);
  if (same) return same.id;
  while (toasts.length >= MAX) {
    const old = toasts.findIndex((t) => !t.action); // (one with a button, say Undo, stays longest)
    toasts.splice(old >= 0 ? old : 0, 1);
  }
  const id = ++seq;
  toasts.push({ id, message, kind, action, key });
  setTimeout(() => dismissToast(id), duration || (action ? 7000 : kind === 'error' ? 5000 : 2600));
  return id;
}

export function dismissToast(id) {
  const i = toasts.findIndex((t) => t.id === id);
  if (i >= 0) toasts.splice(i, 1);
}

const AFTER_RELOAD = 'playlister:toast-after-reload';

/** Shows a toast once the page has reloaded. */
export function toastAfterReload(message, kind = 'info') {
  try {
    sessionStorage.setItem(AFTER_RELOAD, JSON.stringify({ message, kind }));
  } catch {}
}

try {
  const saved = JSON.parse(sessionStorage.getItem(AFTER_RELOAD) ?? 'null');
  sessionStorage.removeItem(AFTER_RELOAD);
  if (saved?.message) setTimeout(() => toast(saved.message, saved.kind, { duration: 8000 }), 400);
} catch {}
