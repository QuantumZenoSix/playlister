export const toasts = $state([]);

let seq = 0;

/** Shows a toast. `action: { label, run }` adds a button (e.g. Undo) and keeps it up longer. */
export function toast(message, kind = 'info', { action = null } = {}) {
  const id = ++seq;
  toasts.push({ id, message, kind, action });
  setTimeout(() => dismissToast(id), action ? 7000 : kind === 'error' ? 5000 : 2600);
}

export function dismissToast(id) {
  const i = toasts.findIndex((t) => t.id === id);
  if (i >= 0) toasts.splice(i, 1);
}
