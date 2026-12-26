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
 * Near the left edge (phones), a swipe to the right opens the sidebar even over a track (whose own
 * swipe to the right, elsewhere, queues it). (A phone's own back gesture may take the first
 * sliver of the edge: a swipe that starts a little in still works.)
 */
export const EDGE = 48;

/** Whether `el` (or an element it's in) scrolls sideways: its own swipes are its, not the page's (the source pills). */
export function inSidewaysScroller(el) {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (n.scrollWidth > n.clientWidth + 1 && /^(auto|scroll)$/.test(getComputedStyle(n).overflowX)) return true;
  }
  return false;
}

/**
 * Attachment: a finger's swipe on the element, which follows the finger. The first few pixels
 * decide which way it goes; only `dirs` count ('left', 'right', 'up', 'down', or a function
 * returning them, asked then); any other press is left alone (a tap, a scroll). While it moves,
 * `move({ dx, dy, axis })`; let go, `end({ dx, dy, axis, v, cancelled })`, v being the flick's
 * speed along the axis (px/ms; 0 if the finger stopped before lifting). `start(e)` says whether a
 * press may begin one (only near the edge, say). A swipe isn't a tap too: its click is swallowed.
 * The element needs a touch-action that leaves those directions to it (pan-y for sideways ones).
 */
export function swipe({ dirs, start = () => true, move = () => {}, end = () => {}, slop = 10 }) {
  return (node) => {
    let p = null; // { id, x, y, axis, lastX, lastY, lastT, v }
    const down = (e) => {
      if (e.pointerType === 'mouse' || !e.isPrimary || e.button > 0 || p || !start(e)) return;
      p = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: null, lastX: e.clientX, lastY: e.clientY, lastT: performance.now(), v: 0 };
    };
    const moved = (e) => {
      if (!p || e.pointerId !== p.id) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      if (!p.axis) {
        if (Math.hypot(dx, dy) < slop) return;
        const across = Math.abs(dx) > Math.abs(dy);
        const dir = across ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
        if (!(typeof dirs === 'function' ? dirs() : dirs).includes(dir)) return void (p = null);
        p.axis = across ? 'x' : 'y';
        try {
          node.setPointerCapture(e.pointerId);
        } catch {}
      }
      const now = performance.now();
      const [at, was] = p.axis === 'x' ? [e.clientX, p.lastX] : [e.clientY, p.lastY];
      p.v = 0.6 * ((at - was) / Math.max(1, now - p.lastT)) + 0.4 * p.v; // (smoothed)
      p.lastX = e.clientX;
      p.lastY = e.clientY;
      p.lastT = now;
      move({ dx, dy, axis: p.axis });
    };
    const up = (e) => {
      if (!p || e.pointerId !== p.id) return;
      const q = p;
      p = null;
      if (!q.axis) return;
      swallowNextClick();
      const held = performance.now() - q.lastT > 120; // (stopped before letting go: no flick)
      end({ dx: e.clientX - q.x, dy: e.clientY - q.y, axis: q.axis, v: held ? 0 : q.v, cancelled: e.type === 'pointercancel' });
    };
    node.addEventListener('pointerdown', down);
    node.addEventListener('pointermove', moved);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
    return () => {
      node.removeEventListener('pointerdown', down);
      node.removeEventListener('pointermove', moved);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', up);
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
