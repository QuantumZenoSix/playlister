<script>
  import { fly } from 'svelte/transition';
  import Icon from './Icon.svelte';
  import TrackArt from './TrackArt.svelte';
  import { player } from '../lib/player.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { ui, anyDialogOpen } from '../lib/ui.svelte.js';
  import { drag } from '../lib/dnd.svelte.js';
  import { sourceMeta } from '../lib/sources.js';
  import { fmtCount, fmtTime } from '../lib/util.js';
  import { queueTracks } from '../lib/actions.js';
  import { inWindow } from '../lib/toplayer.js';
  import { swipe, touchInput } from '../lib/input.js';
  import ArtistLinks from './ArtistLinks.svelte';

  /**
   * The queue, like Spotify's: what's playing, "Next in queue" (tracks you queued: drag to reorder,
   * ✕ to remove, Clear) and "Next from <list>" (the list you started from). Click a track to play
   * it. Tracks dragged in from a list are queued.
   */
  const now = $derived(player.current);
  const queued = $derived(player.upNext.map((q) => ({ ...q, t: store.byId.get(q.id) })).filter((q) => q.t));
  const more = $derived(player.upcomingCount - player.upcoming.length);
  const via = $derived(player.source ? sourceMeta(player.source) : null);
  /** Following a link (an artist, where it's playing from) on a touch screen, where this covers the list: it closes, for the page to show. */
  const leave = () => touchInput() && (ui.queueOpen = false);

  /** A place among the tracks shown, in the queue itself (which may hold tracks deleted since, not shown). */
  const rawAt = (at) => (at < queued.length ? player.upNext.findIndex((q) => q.key === queued[at].key) : player.upNext.length);

  let dragKey = $state(null); // a queued track being reordered
  let dropAt = $state(-1); // where it (or tracks from a list) would land in "Next in queue"
  let over = $state(false); // tracks from a list are over the panel

  const len = (t) => (Number(t.duration) > 0 ? fmtTime(Number(t.duration)) : '');

  let panel = $state();
  function onkeydown(e) {
    // (Opened over a window: Esc closes this first, not the window.)
    if (e.key === 'Escape' && ui.queueOpen && !ui.menu && (!anyDialogOpen() || inWindow(panel))) {
      e.preventDefault();
      ui.queueOpen = false;
    }
  }

  function rowDragStart(e, key) {
    dragKey = key;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-playlister-queue', String(key));
  }

  function rowDragOver(e, i) {
    if (dragKey == null && drag.item?.kind !== 'tracks') return;
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    dropAt = e.clientY < r.top + r.height / 2 ? i : i + 1;
  }

  function panelDragOver(e) {
    if (drag.item?.kind !== 'tracks' && dragKey == null) return;
    e.preventDefault();
    over = true;
  }

  function onDrop(e) {
    e.preventDefault();
    const at = dropAt < 0 ? queued.length : dropAt;
    if (dragKey != null) player.moveInQueue(dragKey, rawAt(at));
    else if (drag.item?.kind === 'tracks') {
      const tracks = drag.item.trackIds.map((id) => store.byId.get(id)).filter(Boolean);
      const before = player.upNext.length;
      queueTracks(tracks);
      // Land where it was dropped (queueTracks adds at the end).
      const added = player.upNext.slice(before);
      for (const [k, q] of added.entries()) player.moveInQueue(q.key, rawAt(at + k));
    }
    reset();
  }

  function reset() {
    dragKey = null;
    dropAt = -1;
    over = false;
  }

  // A finger's swipe to the right puts it away (it came in from the right), following the finger.
  const queueSwipe = swipe({
    dirs: ['right'],
    start: (e) => !e.target.closest('input'),
    move({ dx }) {
      if (!panel) return;
      panel.style.transition = 'none';
      panel.style.transform = `translateX(${Math.max(0, dx)}px)`;
    },
    end({ dx, v, cancelled }) {
      if (!panel) return;
      const go = !cancelled && (dx > panel.offsetWidth * 0.3 || (v > 0.4 && dx > 30));
      panel.style.transition = go ? '' : 'transform 0.2s ease';
      if (go) ui.queueOpen = false; // (its own way out carries on from there)
      else panel.style.transform = '';
    },
  });
</script>

<svelte:window {onkeydown} />

