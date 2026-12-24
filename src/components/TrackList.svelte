<script>
  import { tick } from 'svelte';
  import Icon from './Icon.svelte';
  import TrackRow from './TrackRow.svelte';
  import { store } from '../lib/store.svelte.js';
  import { selection } from '../lib/selection.svelte.js';
  import { player, isPlayable } from '../lib/player.svelte.js';
  import { swallowNextClick, touchInput } from '../lib/input.js';
  import { openMenu } from '../lib/ui.svelte.js';
  import { drag, startDrag, endDrag } from '../lib/dnd.svelte.js';
  import { checkSpotify } from '../lib/spotifycheck.js';
  import { addFromLink, addFromLocal, moveTo, newTrack, openTrackMenu, promptNewPlaylist, trackMenuItems } from '../lib/actions.js';

  // Only the rows near the viewport are rendered — libraries run to thousands of tracks.
  const ROW_H = 60; // keep in sync with .row height in TrackRow
  const OVERSCAN = 10;

  const showLists = $derived(store.view.kind === 'all');
  const rows = $derived(store.visible);
  const sortDir = (key) => (store.sort?.key === key ? store.sort.dir : null);
  const listId = $derived(store.currentList?.id ?? null);

  let body = $state();
  let win = $state({ top: 0, height: 1200 }); // the scroller's viewport, in list-body coordinates

  function measure() {
    const scroller = body?.closest('main');
    if (!scroller) return;
    win = {
      top: scroller.getBoundingClientRect().top - body.getBoundingClientRect().top,
      height: scroller.clientHeight,
    };
  }

  $effect(() => {
    const scroller = body?.closest('main');
    if (!scroller) return;
    measure();
    // (At most once a frame: scroll events can come faster, and each measure asks for layout.)
    let frame = 0;
    const onscroll = () => {
      if (!frame) frame = requestAnimationFrame(() => ((frame = 0), measure()));
    };
    scroller.addEventListener('scroll', onscroll, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', onscroll);
      ro.disconnect();
    };
  });

  // The hero above the list changes height between views.
  $effect(() => {
    void rows;
    tick().then(measure);
  });

  const start = $derived(Math.max(0, Math.floor(win.top / ROW_H) - OVERSCAN));
  const end = $derived(Math.min(rows.length, Math.max(0, Math.ceil((win.top + win.height) / ROW_H)) + OVERSCAN));
  const slice = $derived(rows.slice(start, end));
  // Find out whether Spotify plays the links on screen (once per link; see spotifycheck.js).
  $effect(() => checkSpotify(slice.map((r) => r.t)));

  // ── Selection & menus ──────────────────────────────────────────────────
  const rowEl = (e) => e.target.closest?.('.row');
  const interactive = (e) => e.target.closest?.('a, button, input, label');

  /** Makes sure `pos` is selected (keeping a multi-selection it's part of). */
  function focusRow(pos) {
    if (!selection.has(pos)) selection.click(pos, {}, rows);
  }

  function onclick(e) {
    const row = rowEl(e);
    if (!row) return;
    if (press?.fired) return void (press = null); // (the end of a long press: its menu is open)
    press = null;
    if (interactive(e)) return;
    const pos = Number(row.dataset.pos);
    if (touchInput()) {
      if (selection.size) selection.toggle(pos); // (picking several: a tap adds or removes one)
      else tapToPlay(pos, row);
      return;
    }
    selection.click(pos, e, rows);
  }

  function oncontextmenu(e) {
    const row = rowEl(e);
    if (!row || e.target.closest('input')) return;
    if (touchInput()) return void e.preventDefault(); // (touch: the long press handles it)
    focusRow(Number(row.dataset.pos));
    openTrackMenu(e, selection.rows(rows));
  }

  // ── Touch: a tap plays a track; a long press opens its menu (where "Select" starts picking
  //    several); while some are picked, taps add or remove tracks. (A mouse: click selects,
  //    double-click plays.)
  function tapToPlay(pos, row) {
    const i = rows.findIndex((r) => r.pos === pos);
    const t = rows[i]?.t;
    if (!t) return;
    if (!isPlayable(t)) return touchMenu([rows[i]], row); // (nothing to play: its menu, with "Choose local file…")
    if (player.currentId === t.id && player.context.ids[player.context.index] === t.id) {
      if (player.paused) player.toggle(); // (the one playing: carry on, never restart)
      return;
    }
    player.play(t, rows.map((r) => r.t), { index: i });
  }

  /** The menu for `picked` rows, from a long press: with "Select" to start picking several. */
  function touchMenu(picked, row) {
    const head = picked.length === 1 ? { track: picked[0].t } : { label: `${picked.length} tracks` };
    const select =
      selection.size === 0
        ? [{ label: 'Select tracks', icon: 'check', hint: 'tap others to add them', run: () => selection.set(picked.map((r) => r.pos)) }, '-']
        : [{ label: 'Clear selection', icon: 'x', run: () => selection.clear() }, '-'];
    openMenu(row?.querySelector('.c-act button') ?? row, [...select, ...trackMenuItems(picked)], { head });
  }

  const LONG_PRESS = 480;
  let press = null; // { id, x, y, pos, timer, fired }
  function onpointerdown(e) {
    if (e.pointerType === 'mouse' || e.button > 0) return;
    const row = rowEl(e);
    if (!row || interactive(e)) return;
    clearTimeout(press?.timer);
    const p = { id: e.pointerId, x: e.clientX, y: e.clientY, pos: Number(row.dataset.pos), timer: 0, fired: false };
    p.timer = setTimeout(() => {
      p.fired = true;
      navigator.vibrate?.(8);
      swallowNextClick(); // (lifting the finger mustn't tap the menu that just opened under it)
      const picked = selection.has(p.pos) ? selection.rows(rows) : rows.filter((r) => r.pos === p.pos);
      if (picked.length) touchMenu(picked, row);
    }, LONG_PRESS);
    press = p;
  }
  function onpointermove(e) {
    if (press && !press.fired && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) {
      clearTimeout(press.timer); // (scrolling, not pressing)
      press = null;
    }
  }
  function onpointerend(e) {
    if (press && !press.fired && e.pointerId === press.id) {
      clearTimeout(press.timer);
      if (e.type === 'pointercancel') press = null;
    }
  }

  function onmenu(anchor, pos) {
    if (touchInput()) {
      // (Touch: the ⋯ of a row that isn't picked is about that row alone, and doesn't pick it.)
      const picked = selection.has(pos) ? selection.rows(rows) : rows.filter((r) => r.pos === pos);
      return touchMenu(picked, anchor.closest('.row'));
    }
    focusRow(pos);
    openTrackMenu(anchor, selection.rows(rows));
  }

  // ── Dragging rows (to reorder, or onto a playlist in the sidebar) ──────
  let over = $state(null); // { index, after } — where reordered rows would land

  const reordering = $derived(drag.item?.kind === 'tracks' && store.canReorder && drag.item.playlistId === listId && listId);

  function ondragstart(e) {
    const row = rowEl(e);
    if (!row) return;
    focusRow(Number(row.dataset.pos));
    const picked = selection.rows(rows);
    const label = picked.length === 1 ? picked[0].t.title || 'Untitled' : `${picked.length} tracks`;
    startDrag(
      e,
      {
        kind: 'tracks',
        trackIds: [...new Set(picked.map((r) => r.t.id))],
        positions: picked.map((r) => r.pos - 1),
        playlistId: listId,
      },
      label,
    );
  }

  function ondragover(e) {
    if (!reordering) return;
    const row = rowEl(e);
    if (!row) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const r = row.getBoundingClientRect();
    const index = Number(row.dataset.pos) - 1;
    const after = e.clientY > r.top + r.height / 2;
    if (over?.index !== index || over.after !== after) over = { index, after };
  }

  async function ondrop(e) {
    if (!reordering || !over) return;
    e.preventDefault();
    e.stopPropagation();
    const target = over.index + (over.after ? 1 : 0);
    const { positions } = drag.item;
    over = null;
    endDrag();
    await moveTo(listId, positions, target);
  }

  function ondragend() {
    over = null;
    endDrag();
  }

  // Scroll the list while dragging near its top/bottom edge.
  $effect(() => {
    const scroller = body?.closest('main');
    if (!scroller) return;
    const edge = (e) => {
      if (!drag.item) return;
      const r = scroller.getBoundingClientRect();
      const top = r.top + 110; // below the sticky top bar + list header
      if (e.clientY < top) scroller.scrollBy(0, -Math.min(40, (top - e.clientY) / 2 + 6));
      else if (e.clientY > r.bottom - 60) scroller.scrollBy(0, Math.min(40, (e.clientY - (r.bottom - 60)) / 2 + 6));
    };
    scroller.addEventListener('dragover', edge);
    return () => scroller.removeEventListener('dragover', edge);
  });

  const markFor = (pos) => (reordering && over?.index === pos - 1 ? (over.after ? 'after' : 'before') : null);
