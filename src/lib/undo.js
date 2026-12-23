import { toast } from './toast.svelte.js';

/** The last undoable change (playlist edits) — offered in a toast and on Ctrl/⌘+Z. */
let last = null;

export function undoable(message, undo, { duration = 0 } = {}) {
  last = { undo, at: Date.now() };
  toast(message, 'info', { action: { label: 'Undo', run: runUndo }, duration });
}

export async function runUndo() {
  const u = last;
  last = null;
  if (!u || Date.now() - u.at > 120_000) return false;
  try {
    await u.undo();
    toast('Undone');
  } catch (err) {
    toast(err.message, 'error');
  }
  return true;
}
