<script>
  import { untrack } from 'svelte';
  import { fmtTime } from '../lib/util.js';
  import { shape } from '../lib/waveform.svelte.js';

  /**
   * The seek bar (the player bar's, and the full-screen player's). It glides while playing (the
   * engines report the position every quarter second to every second: in between, it's carried
   * on at playing speed), grows under the pointer with a preview of where a click would go and
   * that time in a bubble, and follows a drag (or a finger) with the time it would jump to.
   * Keys: ←/→ 5 s, PageUp/PageDown 30 s, Home/End.
   *
   * It takes the track's colour (`hue`, as its artwork's placeholder and the full-screen player
   * have it), glows at the point it's at (a slow pulse while playing), has a sheen running along
   * it while playing, shows how far in the track has loaded (`loaded`, seconds), and a ripple where
   * you click or tap.
   *
   * Under the pointer (or a drag), it opens up into the track's waveform (`wave`: { peaks, real },
   * see waveform.svelte.js; `onwant` when it's about to show); the full-screen player's always
   * shows it.
   *
   * time, duration: seconds; playing: moving on now; onseek(seconds); scrub (bindable): the time
   * being dragged to, or null; size: 'md' (the bar) or 'lg' (the full-screen player).
   *
   * grab: 'bar' (anywhere on it) or 'knob' (the phone's mini player: only its dot takes a finger,
   * through a bigger invisible handle around it; a tap anywhere else is for what's under it). flat:
   * never the waveform.
   */
  let {
    time = 0,
    duration = 0,
    loaded = 0,
    hue = null,
    wave = null,
    onwant,
    playing = false,
    onseek,
    scrub = $bindable(null),
    size = 'md',
    label = 'Seek',
    grab = 'bar',
    flat = false,
  } = $props();

  let el = $state();
  let rail = $state();
  let hover = $state(null); // 0–1 under a mouse pointer, or null
  let dragId = null;
  // (grab="knob": the dot moves from where it was, by as much as the finger does, rather than jumping
  // to under the finger; and a tap on it, without a move, seeks nowhere.)
  let grabOffset = 0;
  let grabX = 0;
  let grabMoved = false;

  // ── Gliding between position reports ───────────────────────────────────
  let base = { t: 0, at: 0 };
  let glide = $state(0);
  $effect(() => {
    base = { t: time, at: performance.now() };
    glide = time;
  });
  $effect(() => {
    if (!playing || scrub != null || !duration) return;
    // Moved as often as the fill moves a whole device pixel, not on every frame: a 3-minute track
    // on a phone's bar is a couple of moves a second rather than 60–120 (the screen and the battery
    // rest in between). At least twice a second, for the time shown; on the next frame, so not
    // while the page is hidden.
    const px = Math.max(1, (rail?.clientWidth || 300) * (window.devicePixelRatio || 1));
    const every = Math.min(500, Math.max(16, (duration * 1000) / px));
    let timer = 0;
    let frame = 0;
    const step = () => {
      // (Never more than a second and a bit past the last report: a stall shouldn't run away.)
      const ahead = Math.min((performance.now() - base.at) / 1000, 1.25);
      glide = Math.min(duration, base.t + ahead);
      timer = setTimeout(() => (frame = requestAnimationFrame(step)), every);
    };
    frame = requestAnimationFrame(step);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  });

  const shown = $derived(scrub ?? (playing ? glide : time));
  const frac = $derived(duration > 0 ? Math.min(1, Math.max(0, shown / duration)) : 0);
  const tipAt = $derived(scrub != null ? frac : hover);
  const disabled = $derived(!(duration > 0));
  const loadedFrac = $derived(duration > 0 ? Math.min(1, Math.max(0, loaded / duration)) : 0);

  // A new track's colour fades in the short way round the colour wheel (350° → 10°: through red,
  // not through every other colour): the same hue, plus or minus whole turns.
  let tint = $state(null);
  $effect(() => {
    const h = hue ?? 252;
    const was = untrack(() => tint);
    tint = was == null ? h : h + 360 * Math.round((was - h) / 360);
  });

  // ── The waveform: bars of loudness, as a mask over the bar's own layers ──
  // (As many bars as fit, about one every 2.8 px: ~180–220 on a desktop, ~120 on a phone.)
  let width = $state(0);
  const count = $derived(width ? Math.max(48, Math.min(245, Math.round(width / 2.8))) : 140);
  const mask = $derived.by(() => {
    if (flat || !wave?.peaks?.length) return null;
    const bars = shape(wave.peaks, count);
    const n = bars.length;
    let d = '';
    for (let i = 0; i < n; i++) {
      const h = Math.max(3, bars[i] * 100);
      d += `M${(i + 0.19).toFixed(2)} ${((100 - h) / 2).toFixed(1)}h0.62v${h.toFixed(1)}h-0.62z`;
    }
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${n} 100' preserveAspectRatio='none'><path d='${d}'/></svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  });
  const waving = $derived(Boolean(mask) && !disabled && (size === 'lg' || hover != null || scrub != null));
  let wanted = false;
  $effect(() => {
    void wave;
    wanted = false; // (a new track: ask again)
  });
  function onpointerenter() {
    if (!wanted && !disabled) {
      wanted = true;
      onwant?.();
    }
  }

  // A ring spreading from where you click or tap.
  let ripples = $state([]);
  let rippleId = 0;
  function ripple(f) {
    const id = ++rippleId;
    ripples = [...ripples, { id, f }];
    setTimeout(() => (ripples = ripples.filter((r) => r.id !== id)), 650);
  }

  const at = (e) => {
    const r = rail.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  };
  const knob = $derived(grab === 'knob');
  const to01 = (f) => Math.min(1, Math.max(0, f));
  function onpointerdown(e) {
    if (disabled || e.button > 0) return;
    e.preventDefault();
    if (e.pointerType === 'mouse') el.focus({ preventScroll: true }); // (then the keys work; not for a finger)
    el.setPointerCapture(e.pointerId);
    dragId = e.pointerId;
    grabOffset = knob ? at(e) - frac : 0;
    grabX = e.clientX;
    grabMoved = false;
    scrub = to01(at(e) - grabOffset) * duration;
  }
  function onpointermove(e) {
    if (e.pointerId === dragId) {
      if (Math.abs(e.clientX - grabX) > 3) grabMoved = true;
      scrub = to01(at(e) - grabOffset) * duration;
    } else if (e.pointerType === 'mouse' && !disabled) hover = at(e);
  }
  function onpointerup(e) {
    if (e.pointerId !== dragId) return;
    dragId = null;
    const to = scrub;
    scrub = null;
    if (knob && !grabMoved) return; // (a tap on the dot: nowhere to go)
    if (to != null) {
      ripple(to / duration);
      onseek?.(to);
    }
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
  bind:clientWidth={width}
  class={['seek', size, { dragging: scrub != null, hovering: hover != null, playing: playing && scrub == null, waving, disabled, knob: grab === 'knob' }]}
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
  style:--l={loadedFrac}
  style:--seek-h={tint ?? hue ?? 252}
  {onpointerdown}
  {onpointermove}
  {onpointerup}
  {onpointercancel}
  {onpointerenter}
  onpointerleave={() => (hover = null)}
  {onkeydown}
>
  <div class="rail" bind:this={rail}>
    {#if loadedFrac > frac}<div class="loaded"></div>{/if}
    {#if hover != null}<div class="ahead"></div>{/if}
    <div class="fill"></div>
  </div>
  {#if mask}
    <div class={['wave', { real: wave?.real }]} style:--mask={mask} aria-hidden="true">
      <div class="w-loaded"></div>
      {#if hover != null}<div class="w-ahead"></div>{/if}
      <div class="w-fill"></div>
    </div>
  {/if}
  {#if !disabled}<div class="glow" aria-hidden="true"></div>{/if}
  {#each ripples as r (r.id)}<span class="ripple" style:--x={r.f} aria-hidden="true"></span>{/each}
  <div class="thumb"></div>
  {#if tipAt != null}
    <div class="tip" style:--x={tipAt}>{fmtTime(tipAt * duration)}</div>
  {/if}
</div>

<style>
  /* (Registered, so a new track's colour fades in rather than jumps.) */
  @property --seek-h {
    syntax: '<number>';
    inherits: true;
    initial-value: 252; /* (any number: hsl() takes it round the wheel) */
  }
  .seek {
    --rail: 4px;
    --thumb: 12px;
    --c1: hsl(calc(var(--seek-h) - 18) 82% 56%);
    --c2: hsl(var(--seek-h) 88% 66%);
    --c3: hsl(calc(var(--seek-h) + 22) 100% 84%);
    --glow: hsl(var(--seek-h) 92% 66%);
    transition: --seek-h 0.9s ease;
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
  /* (A little more to hover over than the bar: the waveform is taller.) */
  .seek::before {
    content: '';
    position: absolute;
    inset: -4px 0;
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
  /* How far in the track has loaded */
  .loaded {
    position: absolute;
    inset: 0 auto 0 0;
    width: calc(var(--l) * 100%);
    border-radius: inherit;
    background: rgb(255 255 255 / 0.1);
    transition: width 0.4s ease;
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
    overflow: hidden;
    border-radius: inherit;
    background: linear-gradient(90deg, var(--c1), var(--c2) 55%, var(--c3));
    box-shadow: 0 0 6px color-mix(in srgb, var(--glow) 22%, transparent);
    transition: filter 0.4s;
  }
  .seek:not(.playing):not(.dragging) .fill {
    filter: saturate(0.55) brightness(0.9); /* (paused: calmer) */
  }
  .seek.hovering .fill,
  .seek.dragging .fill {
    box-shadow: 0 0 8px color-mix(in srgb, var(--glow) 35%, transparent);
  }
  /* While playing: a sheen running along it */
  .seek.playing .fill::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, transparent, rgb(255 255 255 / 0.32), transparent) no-repeat;
    background-size: 56px 100%;
    animation: sheen 2.6s ease-in-out infinite;
  }
  @keyframes sheen {
    from {
      background-position: -56px 0;
    }
    to {
      background-position: calc(100% + 56px) 0;
    }
  }
  /* A glow where it's at: pulsing slowly while playing */
  .glow {
    position: absolute;
    top: 50%;
    left: calc(var(--f) * 100%);
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: radial-gradient(circle, color-mix(in srgb, var(--c3) 70%, transparent), color-mix(in srgb, var(--glow) 18%, transparent) 40%, transparent 70%);
    opacity: 0.2;
    pointer-events: none;
    transform: translate(-50%, -50%);
    transition: opacity 0.3s;
  }
  .seek.playing .glow {
    opacity: 0.5;
    animation: pulse 2.2s ease-in-out infinite;
  }
  .seek.waving .glow {
    opacity: 0;
    animation: none;
  }
  @keyframes pulse {
    50% {
      transform: translate(-50%, -50%) scale(1.15);
      opacity: 0.32;
    }
  }
  /* The waveform: the bar's layers again, tall, cut into bars by the mask; it opens up from the
     line (and the line fades) under the pointer. */
  .wave {
    position: absolute;
    top: 50%;
    right: 0;
    left: 0;
    height: 4px;
    background: rgb(255 255 255 / 0.3);
    opacity: 0;
    pointer-events: none;
    transform: translateY(-50%);
    /* (Its height grows, rather than a scale: drawn on every frame, it can't be left half-open.) */
    transition:
      height 0.28s cubic-bezier(0.2, 0.9, 0.3, 1.15),
      opacity 0.18s;
    -webkit-mask: var(--mask) 0 0 / 100% 100% no-repeat;
    mask: var(--mask) 0 0 / 100% 100% no-repeat;
  }
  .seek.waving .wave {
    height: var(--wave-h, 26px);
    opacity: 1;
  }
  .rail {
    transition:
      height 0.15s ease,
      opacity 0.18s;
  }
  .seek.waving .rail {
    opacity: 0;
  }
  .w-loaded,
  .w-ahead,
  .w-fill {
    position: absolute;
    inset: 0 auto 0 0;
  }
  .w-loaded {
    width: calc(var(--l) * 100%);
    background: rgb(255 255 255 / 0.12);
  }
  .w-ahead {
    width: calc(var(--h) * 100%);
    background: rgb(255 255 255 / 0.3);
  }
  .w-fill {
    width: calc(var(--f) * 100%);
    background: linear-gradient(90deg, var(--c1), var(--c2) 55%, var(--c3));
  }
  .seek:not(.playing):not(.dragging) .w-fill {
    filter: saturate(0.55) brightness(0.9);
  }
  /* (Waving, the knob gives way to a thin line where it's at, on the bar's own width.) */
  .seek.waving.md .thumb {
    width: 2px;
    height: calc(var(--wave-h, 26px) + 4px);
    border-radius: 1px;
    box-shadow: 0 0 6px rgb(0 0 0 / 0.6);
    transform: translate(-50%, -50%) scale(1);
  }
  /* A ring where you clicked */
  .ripple {
    position: absolute;
    top: 50%;
    left: calc(var(--x) * 100%);
    width: 22px;
    height: 22px;
    border: 2px solid var(--c3);
    border-radius: 50%;
    pointer-events: none;
    transform: translate(-50%, -50%) scale(0.3);
    animation: ripple 0.6s ease-out forwards;
  }
  @keyframes ripple {
    to {
      transform: translate(-50%, -50%) scale(2.4);
      opacity: 0;
    }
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
      0 0 0 4px color-mix(in srgb, var(--glow) 30%, transparent),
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
      0 0 0 5px color-mix(in srgb, var(--glow) 30%, transparent),
      0 0 10px color-mix(in srgb, var(--glow) 40%, transparent);
  }
  .seek:focus-visible .thumb {
    box-shadow:
      0 0 0 3px var(--c2),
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

  /* Only the knob takes a finger (the phone's mini player): it's always there, with a handle bigger
     than itself; the rest of the bar lets presses through to what's under it. */
  .seek.knob {
    pointer-events: none;
  }
  .seek.knob::before {
    display: none;
  }
  .seek.knob .thumb {
    left: clamp(6px, calc(var(--f) * 100%), calc(100% - 6px)); /* (never half off the screen) */
    pointer-events: auto;
    transform: translate(-50%, -50%) scale(1);
    box-shadow:
      0 0 0 3px color-mix(in srgb, var(--glow) 28%, transparent),
      0 1px 4px rgb(0 0 0 / 0.5);
  }
  /* (A finger-sized handle; wide enough to take from a thumb's width in, past a phone's own edge
     gestures, when the dot is at either end.) */
  .seek.knob .thumb::before {
    content: '';
    position: absolute;
    inset: -16px -30px;
    border-radius: 50%;
  }
  .seek.knob.dragging .thumb {
    transform: translate(-50%, -50%) scale(1.5);
  }
  .seek.knob.disabled .thumb {
    pointer-events: none;
  }

  /* The full-screen player's: bigger, and its knob always there (a finger needs to see it). */
  .lg {
    --rail: 5px;
    --thumb: 15px;
    --wave-h: 44px;
    height: 50px;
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
  /* (In the player bar, the buttons sit just above the waveform: the time shows on it instead.) */
  .seek.waving.md .tip {
    top: 50%;
    bottom: auto;
    transform: translate(-50%, -50%);
  }
  .seek.waving.md .tip::after {
    display: none;
  }
  .lg .glow {
    width: 34px;
    height: 34px;
  }
  .lg .tip {
    bottom: calc(100% + 10px);
    padding: 5px 10px;
    font-size: 13px;
  }
  @media (prefers-reduced-motion: reduce) {
    .seek,
    .rail,
    .thumb,
    .loaded,
    .wave {
      transition: none;
    }
    .seek.playing .fill::after,
    .seek.playing .glow,
    .ripple {
      animation: none;
    }
    .ripple {
      display: none;
    }
  }
</style>
