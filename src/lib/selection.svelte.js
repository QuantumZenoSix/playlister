import { SvelteSet } from 'svelte/reactivity';

/**
 * Multi-select for the track list. Rows are identified by `pos` (their 1-based position in the
 * current view), so a playlist that contains the same track twice still works.
 */
class Selection {
  keys = new SvelteSet();
  anchor = null;

  get size() {
    return this.keys.size;
  }

  has = (pos) => this.keys.has(pos);

  clear() {
    this.keys.clear();
    this.anchor = null;
  }

  set(list) {
    this.keys.clear();
    for (const p of list) this.keys.add(p);
    this.anchor = list.at(-1) ?? null;
  }

  /** Click semantics like a file manager: plain = only this, Ctrl/⌘ = toggle, Shift = range. */
  click(pos, e, rows) {
    const additive = e.metaKey || e.ctrlKey;
    if (e.shiftKey && this.anchor != null) {
      const order = rows.map((r) => r.pos);
      const i = order.indexOf(this.anchor);
      const j = order.indexOf(pos);
      if (i >= 0 && j >= 0) {
        if (!additive) this.keys.clear();
        for (const p of order.slice(Math.min(i, j), Math.max(i, j) + 1)) this.keys.add(p);
        return;
      }
    }
    if (additive) {
      if (this.keys.has(pos)) this.keys.delete(pos);
      else this.keys.add(pos);
    } else {
      this.keys.clear();
      this.keys.add(pos);
    }
    this.anchor = pos;
  }

  /** Adds or removes one row (touch, while selecting). */
  toggle(pos) {
    if (this.keys.has(pos)) this.keys.delete(pos);
    else this.keys.add(pos);
    this.anchor = pos;
  }

  /** Selected rows among `visible`, in display order. */
  rows(visible) {
    return this.keys.size ? visible.filter((r) => this.keys.has(r.pos)) : [];
  }
}

export const selection = new Selection();