{#if ui.queueOpen}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <aside
    bind:this={panel}
    class={['queue', { over }]}
    style:bottom={player.currentId && !ui.fullPlayer ? 'var(--player-h)' : '0'}
    aria-label="Queue"
    transition:fly={{ x: 40, duration: 180 }}
    {@attach queueSwipe}
    ondragover={panelDragOver}
    ondragleave={(e) => !e.currentTarget.contains(e.relatedTarget) && (over = false)}
    ondrop={onDrop}
  >
    <header>
      <h2>Queue</h2>
      <button class="icon-btn" aria-label="Close the queue" title="Close (Esc)" onclick={() => (ui.queueOpen = false)}><Icon name="x" /></button>
    </header>

    <div class="body">
      {#if now}
        <h3>Now playing</h3>
        <div class="row now">
          <TrackArt track={now} size={44} />
          <span class="names">
            <b>{now.title}</b>
            <small><ArtistLinks field={now.artist} onclick={leave} />{via ? ` · via ${via.label}` : ''}</small>
          </span>
          <span class="len">{len(now)}</span>
        </div>
      {/if}

      <div class="head">
        <h3>Next in queue</h3>
        {#if queued.length}<button class="linklike" onclick={() => player.clearQueue()}>Clear queue</button>{/if}
      </div>
      {#if queued.length}
        <ol class="list" ondragleave={(e) => !e.currentTarget.contains(e.relatedTarget) && (dropAt = -1)}>
          {#each queued as q, i (q.key)}
            <li
              class={['row', { dragging: dragKey === q.key, 'drop-before': dropAt === i, 'drop-after': dropAt === i + 1 && i === queued.length - 1 }]}
              draggable="true"
              ondragstart={(e) => rowDragStart(e, q.key)}
              ondragend={reset}
              ondragover={(e) => rowDragOver(e, i)}
            >
              <button class="play" title="Play now" aria-label="Play {q.t.title} now" onclick={() => player.playQueued(q.key)}></button>
              <span class="art"><TrackArt track={q.t} size={40} /></span>
              <span class="names">
                <b>{q.t.title}</b>
                <small><ArtistLinks field={q.t.artist} onclick={leave} /></small>
              </span>
              <span class="len">{len(q.t)}</span>
              <button class="icon-btn xs x" aria-label="Remove from the queue" title="Remove from the queue" onclick={() => player.removeFromQueue(q.key)}>
                <Icon name="x" />
              </button>
            </li>
          {/each}
        </ol>
      {:else}
        <p class="empty">
          <span class="mouse">Right-click tracks → <b>Add to queue</b> or <b>Play next</b>, or drag them here.</span><span class="touch"
            >Press and hold a track → <b>Add to queue</b> or <b>Play next</b>.</span
          > Queued tracks play before the list carries on.
        </p>
      {/if}

      {#if player.upcoming.length}
        <h3 class="from">
          Next from:
          {#if player.contextHref}<a href={player.contextHref} onclick={leave}>{player.context.label}</a>{:else}{player.context.label}{/if}
        </h3>
        <ol class="list">
          {#each player.upcoming as u (u.index)}
            <li class="row">
              <button class="play" title="Play now" aria-label="Play {u.t.title} now" onclick={() => player.playContextAt(u.index)}></button>
              <span class="art"><TrackArt track={u.t} size={40} /></span>
              <span class="names">
                <b>{u.t.title}</b>
                <small><ArtistLinks field={u.t.artist} onclick={leave} /></small>
              </span>
              <span class="len">{len(u.t)}</span>
            </li>
          {/each}
        </ol>
        {#if more > 0}<p class="more">and {fmtCount(more)} more</p>{/if}
      {/if}
    </div>
  </aside>
{/if}

<style>
  .touch {
    display: none;
  }
  @media (hover: none) {
    .mouse {
      display: none;
    }
    .touch {
      display: inline;
    }
  }
  .queue {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    z-index: 48; /* over the selection bar, job chip and full-screen player; under menus (50+) and toasts (60) */
    display: flex;
    flex-direction: column;
    width: min(380px, 100vw);
    border-left: 1px solid var(--border-2);
    background: #121216;
    box-shadow: -24px 0 60px -20px rgb(0 0 0 / 0.7);
  }
  .queue.over {
    box-shadow:
      inset 0 0 0 2px rgb(139 123 255 / 0.6),
      -24px 0 60px -20px rgb(0 0 0 / 0.7);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px 12px 8px 20px;
  }
  h2 {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 12px 20px;
  }
  h3 {
    margin: 16px 8px 8px;
    color: var(--text-2);
    font-size: 13px;
    font-weight: 600;
  }
  h3.from a {
    color: var(--text);
  }
  h3.from a:hover {
    text-decoration: underline;
  }
  .head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
  }
  .linklike {
    margin-right: 8px;
    color: var(--text-3);
    font-size: 12.5px;
  }
  .linklike:hover {
    color: var(--text);
    text-decoration: underline;
  }
  .list {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 6px 4px 4px;
    border-radius: 10px;
  }
  .row:hover {
    background: var(--hover);
  }
  .row.now {
    gap: 12px;
    padding: 6px 8px;
    background: rgb(139 123 255 / 0.1);
  }
  .row.now b {
    color: var(--accent-2);
  }
  .row.dragging {
    opacity: 0.4;
  }
  .row.drop-before::before,
  .row.drop-after::after {
    content: '';
    position: absolute;
    left: 8px;
    right: 8px;
    height: 2px;
    border-radius: 1px;
    background: var(--accent);
  }
  .row.drop-before::before {
    top: -1px;
  }
  .row.drop-after::after {
    bottom: -1px;
  }
  /* A row plays when clicked anywhere (the button under it all), except on an artist's name (a
     link to their page) or ✕. */
  .play {
    position: absolute;
    inset: 0;
    border-radius: inherit;
  }
  .row > :not(.play) {
    position: relative;
    pointer-events: none;
  }
  .row > .x,
  .names :global(a) {
    pointer-events: auto;
  }
  .art {
    display: grid;
    padding: 2px;
  }
  .names {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }
  .row:not(.now) .names {
    margin-left: 4px;
  }
  .names b,
  .names small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .names b {
    font-size: 13.5px;
    font-weight: 500;
  }
  .names small {
    color: var(--text-3);
    font-size: 12px;
  }
  .len {
    flex: none;
    color: var(--text-3);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .x {
    opacity: 0;
  }
  .row:hover .x,
  .x:focus-visible {
    opacity: 1;
  }
  @media (hover: none) {
    .x {
      opacity: 1;
    }
  }
  @media (max-width: 520px) {
    .queue {
      width: 100vw;
      border-left: 0;
    }
  }
  /* (Touch: sideways is a swipe that closes it; up and down still scroll.) */
  @media (hover: none) {
    .queue,
    .queue :global(*) {
      touch-action: pan-y;
    }
  }
  .empty,
  .more {
    margin: 4px 8px;
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.55;
  }
  .empty b {
    color: var(--text-2);
    font-weight: 600;
  }
</style>