</script>

<svelte:window {ondragend} />

{#snippet sortButton(key, label)}
  <button class={['sort', { active: sortDir(key) }]} onclick={() => store.cycleSort(key)} title="Sort by {label.toLowerCase()}">
    {label}
    {#if sortDir(key)}<Icon name={sortDir(key) === 'asc' ? 'up' : 'down'} />{/if}
  </button>
{/snippet}

{#snippet addButtons(playlistId)}
  <div class="buttons">
    <button class="btn primary" onclick={() => addFromLocal(playlistId)}><Icon name="drive" />Local files</button>
    <button class="btn ghost" onclick={() => addFromLink('spotify', playlistId)}><Icon name="spotify" />Spotify link</button>
    <button class="btn ghost" onclick={() => addFromLink('youtube', playlistId)}><Icon name="youtube" />YouTube link</button>
    <button class="btn ghost" onclick={() => addFromLink('bandcamp', playlistId)}><Icon name="bandcamp" />Bandcamp link</button>
    <button class="btn ghost" onclick={() => newTrack({ playlistId, origin: 'manual' })}><Icon name="edit" />Type it in</button>
  </div>
  <p class="drop-hint">…or drop audio files from your local music folder, or a link from another tab, anywhere here.</p>
{/snippet}

<section class={['tracks', { 'show-lists': showLists }]} style:--src-cols={Math.max(1, store.sources.length)}>
  {#if !store.loaded && !store.error}
    <div class="loading-rows" aria-busy="true" aria-label="Loading tracks">
      {#each Array.from({ length: 8 }, (_, i) => i) as i (i)}
        <div class="skel-row" style:opacity={1 - i * 0.1}>
          <span class="skel skel-art"></span>
          <span class="skel-lines"><span class="skel" style:width="{46 - (i % 3) * 8}%"></span><span class="skel" style:width="{28 - (i % 2) * 6}%"></span></span>
        </div>
      {/each}
    </div>
  {:else if store.error && !store.tracks.length}
    <div class="empty">
      <div class="empty-icon error"><Icon name="alert" /></div>
      <h3>Couldn’t load your library</h3>
      <p>{store.error}</p>
      <button class="btn ghost" onclick={() => store.refresh()}>Try again</button>
    </div>
  {:else if rows.length}
    <div class="list-head">
      <div class="c-idx">
        <button class="sort" onclick={() => (store.sort = null)} title={store.currentList ? 'Playlist order' : 'Library order'}>#</button>
      </div>
      <div class="c-title">
        {@render sortButton('title', 'Title')}
        <span class="sep">/</span>
        {@render sortButton('artist', 'Artist')}
      </div>
      <div class="c-album">{@render sortButton('album', 'Album')}</div>
      {#if showLists}<div class="c-lists">Playlists</div>{/if}
      <div class="c-len">{@render sortButton('duration', 'Length')}</div>
      <div class="c-src">Sources</div>
      <div class="c-act"></div>
    </div>
    <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
    <div
      class="list-body"
      role="listbox"
      aria-multiselectable="true"
      tabindex="-1"
      bind:this={body}
      style:height="{rows.length * ROW_H}px"
      {onclick}
      {oncontextmenu}
      {onpointerdown}
      {onpointermove}
      onpointerup={onpointerend}
      onpointercancel={onpointerend}
      {ondragstart}
      {ondragover}
      {ondrop}
    >
      <div class="window" style:transform="translateY({start * ROW_H}px)">
        {#each slice as row (row.pos)}
          <TrackRow
            track={row.t}
            pos={row.pos}
            hits={row.hits}
            {showLists}
            selected={selection.has(row.pos)}
            dragging={Boolean(drag.item?.kind === 'tracks') && selection.has(row.pos)}
            mark={markFor(row.pos)}
            {onmenu}
          />
        {/each}
      </div>
    </div>
    <p class="tip">
      Click to select · Shift/{navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl'}-click for more · right-click for options ·
      drag onto a playlist in the sidebar{store.canReorder ? ', or up and down to reorder' : ''}
    </p>
    <p class="tip touch">Tap to play · press and hold for options, and to select several</p>
  {:else if store.loaded}
    <div class="empty">
      {#if store.hasFilters}
        <div class="empty-icon"><Icon name="search" /></div>
        <h3>No matching tracks</h3>
        <p>Nothing in {store.viewTitle} matches your search or source filters.</p>
        <button class="btn ghost" onclick={() => store.clearFilters()}>Clear filters</button>
      {:else if store.view.kind === 'playlist' && !store.currentList}
        <div class="empty-icon"><Icon name="library" /></div>
        <h3>This playlist doesn’t exist</h3>
        <p>It may have been deleted. Have a look in <a href="#/all">All tracks</a>.</p>
      {:else if store.currentList}
        <div class="empty-icon"><Icon name="note" /></div>
        <h3>This playlist is empty</h3>
        <p>
          Add tracks below, or drag tracks you already have from <a href="#/all">All tracks</a> (or any playlist) onto it in the
          sidebar.
        </p>
        {@render addButtons(store.currentList.id)}
      {:else}
        <div class="empty-icon"><Icon name="wave" /></div>
        <h3>Your library is empty</h3>
        <p>Add your first track, or start with a playlist.</p>
        {@render addButtons(null)}
        <button class="btn ghost new-list" onclick={() => promptNewPlaylist()}><Icon name="plus" />New playlist</button>
      {/if}
    </div>
  {/if}
</section>

<style>
  .tracks {
    padding: 8px 20px 64px;
  }

  .list-head {
    position: sticky;
    top: var(--topbar-h);
    z-index: 5;
    height: 40px;
    margin-bottom: 8px;
    border-bottom: 1px solid var(--border);
    background: var(--bg);
    color: var(--text-3);
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.07em;
    text-transform: uppercase;
  }
  .list-head .c-idx {
    display: grid;
    place-items: center;
  }
  .list-head .c-title {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .sep {
    opacity: 0.5;
  }
  .sort {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 0;
    color: inherit;
    font: inherit;
    letter-spacing: inherit;
    text-transform: inherit;
    transition: color 0.15s;
  }
  .sort:hover,
  .sort.active {
    color: var(--text);
  }
  .sort :global(svg) {
    font-size: 14px;
  }

  .list-body {
    position: relative;
    outline: none;
  }
  .window {
    will-change: transform;
  }
  .tip {
    margin: 14px 12px 0;
    color: var(--text-3);
    font-size: 12px;
  }
  .tip.touch {
    display: none;
  }
  @media (hover: none) {
    .tip {
      display: none;
    }
    .tip.touch {
      display: block;
    }
  }

  .loading-rows {
    display: grid;
    gap: 4px;
    padding: 12px 24px;
  }
  .skel-row {
    display: flex;
    align-items: center;
    gap: 14px;
    height: 56px;
    padding: 0 12px;
  }
  .skel-art {
    flex: none;
    width: 40px;
    height: 40px;
  }
  .skel-lines {
    display: grid;
    flex: 1;
    gap: 8px;
  }
  .skel-lines .skel {
    height: 11px;
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 72px 24px;
    text-align: center;
    color: var(--text-2);
  }
  .empty-icon {
    display: grid;
    place-items: center;
    width: 64px;
    height: 64px;
    margin-bottom: 18px;
    border-radius: 20px;
    border: 1px solid var(--border);
    background: rgb(255 255 255 / 0.04);
    font-size: 26px;
  }
  .empty-icon.error {
    color: var(--danger);
  }
  .empty h3 {
    margin: 0 0 6px;
    color: var(--text);
    font-size: 18px;
    letter-spacing: -0.01em;
  }
  .empty p {
    max-width: 480px;
    margin: 0 0 22px;
    line-height: 1.6;
  }
  .empty a {
    color: var(--accent-2);
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    max-width: 640px;
  }
  .empty .drop-hint {
    margin: 16px 0 0;
    color: var(--text-3);
    font-size: 12.5px;
  }
  .new-list {
    margin-top: 10px;
  }

  @media (max-width: 760px) {
    .tracks {
      padding: 4px 8px 48px;
    }
  }
</style>
