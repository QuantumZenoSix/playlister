<script>
  import { fly } from 'svelte/transition';
  import { flip } from 'svelte/animate';
  import Icon from './Icon.svelte';
  import { toasts, dismissToast } from '../lib/toast.svelte.js';
  import { player } from '../lib/player.svelte.js';
  import { selection } from '../lib/selection.svelte.js';
</script>

<div class={['toasts', { raised: player.currentId, 'above-bar': selection.size > 0 }]} aria-live="polite">
  {#each toasts as t (t.id)}
    <div
      class={['toast', { error: t.kind === 'error', wait: t.kind === 'wait' }]}
      in:fly={{ y: 14, duration: 220 }}
      out:fly={{ y: 10, duration: 180 }}
      animate:flip={{ duration: 200 }}
    >
      <Icon name={t.kind === 'error' ? 'alert' : t.kind === 'wait' ? 'clock' : 'check'} />
      <span>{t.message}</span>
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
    bottom: 24px;
    left: 50%;
    z-index: 60;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    transform: translateX(-50%);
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
  .action {
    margin-left: 6px;
    padding: 4px 10px;
    border-radius: 999px;
    background: rgb(0 0 0 / 0.08);
    color: #4b3fd6;
    font-size: 12.5px;
    font-weight: 700;
    pointer-events: auto;
  }
  .action:hover {
    background: rgb(0 0 0 / 0.14);
  }
  .toast {
    display: flex;
    align-items: center;
    gap: 10px;
    max-width: min(520px, calc(100vw - 32px));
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
