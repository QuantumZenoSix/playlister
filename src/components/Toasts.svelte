<script>
  import { onMount, untrack } from 'svelte';
  import { fly } from 'svelte/transition';
  import { flip } from 'svelte/animate';
  import Icon from './Icon.svelte';
  import { toasts, dismissToast } from '../lib/toast.svelte.js';
  import { player } from '../lib/player.svelte.js';
  import { selection } from '../lib/selection.svelte.js';

  // Toasts live in the top layer (a popover), so they show over an open window too: "Still
  // working on it…" while you wait in one. Each new toast, and each window that opens, brings them
  // back on top. (Over a window they can be read, not clicked: everything outside it is inert.)
  let el = $state();
  function raise() {
    if (!el?.showPopover) return;
    try {
      if (el.matches(':popover-open')) el.hidePopover();
      el.showPopover();
    } catch {}
  }
  let shown = 0;
  let hideTimer = 0;
  // (Over a window, at the top of the screen: at the bottom they'd cover its buttons.)
  let overWindow = $state(false);
  const windowOpen = () => Boolean(document.querySelector('dialog:modal'));
  $effect(() => {
    const n = toasts.length;
    clearTimeout(hideTimer);
    if (n > shown) {
      overWindow = untrack(windowOpen);
      untrack(raise);
    }
    else if (!n) hideTimer = setTimeout(() => el?.matches(':popover-open') && el.hidePopover(), 400); // (once the last one has faded)
    shown = n;
  });
  onMount(() => {
    const watch = new MutationObserver(() => {
      overWindow = windowOpen();
      if (toasts.length) raise();
    });
    watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
    return () => {
      watch.disconnect();
      clearTimeout(hideTimer);
    };
  });
</script>

<div bind:this={el} popover="manual" class={['toasts', { raised: player.currentId, 'above-bar': selection.size > 0, 'over-window': overWindow }]} aria-live="polite">
  {#each toasts as t (t.id)}
    <div
      class={['toast', { error: t.kind === 'error', wait: t.kind === 'wait' }]}
      in:fly={{ y: 14, duration: 220 }}
      out:fly={{ y: 10, duration: 180 }}
      animate:flip={{ duration: 200 }}
    >
      <Icon name={t.kind === 'error' ? 'alert' : t.kind === 'wait' ? 'clock' : 'check'} />
      <!-- (A message can name a playlist as a link: ['Added 2 tracks to “', { text, href }, '”'].) -->
      <span
        >{#if Array.isArray(t.message)}{#each t.message as m, i (i)}{#if typeof m === 'string'}{m}{:else}<a
                class="in-text"
                href={m.href}
                onclick={() => dismissToast(t.id)}>{m.text}</a
              >{/if}{/each}{:else}{t.message}{/if}</span
      >
      {#if t.action}
        <button
          class="action"
          onclick={() => {
            dismissToast(t.id);
            t.action.run();
          }}>{t.action.label}</button
        >
      {/if}
    </div>
  {/each}
</div>

<style>
  .toasts {
    position: fixed;
    /* (A popover: none of its default box.) */
    inset: auto;
    margin: 0;
    padding: 0;
    overflow: visible;
    border: 0;
    background: transparent;
    color: inherit;
    bottom: 24px;
    /* (Centred across the whole width: from the middle, they'd only have half of it to wrap in.) */
    right: 0;
    left: 0;
    margin-inline: auto;
    width: max-content;
    max-width: calc(100vw - 24px);
    z-index: 60;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    pointer-events: none;
    transition: bottom 0.3s;
  }
  .toasts.raised {
    bottom: calc(var(--player-h) + 16px);
  }
  .toasts.above-bar {
    bottom: 92px;
  }
  .toasts.raised.above-bar {
    bottom: calc(var(--player-h) + 84px);
  }
  .toasts.over-window {
    top: 14px;
    bottom: auto !important; /* (whatever raised it above the player or a bar) */
  }
  .in-text {
    color: inherit;
    font-weight: 600;
    pointer-events: auto; /* (the toasts let clicks through to the page, but their links and buttons) */
    text-decoration: underline;
    text-decoration-color: rgb(255 255 255 / 0.35);
    text-underline-offset: 2px;
  }
  .in-text:hover {
    text-decoration-color: currentColor;
  }
  .action {
    margin-left: 6px;
    min-height: 30px;
    padding: 4px 12px;
    border-radius: 999px;
    background: rgb(0 0 0 / 0.08);
    color: #4b3fd6;
    font-size: 12.5px;
    font-weight: 700;
    pointer-events: auto;
  }
  @media (pointer: coarse) {
    .action {
      min-height: 40px;
      padding: 6px 14px;
    }
  }
  .action:hover {
    background: rgb(0 0 0 / 0.14);
  }
  /* (On the dark red of an error: light, and on one line.) */
  .toast.error .action {
    background: rgb(255 93 108 / 0.18);
    color: #fff;
    white-space: nowrap;
  }
  .toast.error .action:hover {
    background: rgb(255 93 108 / 0.28);
  }
  .toast {
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: min(520px, calc(100vw - 24px));
    padding: 10px 16px 10px 12px;
    border-radius: 12px;
    background: #f2f2f5;
    color: #111114;
    font-size: 13.5px;
    font-weight: 500;
    box-shadow: 0 16px 40px -10px rgb(0 0 0 / 0.6);
  }
  .toast :global(svg) {
    color: #16a34a;
    font-size: 16px;
  }
  .toast.error {
    background: #2a1216;
    color: #ffc2c8;
    box-shadow:
      inset 0 0 0 1px rgb(255 93 108 / 0.35),
      0 16px 40px -10px rgb(0 0 0 / 0.6);
  }
  .toast.error :global(svg) {
    color: var(--danger);
  }
  /* Waiting on something (a service asked Playlister to slow down, a slow request). */
  .toast.wait :global(svg) {
    color: #d97706;
  }
</style>
