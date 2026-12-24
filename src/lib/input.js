/**
 * How you're pointing: touch works differently from a mouse in places (a tap on a track plays it;
 * a click selects it), so the last press's pointer type is remembered.
 */
let last = 'mouse';
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => (last = e.pointerType || 'mouse'), { capture: true, passive: true });
}

/** The last press was a finger (or a pen). */
export const touchInput = () => last === 'touch' || last === 'pen';

/** A phone-sized screen (the layout's small breakpoint). */
export const smallScreen = () => typeof matchMedia !== 'undefined' && matchMedia('(max-width: 760px)').matches;

/** A device with a real mouse (hover + a fine pointer), where rows can be dragged. */
export const mouseDevice = typeof matchMedia !== 'undefined' && matchMedia('(hover: hover) and (pointer: fine)').matches;

/**
 * The press that closes a popup (a menu, a panel) shouldn't also act on what's under it: say,
 * play the track you tapped to get rid of a menu. Call it from that press's pointerdown: the click
 * (and double-click) it turns into is swallowed. A new press, or a moment passing, ends it.
 */
export function swallowNextClick() {
  if (typeof window === 'undefined') return;
  let armed = false; // (the pointerdown that called this is still being dispatched)
  const stop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'click') setTimeout(done, 350); // (a double-click follows its second click)
  };
  const fresh = () => (armed ? done() : (armed = true));
  const done = () => {
    window.removeEventListener('click', stop, true);
    window.removeEventListener('dblclick', stop, true);
    window.removeEventListener('pointerdown', fresh, true);
    clearTimeout(timer);
  };
  window.addEventListener('click', stop, true);
  window.addEventListener('dblclick', stop, true);
  window.addEventListener('pointerdown', fresh, true);
  // (Called during a pointerdown that's still being dispatched: that one doesn't count as new.)
  setTimeout(() => (armed = true), 0);
  const timer = setTimeout(done, 1500);
}
