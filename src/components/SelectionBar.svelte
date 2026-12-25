<script>
  import { fly } from 'svelte/transition';
  import Icon from './Icon.svelte';
  import { store } from '../lib/store.svelte.js';
  import { selection } from '../lib/selection.svelte.js';
  import { endReorder, moveEndItems, openAddToPlaylistMenu, openTrackMenu, playTracks, removeAt } from '../lib/actions.js';
  import { ui } from '../lib/ui.svelte.js';
  import { isPlayable } from '../lib/player.svelte.js';
  import { fmtCount } from '../lib/util.js';

  const rows = $derived(selection.rows(store.visible));
  const here = $derived(store.currentList?.id ?? null);
  const mod = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl';
  // Reordering the playlist (startReorder): the bar stays, with moving the picked tracks, and Done.
  const reordering = $derived(Boolean(here) && ui.reorder === here && store.canReorder);
  const moves = $derived(reordering && rows.length ? moveEndItems(here, rows.map((r) => r.pos - 1)) : []);
</script>

{#if reordering}
  <div class="bar selbar reordering" role="toolbar" aria-label="Reordering the playlist" transition:fly={{ y: 20, duration: 180 }}>
    {#if rows.length}
      <button class="icon-btn sm" aria-label="Clear selection" title="Clear selection (Esc)" onclick={() => selection.clear()}>
        <Icon name="x" />
      </button>
      <span class="count"><b>{fmtCount(rows.length)}</b> picked</span>
      {#each moves as m (m.label)}
        <button class="btn ghost sm" aria-label={m.label} title={m.label} onclick={m.run}><Icon name={m.icon} /><span class="t">{m.label}</span></button>
      {/each}
    {:else}
      <span class="count how">Drag <Icon name="grip" /> to move · tap to pick several</span>
    {/if}
    <button class="btn primary sm done" onclick={endReorder}>Done</button>
  </div>
{:else if rows.length}
  <div class="bar selbar" role="toolbar" aria-label="Selected tracks" transition:fly={{ y: 20, duration: 180 }}>
    <span class="count" title="{fmtCount(rows.length)} of the {fmtCount(store.visible.length)} tracks shown are selected"
      ><b>{fmtCount(rows.length)}</b><span class="of">/{fmtCount(store.visible.length)}</span> selected</span
    >
    {#if rows.some((r) => isPlayable(r.t))}
      <button class="btn ghost sm" aria-label="Play the selected tracks" title="Play them (Enter)" onclick={() => playTracks(rows.map((r) => r.t))}>
        <Icon name="play" /><span class="t">Play</span>
      </button>
    {/if}
    <button class="btn ghost sm" aria-label="Add to playlist" onclick={(e) => openAddToPlaylistMenu(e.currentTarget, rows)}>
      <Icon name="list-plus" /><span class="t">Add to playlist</span>
    </button>
    {#if here}
      <button
        class="btn ghost sm"
        aria-label="Remove from this playlist"
        title="Remove from this playlist (Delete)"
        onclick={() => removeAt(here, rows.map((r) => r.pos - 1))}
      >
        <Icon name="list-minus" /><span class="t">Remove</span>
      </button>
    {/if}
    <button class="btn ghost sm" aria-label="More" onclick={(e) => openTrackMenu(e.currentTarget, rows)}><Icon name="more" /><span class="t">More</span></button>
    <span class="hint">{mod}+A all · Esc clear</span>
    <button class="icon-btn sm" aria-label="Clear selection" title="Clear selection (Esc)" onclick={() => selection.clear()}>
      <Icon name="x" />
    </button>
  </div>
{/if}

<style>
  .bar {
    position: fixed;
    left: calc(50% + var(--sidebar-w) / 2);
    bottom: 20px;
    z-index: 45;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 8px 8px 16px;
    border-radius: 999px;
    border: 1px solid rgb(139 123 255 / 0.4);
    background: #1b1830;
    box-shadow: 0 20px 50px -12px rgb(0 0 0 / 0.8);
    transform: translateX(-50%);
    white-space: nowrap;
    transition: bottom 0.3s;
  }
  :global(.has-player) ~ .bar {
    bottom: calc(var(--player-h) + 14px);
  }
  .count {
    margin-right: 6px;
    color: var(--text-2);
    font-size: 13px;
  }
  .count b {
    color: var(--text);
  }
  .how {
    color: var(--text-2);
  }
  .how :global(svg) {
    vertical-align: -2px;
  }
  .bar .done {
    margin-left: 4px;
  }
  .hint {
    margin: 0 4px 0 6px;
    color: var(--text-3);
    font-size: 11.5px;
  }
  @media (max-width: 1100px) {
    .hint {
      display: none;
    }
  }
  @media (max-width: 760px) {
    :global(.sidebar-open) ~ .bar {
      display: none;
    }
    .bar {
      left: 50%;
      max-width: calc(100vw - 16px);
      padding-left: 12px;
    }
    .bar :global(.btn) {
      padding: 0 10px;
    }
  }
  /* Phones: across the screen, buttons as icons. */
  @media (max-width: 520px) {
    .bar {
      right: 8px;
      left: 8px;
      justify-content: space-between;
      max-width: none;
      padding: 6px 6px 6px 14px;
      border-radius: 16px;
      transform: none;
    }
    .of,
    .t {
      display: none;
    }
    .count {
      flex: 1;
    }
    /* (Clearing first, as in a phone's selection bar.) */
    .bar > :global(.icon-btn:last-child) {
      order: -1;
      margin-left: -8px;
    }
    .reordering > :global(.icon-btn:first-child) {
      margin-left: -8px;
    }
    .bar :global(.btn:not(.done)) {
      width: 40px;
      height: 40px;
      padding: 0;
      justify-content: center;
    }
    .bar .done {
      height: 40px;
      padding: 0 16px;
    }
    .how {
      font-size: 12.5px;
      white-space: normal;
    }
    .bar :global(.btn svg) {
      margin: 0;
      font-size: 18px;
    }
  }
</style>
