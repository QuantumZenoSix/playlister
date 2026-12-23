/**
 * Ticking rows in review lists, Gmail-style: a click ticks or unticks one row; Shift-click sets
 * every row between the last one clicked and this one to the same state.
 */
export function createTicker() {
  let last = -1;
  return {
    /** `list` in view order, the clicked index, its new state, the click, and how to set a row. */
    set(list, i, on, e, apply) {
      if (e?.shiftKey && last >= 0 && last < list.length && last !== i) {
        const [a, b] = last < i ? [last, i] : [i, last];
        for (let k = a; k <= b; k++) apply(list[k], on);
      } else apply(list[i], on);
      last = i;
    },
    reset() {
      last = -1;
    },
  };
}

/** The click was on one of the row's own controls (checkbox, select, preview…), not the row. */
export const onControl = (e) => Boolean(e.target.closest('input, select, button, a, iframe, label, option'));

/** Ctrl/⌘+A outside text fields. */
export const isSelectAll = (e) =>
  (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !e.target.closest('input[type=text], input:not([type]), textarea, select');
