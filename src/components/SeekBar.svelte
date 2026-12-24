<script>
  import { fmtTime } from '../lib/util.js';

  /**
   * The seek bar (the player bar's, and the full-screen player's). It glides while playing (the
   * engines report the position every quarter second to every second: in between, it's carried
   * on at playing speed), grows under the pointer with a preview of where a click would go and
   * that time in a bubble, and follows a drag (or a finger) with the time it would jump to.
   * Keys: ←/→ 5 s, PageUp/PageDown 30 s, Home/End.
   *
   * time, duration: seconds; playing: moving on now; onseek(seconds); scrub (bindable): the time
   * being dragged to, or null; size: 'md' (the bar) or 'lg' (the full-screen player).
   */
  let { time = 0, duration = 0, playing = false, onseek, scrub = $bindable(null), size = 'md', label = 'Seek' } = $props();

  let el = $state();
  let rail = $state();
  let hover = $state(null); // 0–1 under a mouse pointer, or null
  let dragId = null;

  // ── Gliding between position reports ───────────────────────────────────
  let base = { t: 0, at: 0 };
  let glide = $state(0);
  $effect(() => {
    base = { t: time, at: performance.now() };
    glide = time;
  });
  $effect(() => {
    if (!playing || scrub != null || !duration) return;
    let frame = 0;
    const step = () => {
      // (Never more than a second and a bit past the last report: a stall shouldn't run away.)
      const ahead = Math.min((performance.now() - base.at) / 1000, 1.25);
      glide = Math.min(duration, base.t + ahead);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  });

  const shown = $derived(scrub ?? (playing ? glide : time));
  const frac = $derived(duration > 0 ? Math.min(1, Math.max(0, shown / duration)) : 0);
  const tipAt = $derived(scrub != null ? frac : hover);
  const disabled = $derived(!(duration > 0));

  const at = (e) => {
    const r = rail.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  function onpointerdown(e) {
    if (disabled || e.button > 0) return;
    e.preventDefault();
    el.focus({ preventScroll: true });
    el.setPointerCapture(e.pointerId);
    dragId = e.pointerId;
    scrub = at(e) * duration;
  }
  function onpointermove(e) {
    if (e.pointerId === dragId) scrub = at(e) * duration;
    else if (e.pointerType === 'mouse' && !disabled) hover = at(e);
  }
  function onpointerup(e) {
    if (e.pointerId !== dragId) return;
    dragId = null;
    const to = scrub;
    scrub = null;
    if (to != null) onseek?.(to);
  }
  function onpointercancel(e) {
    if (e.pointerId !== dragId) return;
    dragId = null;
    scrub = null;
  }
  function onkeydown(e) {
    if (disabled) return;
    const by = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 30, PageDown: -30 }[e.key];
    let to = null;
    if (by) to = time + by;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = duration - 1;
    if (to == null) return;
    e.preventDefault();
    e.stopPropagation(); // (not the page's own keys)
    onseek?.(Math.min(Math.max(0, to), duration));
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  bind:this={el}
  class={['seek', size, { dragging: scrub != null, hovering: hover != null, disabled }]}
  role="slider"
  tabindex={disabled ? -1 : 0}
  aria-label={label}
  aria-valuemin="0"
  aria-valuemax={Math.round(duration)}
  aria-valuenow={Math.round(shown)}
  aria-valuetext="{fmtTime(shown)} of {fmtTime(duration)}"
  aria-disabled={disabled}
  style:--f={frac}
  style:--h={hover ?? 0}
  {onpointerdown}
  {onpointermove}
  {onpointerup}
  {onpointercancel}
  onpointerleave={() => (hover = null)}
  {onkeydown}
>
  <div class="rail" bind:this={rail}>
    {#if hover != null}<div class="ahead"></div>{/if}
    <div class="fill"></div>
  </div>
  <div class="thumb"></div>
  {#if tipAt != null}
    <div class="tip" style:--x={tipAt}>{fmtTime(tipAt * duration)}</div>
  {/if}
</div>

<style>
  .seek {
    --rail: 4px;
    --thumb: 12px;
    position: relative;
    display: flex;
    align-items: center;
    flex: 1;
    min-width: 0;
    height: 18px; /* (more to grab than the rail) */
    cursor: pointer;
    touch-action: none; /* (a drag on it seeks; it doesn't scroll the page) */
    -webkit-tap-highlight-color: transparent;
  }
  .seek:focus {
    outline: none;
  }
  .seek.disabled {
    cursor: default;
    opacity: 0.5;
  }
  .rail {
    position: relative;
    width: 100%;
    height: var(--rail);
    border-radius: 99px;
    background: rgb(255 255 255 / 0.14);
    transition: height 0.15s ease;
  }
  .seek.hovering .rail,
  .seek.dragging .rail,
  .seek:focus-visible .rail {
    --rail: 6px;
  }
  /* Up to where a click would go */
  .ahead {
    position: absolute;
    inset: 0 auto 0 0;
    width: calc(var(--h) * 100%);
    border-radius: inherit;
    background: rgb(255 255 255 / 0.16);
  }
  .fill {
    position: absolute;
    inset: 0 auto 0 0;
    width: calc(var(--f) * 100%);
    border-radius: inherit;
    background: linear-gradient(90deg, #6f5cff, var(--accent) 45%, #c9b8ff);
    box-shadow: 0 0 10px rgb(139 123 255 / 0.45);
  }
  .seek.hovering .fill,
  .seek.dragging .fill {
    box-shadow: 0 0 14px rgb(139 123 255 / 0.75);
  }
  .thumb {
    position: absolute;
    top: 50%;
    left: calc(var(--f) * 100%);
    width: var(--thumb);
    height: var(--thumb);
    border-radius: 50%;
    background: #fff;
    box-shadow:
      0 0 0 4px rgb(139 123 255 / 0.28),
      0 2px 8px rgb(0 0 0 / 0.5);
    pointer-events: none;
    transform: translate(-50%, -50%) scale(0);
    transition: transform 0.15s cubic-bezier(0.3, 1.4, 0.5, 1);
  }
  .seek.hovering .thumb,
  .seek:focus-visible .thumb {
    transform: translate(-50%, -50%) scale(1);
  }
  .seek.dragging .thumb {
    transform: translate(-50%, -50%) scale(1.35);
    box-shadow:
      0 0 0 6px rgb(139 123 255 / 0.35),
      0 0 18px rgb(139 123 255 / 0.8);
  }
  .seek:focus-visible .thumb {
    box-shadow:
      0 0 0 3px var(--accent),
      0 2px 8px rgb(0 0 0 / 0.5);
  }
  /* The time under the pointer (or being dragged to) */
  .tip {
    position: absolute;
    bottom: calc(100% + 6px);
    left: clamp(22px, calc(var(--x) * 100%), calc(100% - 22px)); /* (not off the end) */
    padding: 3px 8px;
    border-radius: 7px;
    background: #f2f2f5;
    box-shadow: 0 6px 18px -4px rgb(0 0 0 / 0.6);
    color: #0b0b0e;
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    pointer-events: none;
    transform: translateX(-50%);
    white-space: nowrap;
  }
  .tip::after {
    content: '';
    position: absolute;
    top: 100%;
    left: 50%;
    border: 5px solid transparent;
    border-top-color: #f2f2f5;
    transform: translateX(-50%);
  }

  /* The full-screen player's: bigger, and its knob always there (a finger needs to see it). */
  .lg {
    --rail: 5px;
    --thumb: 15px;
    height: 30px;
  }
  .lg.dragging .rail,
  .lg:focus-visible .rail {
    --rail: 8px;
  }
  .lg .thumb {
    transform: translate(-50%, -50%) scale(1);
  }
  .lg.dragging .thumb {
    transform: translate(-50%, -50%) scale(1.45);
  }
  .lg .tip {
    bottom: calc(100% + 10px);
    padding: 5px 10px;
    font-size: 13px;
  }
  @media (prefers-reduced-motion: reduce) {
    .rail,
    .thumb {
      transition: none;
    }
  }
</style>
