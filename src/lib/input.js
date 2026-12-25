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
 * The phone's Back button (or back gesture) closes what's open on top (a menu, the sidebar, a
 * panel) instead of leaving the page: call this when it opens, and what it returns when it closes.
 * Until then, Back calls `close` (a CloseWatcher: Chrome on Android; elsewhere Back goes back, as
 * before). Windows (<dialog>) already close with Back by themselves. Not with a mouse, where Esc
 * is handled where each thing is.
 */
export function closeOnBack(close) {
  if (mouseDevice || typeof CloseWatcher !== 'function') return () => {};
  let watcher;
  try {
    watcher = new CloseWatcher();
  } catch {
    return () => {};
  }
  watcher.addEventListener('close', () => close());
  return () => watcher.destroy();
}

/**
 * Attachment: a long press with a finger (or a pen) calls `onpress(node)`, as a right-click does
 * with a mouse (phones have no right-click, and iPhones send no event for a long press at all).
 * Moving the finger (scrolling) cancels it; lifting it afterwards doesn't also tap what's under
 * it; the browser's own long-press menu (Android's) stays away. A mouse's right-click is left to
 * the element's own oncontextmenu.
 */
export function longPress(onpress, delay = 480) {
  return (node) => {
    let p = null; // { id, x, y, timer, fired }
    let firedAt = 0;
    const fire = () => {
      if (!p || p.fired) return;
      p.fired = true;
      clearTimeout(p.timer);
      firedAt = Date.now();
      navigator.vibrate?.(8);
      swallowNextClick();
      onpress(node);
    };
    const down = (e) => {
      if (e.pointerType === 'mouse' || e.button > 0 || !e.isPrimary) return;
      clearTimeout(p?.timer);
      p = { id: e.pointerId, x: e.clientX, y: e.clientY, timer: setTimeout(fire, delay), fired: false };
    };
    const move = (e) => {
      if (p && !p.fired && e.pointerId === p.id && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) {
        clearTimeout(p.timer); // (scrolling, not pressing)
        p = null;
      }
    };
    const up = (e) => {
      if (p && e.pointerId === p.id) {
        clearTimeout(p.timer);
        p = null;
      }
    };
    // (Android turns a long press into a right-click of its own, around the same time: it opens
    // this menu once, and never the browser's.)
    const menu = (e) => {
      if (!touchInput()) return;
      e.preventDefault();
      e.stopPropagation();
      if (p) fire();
      else if (Date.now() - firedAt > 800) {
        firedAt = Date.now();
        onpress(node);
      }
    };
    node.addEventListener('pointerdown', down);
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
    node.addEventListener('contextmenu', menu);
    return () => {
      clearTimeout(p?.timer);
      node.removeEventListener('pointerdown', down);
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', up);
      node.removeEventListener('contextmenu', menu);
    };
  };
}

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
