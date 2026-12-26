/**
 * Runs `fn` in `ms`, but not while the page is hidden (a tab in the background, a phone's screen
 * off): then as soon as it's shown again. For polling the server about things only worth knowing
 * while you can see them (copying, background work): a hidden page doesn't keep the network (a
 * phone's radio) and the server busy. → cancel()
 */
export function later(fn, ms) {
  let gone = false;
  const onShow = () => {
    if (document.hidden) return;
    document.removeEventListener('visibilitychange', onShow);
    if (!gone) fn();
  };
  const timer = setTimeout(() => {
    if (typeof document === 'undefined' || !document.hidden) return void fn();
    document.addEventListener('visibilitychange', onShow);
  }, ms);
  return () => {
    gone = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onShow);
  };
}
