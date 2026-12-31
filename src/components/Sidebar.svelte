<script>
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import Icon from './Icon.svelte';
  import PlaylistCover from './PlaylistCover.svelte';
  import { store } from '../lib/store.svelte.js';
  import { ui, openMenu, setSidebarSort, SIDEBAR_SORTS } from '../lib/ui.svelte.js';
  import { playedLists } from '../lib/player.svelte.js';
  import InlineName from './InlineName.svelte';
  import { drag, startDrag, endDrag, isExternalDrag } from '../lib/dnd.svelte.js';
  import {
    addTracks,
    handleExternalDrop,
    moveItems,
    openFolderMenu,
    openPlaylistMenu,
    openSettings,
    openSidebarMenu,
    openSidebarSelectionMenu,
    promptNewFolder,
    promptNewPlaylist,
    saveName,
    startRename,
  } from '../lib/actions.js';
  import { fmtCount, fmtLeft, playlistHref } from '../lib/util.js';
  import { copies } from '../lib/copies.svelte.js';
  import { longPress, mouseDevice, smallScreen, touchInput } from '../lib/input.js';

  const view = $derived(store.view);

  // ── Resizing: drag the right edge (remembered per browser); double-click resets ──
  const MIN = 200;
  const MAX = 840; // twice the old limit; never so wide that the track list gets squeezed out
  const DEFAULT = 264;
  const KEY = 'playlister:sidebar-width';
  let aside = $state();
  // The open playlist in view in the sidebar, however you got there (Home, a tag, the player), and
  // when the drawer opens on a phone. (Not while it's off screen.)
  $effect(() => {
    if (view.kind !== 'playlist') return;
    void [view.id, ui.sidebarOpen, store.loaded, store.lists.length]; // (and once the playlists are there)
    tick().then(() => {
      if (!aside || aside.getBoundingClientRect().right <= 0) return;
      aside.querySelector('.item.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  });
  let resizing = $state(false);
  // (A phone's drawer: its covers wait until it's first opened.)
  let coversOn = $state(!smallScreen());
  $effect(() => {
    if (ui.sidebarOpen) coversOn = true;
  });

  const clamp = (w) => Math.round(Math.min(MAX, innerWidth - 420, Math.max(MIN, w)));
  const apply = (w) => document.documentElement.style.setProperty('--sidebar-w', `${w}px`);
  function remember(key, value) {
    try {
      localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    } catch {}
  }
  function recall(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  // Put away (ui.sidebarHidden): no room taken; shown again at the width it had.
  $effect(() => {
    if (ui.sidebarHidden) document.documentElement.style.setProperty('--sidebar-w', '0px');
    // (A phone's drawer has its own width: no reading the window's here, which costs a layout.)
    else if (smallScreen()) document.documentElement.style.removeProperty('--sidebar-w');
    else apply(clamp(Number(recall(KEY)) || DEFAULT));
  });

  function onResizeStart(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startW = aside.getBoundingClientRect().width;
    let width = startW;
    resizing = true;
    const move = (ev) => apply((width = clamp(startW + ev.clientX - startX)));
    const end = () => {
      resizing = false;
      remember(KEY, String(width));
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  function onResizeKey(e) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const w = clamp(aside.getBoundingClientRect().width + (e.key === 'ArrowRight' ? 16 : -16));
    apply(w);
    remember(KEY, String(w));
  }

  function resetWidth() {
    apply(DEFAULT);
    remember(KEY, String(DEFAULT));
  }

  // ── The tree, flattened into visible rows ──────────────────────────────
  const COLLAPSED_KEY = 'playlister:collapsed-folders';
  const collapsed = new SvelteSet(
    (() => {
      try {
        const saved = JSON.parse(recall(COLLAPSED_KEY) ?? '[]');
        return Array.isArray(saved) ? saved : [];
      } catch {
        return [];
      }
    })(),
  );

  function toggleFolder(id) {
    if (collapsed.has(id)) collapsed.delete(id);
    else collapsed.add(id);
    remember(COLLAPSED_KEY, [...collapsed]);
  }

  // ── Sorting (a view: the custom order you arrange stays as it is) ──────
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  const sorted = $derived(ui.sidebarSort !== 'custom');
  /** One level of the tree in the chosen order: folders first (by name), then the playlists. */
  function order(nodes) {
    const mode = ui.sidebarSort;
    if (mode === 'custom') return nodes;
    const byName = (a, b) => collator.compare(a.name, b.name);
    const folders = nodes.filter((n) => n.kind === 'folder').sort(mode === 'name-desc' ? (a, b) => byName(b, a) : byName);
    const by = {
      name: byName,
      'name-desc': (a, b) => byName(b, a),
      added: (a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || byName(a, b),
      played: (a, b) => (playedLists[b.id] ?? 0) - (playedLists[a.id] ?? 0) || byName(a, b),
      tracks: (a, b) => b.count - a.count || byName(a, b),
    }[mode];
    return [...folders, ...nodes.filter((n) => n.kind === 'playlist').sort(by)];
  }

  function openSortMenu(anchor) {
    openMenu(anchor, [
      { heading: 'Sort playlists by' },
      ...Object.entries(SIDEBAR_SORTS).map(([mode, label]) => ({ label, checked: ui.sidebarSort === mode, run: () => setSidebarSort(mode) })),
    ]);
  }

  const rows = $derived.by(() => {
    const out = [];
    const walk = (nodes, depth) =>
      order(nodes).forEach((n, index) => {
        out.push({ ...n, depth, index, key: `${n.kind}:${n.id}` });
        if (n.kind === 'folder' && !collapsed.has(n.id)) walk(n.children, depth + 1);
      });
    walk(store.tree, 0);
    return out;
  });

  /** This row's name is being edited in place. */
  const renamingRow = (row) => ui.renaming?.where === 'sidebar' && ui.renaming.kind === row.kind && ui.renaming.id === row.id;

  // ── Selecting several playlists/folders (to move or delete them together) ──
  const picked = new SvelteSet();
  let anchor = null;
  const pickedItems = () => rows.filter((r) => picked.has(r.key)).map((r) => ({ kind: r.kind, id: r.id }));

  function onItemClick(e, row) {
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      if (picked.size === 0 && view.kind === 'playlist') picked.add(`playlist:${view.id}`);
      if (picked.has(row.key)) picked.delete(row.key);
      else picked.add(row.key);
      anchor = row.key;
      return;
    }
    if (e.shiftKey && anchor) {
      e.preventDefault();
      const keys = rows.map((r) => r.key);
      const [i, j] = [keys.indexOf(anchor), keys.indexOf(row.key)].sort((a, b) => a - b);
      if (i >= 0) for (const k of keys.slice(i, j + 1)) picked.add(k);
      return;
    }
    picked.clear();
    anchor = row.key;
    if (row.kind === 'folder') toggleFolder(row.id);
  }

  function onItemContext(e, row) {
    if (touchInput()) return void e.preventDefault(); // (a finger: the long press opens it, below)
    if (picked.size > 1 && picked.has(row.key)) return openSidebarSelectionMenu(e, pickedItems());
    picked.clear();
    if (row.kind === 'folder') openFolderMenu(e, row.id);
    else openPlaylistMenu(e, row.id);
  }
  /** A long press (touch): the item's menu, below it (on a phone, a sheet headed with its name). */
  function onItemPress(node, row) {
    if (picked.size > 1 && picked.has(row.key)) return openSidebarSelectionMenu(node, pickedItems());
    picked.clear();
    const head = { label: row.name };
    if (row.kind === 'folder') openFolderMenu(node, row.id, { head });
    else openPlaylistMenu(node, row.id, { head });
  }

  function onFolderKey(e, row) {
    if (e.key === 'F2') {
      e.preventDefault();
      ui.renaming = { kind: 'folder', id: row.id, where: 'sidebar' };
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleFolder(row.id);
    }
  }

  // ── Drag and drop ──────────────────────────────────────────────────────
  let target = $state(null); // { key, mode: 'before' | 'after' | 'into' }
  let expandTimer;

  /** Is `row` one of the dragged items, or inside a dragged folder? */
  function insideDragged(row, items) {
    const moving = new Set(items.filter((i) => i.kind === 'folder').map((i) => i.id));
    if (items.some((i) => i.kind === row.kind && i.id === row.id)) return true;
    for (let p = row.parentId; p; p = store.folderById.get(p)?.parentId) if (moving.has(p)) return true;
    return row.kind === 'folder' && moving.has(row.id);
  }

  function onItemDragStart(e, row) {
    const items = picked.has(row.key) && picked.size > 1 ? pickedItems() : [{ kind: row.kind, id: row.id }];
    startDrag(e, { kind: 'tree', items }, items.length > 1 ? `${items.length} items` : row.name);
  }

  function dropModeFor(e, row) {
    const d = drag.item;
    if (d?.kind === 'tracks') return row.kind === 'playlist' && row.id !== d.playlistId ? 'into' : null;
    if (d?.kind === 'tree') {
      if (insideDragged(row, d.items)) return null;
      // Sorted by something other than your own order: items can go into folders, not between others.
      if (sorted) return row.kind === 'folder' ? 'into' : null;
      const r = e.currentTarget.getBoundingClientRect();
      const y = (e.clientY - r.top) / r.height;
      if (row.kind === 'playlist') return y < 0.5 ? 'before' : 'after';
      if (y < 0.25) return 'before';
      if (y > 0.75 && (collapsed.has(row.id) || !row.children.length)) return 'after';
      return 'into';
    }
    if (isExternalDrag(e) && row.kind === 'playlist') return 'into';
    return null;
  }

  function onItemDragOver(e, row) {
    const mode = dropModeFor(e, row);
    if (!mode) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = drag.item?.kind === 'tree' ? 'move' : 'copy';
    if (target?.key !== row.key || target.mode !== mode) {
      target = { key: row.key, mode };
      clearTimeout(expandTimer);
      // Hovering over a closed folder opens it so you can drop deeper.
      if (row.kind === 'folder' && mode === 'into' && collapsed.has(row.id)) expandTimer = setTimeout(() => toggleFolder(row.id), 650);
    }
  }

  function onItemDragLeave(e, row) {
    if (target?.key === row.key && !e.currentTarget.contains(e.relatedTarget)) {
      target = null;
      clearTimeout(expandTimer);
    }
  }

  async function onItemDrop(e, row) {
    const t = target;
    const d = drag.item;
    target = null;
    clearTimeout(expandTimer);
    if (!t) return;
    e.preventDefault();
    e.stopPropagation();
    endDrag();
    if (d?.kind === 'tracks') return addTracks(row.id, d.trackIds);
    if (d?.kind === 'tree') {
      picked.clear();
      if (t.mode === 'into') {
        collapsed.delete(row.id);
        return moveItems(d.items, row.id);
      }
      return moveItems(d.items, row.parentId, row.index + (t.mode === 'after' ? 1 : 0));
    }
    return handleExternalDrop(e.dataTransfer, row.id);
  }

  // The empty space under the list: top level for playlists/folders, "new playlist" for tracks.
  const endLabel = $derived(
    drag.item?.kind === 'tracks'
      ? `Drop to make a new playlist with ${drag.item.trackIds.length === 1 ? 'this track' : `these ${drag.item.trackIds.length} tracks`}`
      : drag.item?.kind === 'tree'
        ? 'Drop here to move to the top level'
        : '',
  );

  function onEndDragOver(e) {
    if (!drag.item) return;
    e.preventDefault();
    target = { key: 'end', mode: 'into' };
  }

  async function onEndDrop(e) {
    const d = drag.item;
    target = null;
    if (!d) return;
    e.preventDefault();
    endDrag();
    if (d.kind === 'tracks') return promptNewPlaylist({ trackIds: d.trackIds });
    picked.clear();
    return moveItems(d.items, '');
  }

  function onAllDragOver(e) {
    if (!isExternalDrag(e)) return;
    e.preventDefault();
    target = { key: 'all', mode: 'into' };
  }

  function onAllDrop(e) {
    target = null;
    if (!isExternalDrag(e)) return;
    e.preventDefault();
    handleExternalDrop(e.dataTransfer, null);
  }

  // Dragging near the list's top or bottom edge (or past it) scrolls it, faster the closer to the
  // edge, for as long as it's held there. (Its top edge is under what's pinned, which covers it.)
  const EDGE = 56;
  let nav = $state();
  let pinned = $state();
  let scrolling = 0; // the animation frame asked for
  let over = null; // where the pointer was last: { x, y, at }
  function onAnyDragOver(e) {
    over = { x: e.clientX, y: e.clientY, at: performance.now() };
    if (!scrolling && edgeSpeed()) scrolling = requestAnimationFrame((t) => edgeScroll(t, t));
  }
  /** How fast to scroll, in px a second (up: negative; 0: not near an edge). */
  function edgeSpeed() {
    // (No word of the drag for a while: it ended, or left the window.)
    if (!nav || !over || performance.now() - over.at > 600) return 0;
    const box = nav.getBoundingClientRect();
    if (over.x < box.left || over.x > box.right) return 0;
    const speed = (into) => 90 + 810 * Math.min(1, into / EDGE);
    const up = pinned.getBoundingClientRect().bottom + EDGE - over.y;
    const down = over.y - (box.bottom - EDGE);
    return up > 0 ? -speed(up) : down > 0 ? speed(down) : 0;
  }
  let part = 0; // (what's under a pixel is kept for the next frame)
  function edgeScroll(now, before) {
    const speed = edgeSpeed();
    scrolling = speed ? requestAnimationFrame((t) => edgeScroll(t, now)) : 0;
    part = speed ? part + (speed * Math.min(50, now - before)) / 1000 : 0;
    const px = Math.trunc(part);
    part -= px;
    if (px) nav.scrollTop += px;
  }
  function stopEdgeScroll() {
    over = null;
    cancelAnimationFrame(scrolling);
    scrolling = 0;
    part = 0;
  }

  function ondragend() {
    stopEdgeScroll();
    target = null;
    clearTimeout(expandTimer);
  }

  const markOf = (key) => (target?.key === key ? `drop-${target.mode}` : '');
</script>

<!-- (Captured: a row that takes the drag keeps the event to itself.) -->
<svelte:window {ondragend} ondragovercapture={onAnyDragOver} ondropcapture={stopEdgeScroll} />

<aside class={['sidebar', { resizing }]} bind:this={aside}>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="resizer"
    role="separator"
    aria-orientation="vertical"
    aria-label="Resize sidebar"
    title="Drag to resize · double-click to reset"
    tabindex="0"
    onpointerdown={onResizeStart}
    onkeydown={onResizeKey}
    ondblclick={resetWidth}
  ></div>

  <a class="brand" href="#/">
    <span class="logo"><Icon name="wave" /></span>
    Playlister
  </a>

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <nav bind:this={nav} oncontextmenu={(e) => !e.target.closest('.item') && openSidebarMenu(e)}>
    <!-- (Home, All tracks, Stats and the playlists' heading stay in view: the playlists scroll under them.) -->
    <div class="pinned" bind:this={pinned}>
    <a class={['item', 'top', { active: view.kind === 'home' }]} href="#/">
      <span class="ico"><Icon name="home" /></span>
      <span class="label">Home</span>
    </a>
    <a
      class={['item', 'top', markOf('all'), { active: view.kind === 'all' }]}
      href="#/all"
      ondragover={onAllDragOver}
      ondragleave={() => target?.key === 'all' && (target = null)}
      ondrop={onAllDrop}
    >
      <span class="ico"><Icon name="library" /></span>
      <span class="label">All tracks</span>
      <span class="count">{store.tracks.length ? fmtCount(store.tracks.length) : ''}</span>
    </a>
    <a class={['item', 'top', { active: view.kind === 'stats' }]} href="#/stats">
      <span class="ico"><Icon name="chart" /></span>
      <span class="label">Stats</span>
    </a>

    <div class="heading">
      <span>Playlists</span>
      <span class="tools">
        <button
          class={['icon-btn xs', { on: sorted }]}
          title="Sort playlists: {SIDEBAR_SORTS[ui.sidebarSort]}"
          aria-label="Sort playlists"
          onclick={(e) => openSortMenu(e.currentTarget)}
        >
          <Icon name="sort" />
        </button>
        <button class="icon-btn xs" title="New folder" aria-label="New folder" onclick={() => promptNewFolder()}>
          <Icon name="folder-plus" />
        </button>
        <button class="icon-btn xs" title="New playlist" aria-label="New playlist" onclick={() => promptNewPlaylist()}>
          <Icon name="plus" />
        </button>
      </span>
    </div>
    </div>

    {#if !store.loaded}
      <div class="skel-tree" aria-hidden="true">
        {#each Array.from({ length: 7 }, (_, i) => i) as i (i)}
          <div class="skel-item" style:opacity={1 - i * 0.12}><span class="skel skel-ico"></span><span class="skel" style:width="{62 - (i % 3) * 12}%"></span></div>
        {/each}
      </div>
    {/if}
    <div class="tree" role="tree" aria-multiselectable="true">
      {#each rows as row (row.key)}
        {#if row.kind === 'folder'}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <div
            class={['item', 'folder', markOf(row.key), { picked: picked.has(row.key) }]}
            style:--depth={row.depth}
            role="treeitem"
            aria-expanded={!collapsed.has(row.id)}
            aria-selected={picked.has(row.key)}
            tabindex="0"
            draggable={mouseDevice && !renamingRow(row)}
            data-key={row.key}
            title="{row.name} (double-click or F2 to rename)"
            onclick={(e) => onItemClick(e, row)}
            onkeydown={(e) => onFolderKey(e, row)}
            oncontextmenu={(e) => onItemContext(e, row)}
            {@attach longPress((node) => onItemPress(node, row))}
            ondragstart={(e) => onItemDragStart(e, row)}
            ondragover={(e) => onItemDragOver(e, row)}
            ondragleave={(e) => onItemDragLeave(e, row)}
            ondrop={(e) => onItemDrop(e, row)}
          >
            <span class={['chev', { open: !collapsed.has(row.id) }]}><Icon name="chevron" /></span>
            <span class="ico folder-ico"><Icon name={collapsed.has(row.id) ? 'folder' : 'folder-open'} /></span>
            {#if renamingRow(row)}
              <InlineName value={row.name} label="Folder name" onsave={(name) => saveName('folder', row.id, name)} oncancel={() => (ui.renaming = null)} />
            {:else}
              <span class="label" ondblclick={(e) => (e.stopPropagation(), startRename('folder', row.id))}>{row.name}</span>
            {/if}
            <span class="count">{row.count || ''}</span>
          </div>
        {:else}
          <a
            class={['item', markOf(row.key), { active: view.kind === 'playlist' && view.id === row.id, picked: picked.has(row.key) }]}
            style:--depth={row.depth}
            href={playlistHref(row.id)}
            role="treeitem"
            aria-selected={picked.has(row.key)}
            draggable={mouseDevice && !renamingRow(row)}
            data-key={row.key}
            title="{row.name} (double-click or F2 to rename)"
            onclick={(e) => onItemClick(e, row)}
            onkeydown={(e) => e.key === 'F2' && (e.preventDefault(), (ui.renaming = { kind: 'playlist', id: row.id, where: 'sidebar' }))}
            oncontextmenu={(e) => onItemContext(e, row)}
            {@attach longPress((node) => onItemPress(node, row))}
            ondragstart={(e) => onItemDragStart(e, row)}
            ondragover={(e) => onItemDragOver(e, row)}
            ondragleave={(e) => onItemDragLeave(e, row)}
            ondrop={(e) => onItemDrop(e, row)}
          >
            <span class="spacer-chev"></span>
            {#if coversOn}<PlaylistCover id={row.id} name={row.name} size="xs" />{:else}<span class="cover-slot"></span>{/if}
            {#if renamingRow(row)}
              <InlineName value={row.name} label="Playlist name" onsave={(name) => saveName('playlist', row.id, name)} oncancel={() => (ui.renaming = null)} />
            {:else}
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <span
                class="label"
                ondblclick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  ui.renaming = { kind: 'playlist', id: row.id, where: 'sidebar' };
                }}>{row.name}</span
              >
            {/if}
            <span class="count">{row.count || ''}</span>
          </a>
        {/if}
      {:else}
        {#if store.loaded}
          <p class="none">No playlists yet. <button class="new" onclick={() => promptNewPlaylist()}>Create one</button></p>
        {/if}
      {/each}
    </div>

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class={['end', markOf('end'), { active: Boolean(endLabel) }]}
      ondragover={onEndDragOver}
      ondragleave={() => target?.key === 'end' && (target = null)}
      ondrop={onEndDrop}
    >
      {#if endLabel}<span>{endLabel}</span>{/if}
    </div>
  </nav>

  <div class="foot">
    <button class={['footer', { 'with-copies': copies.on }]} onclick={openSettings} title="Settings">
      <span class="line" title="Library data folder: {store.info.dataPath}{store.info.container && !/^[/~]/.test(store.info.dataPath ?? '') ? ' (next to compose.yaml)' : ''}">
        <Icon name="library" /><span class="path"><bdi dir="ltr">{store.info.dataDir ? `${store.info.dataDir}/` : '…'}</bdi></span>
      </span>
      <span class="line" title="Local music folder: {store.info.musicDir}">
        <Icon name="folder" /><span class="path"><bdi dir="ltr">{store.info.musicDir || '…'}</bdi></span>
      </span>
      <span class="gear"><Icon name="settings" /></span>
    </button>
    {#if copies.on}
      <!-- (Its own button: what's being copied, and what's next.) -->
      <button class="copies-btn" onclick={() => (ui.copies = true)}>{@render copyLine(copies.view)}</button>
    {/if}
  </div>
</aside>

{#snippet copyLine(v)}
  <span
    class={['line', 'copies', v.status]}
    title="Your music folder is on a network share: Playlister keeps a copy of each file your tracks use on this computer, so they start instantly and play without the share. Click to see what's being copied, and what's next."
  >
    <Icon name={v.status === 'done' ? 'check' : v.status === 'full' ? 'alert' : 'download'} />
    <span class="text">
      {#if v.status === 'done'}
        All {fmtCount(v.files)} local files on this computer
      {:else if v.status === 'paused'}
        Copying paused · {fmtCount(v.copied)}/{fmtCount(v.files)}
      {:else if v.status === 'full'}
        Not enough room to copy · {fmtCount(v.copied)}/{fmtCount(v.files)}
      {:else if v.status === 'waiting'}
        Copying waits while you play · {fmtCount(v.copied)}/{fmtCount(v.files)}
      {:else}
        Copying here · {fmtCount(v.copied)}/{fmtCount(v.files)}{v.eta ? ` · ${fmtLeft(v.eta)} left` : ''}
      {/if}
    </span>
    {#if v.status !== 'done' && v.files}<i class="bar" style:width="{Math.round((v.bytes ? v.bytesCopied / v.bytes : v.copied / v.files) * 100)}%"></i>{/if}
  </span>
{/snippet}

<style>
  .sidebar {
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-right: 1px solid var(--border);
    background: var(--bg-2);
  }

  .resizer {
    position: absolute;
    top: 0;
    right: -4px;
    bottom: 0;
    z-index: 6;
    width: 8px;
    cursor: col-resize;
    touch-action: none;
  }
  .resizer::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 3px;
    width: 2px;
    background: var(--accent);
    opacity: 0;
    transition: opacity 0.15s;
  }
  .resizer:hover::after,
  .resizer:focus-visible::after,
  .resizing .resizer::after {
    opacity: 0.7;
  }
  .resizer:focus-visible {
    outline: none;
  }
  .resizing {
    user-select: none;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 11px;
    padding: 22px 22px 18px;
    font-size: 16.5px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .logo {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 10px;
    background: linear-gradient(135deg, #8b7bff, #5a8dff 60%, #3ec5ff);
    color: #fff;
    font-size: 17px;
    box-shadow:
      0 8px 24px -8px rgb(139 123 255 / 0.7),
      inset 0 1px 0 rgb(255 255 255 / 0.25);
  }

  nav {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    overflow-y: auto;
    padding: 4px 12px 8px;
  }
  .pinned {
    position: sticky;
    top: -4px; /* (nav's top padding: it sits flush with the top as the list scrolls) */
    z-index: 2;
    margin: -4px -12px 0;
    padding: 4px 12px 0;
    background: var(--bg-2);
  }
  /* (A short fade below it: the playlists go under it softly, not cut off at a line.) */
  .pinned::after {
    position: absolute;
    right: 0;
    bottom: -12px;
    left: 0;
    height: 12px;
    background: linear-gradient(var(--bg-2), transparent);
    content: '';
    pointer-events: none;
  }
  .skel-tree {
    display: grid;
    gap: 2px;
    padding: 2px 0;
  }
  .skel-item {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 40px;
    padding: 0 10px;
  }
  .skel-item .skel {
    height: 11px;
  }
  .skel-item .skel-ico {
    flex: none;
    width: 32px;
    height: 32px;
    border-radius: 8px;
  }
  .item {
    position: relative;
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 40px;
    padding: 4px 10px 4px calc(4px + var(--depth, 0) * 16px);
    border-radius: 10px;
    color: var(--text-2);
    font-weight: 500;
    cursor: pointer;
    user-select: none;
    -webkit-touch-callout: none; /* (an iPhone's long press: the item's menu, not a link preview) */
    transition:
      background 0.15s,
      color 0.15s;
  }
  .item.top {
    padding-left: 6px;
  }
  .item + .item {
    margin-top: 1px;
  }
  .item:hover {
    background: var(--hover);
    color: var(--text);
  }
  .item.active {
    background: var(--active);
    color: var(--text);
  }
  .item.picked {
    background: rgb(139 123 255 / 0.16);
    color: var(--text);
  }
  .item:focus-visible {
    outline-offset: -2px;
  }
  .item.drop-into {
    background: rgb(139 123 255 / 0.18);
    box-shadow: inset 0 0 0 2px var(--accent);
    color: var(--text);
  }
  .item.drop-before::before,
  .item.drop-after::after {
    content: '';
    position: absolute;
    right: 6px;
    left: calc(6px + var(--depth, 0) * 16px);
    height: 2px;
    border-radius: 2px;
    background: var(--accent);
  }
  .item.drop-before::before {
    top: -1px;
  }
  .item.drop-after::after {
    bottom: -1px;
  }
  .ico {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    background: var(--panel-2);
    font-size: 16px;
  }
  .folder-ico {
    width: 30px;
    background: none;
    color: var(--warn);
    font-size: 17px;
  }
  .item.active .ico {
    color: var(--accent-2);
  }
  .chev,
  .spacer-chev {
    flex: none;
    width: 12px;
  }
  .chev {
    display: grid;
    place-items: center;
    color: var(--text-3);
    font-size: 12px;
    transition: transform 0.15s;
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .count {
    color: var(--text-3);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .heading {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: 22px 0 6px;
    padding: 0 2px 0 10px;
    color: var(--text-3);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.09em;
    text-transform: uppercase;
  }
  .tools {
    display: flex;
    gap: 2px;
  }
  /* (Touch: apart enough that a finger hits the one it means: New folder isn't New playlist.) */
  @media (pointer: coarse) {
    .tools {
      gap: 12px;
    }
  }
  /* Sorted by something other than your own order. */
  .tools .on {
    color: var(--accent-2);
  }
  .item :global(.inline-name) {
    flex: 1;
    font-size: 13.5px;
  }
  .none {
    margin: 0;
    padding: 6px 10px;
    color: var(--text-3);
    font-size: 13px;
  }
  .new {
    color: var(--accent-2);
  }
  .end {
    flex: 1;
    min-height: 48px;
    margin-top: 6px;
    border-radius: 10px;
  }
  .end.active {
    display: grid;
    place-items: center;
    padding: 10px;
    border: 1px dashed var(--border-2);
    color: var(--text-3);
    font-size: 12.5px;
    text-align: center;
  }
  .end.drop-into {
    border-color: var(--accent);
    background: rgb(139 123 255 / 0.1);
    color: var(--text);
  }

  .foot {
    display: grid;
    border-top: 1px solid var(--border);
  }
  .footer {
    position: relative;
    display: grid;
    gap: 6px;
    padding: 14px 48px 18px 20px;
    color: var(--text-3);
    font-size: 12px;
    text-align: left;
    transition:
      background 0.15s,
      color 0.15s;
  }
  .footer:hover {
    background: var(--hover);
    color: var(--text-2);
  }
  .footer.with-copies {
    padding-bottom: 6px;
  }
  .copies-btn {
    display: grid;
    padding: 6px 48px 16px 20px;
    color: var(--text-3);
    font-size: 12px;
    text-align: left;
    transition:
      background 0.15s,
      color 0.15s;
  }
  .copies-btn:hover {
    background: var(--hover);
    color: var(--text-2);
  }
  .line {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .copies {
    position: relative;
    padding-bottom: 4px;
  }
  .copies .text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11.5px;
  }
  .copies.done :global(svg) {
    color: #7fe0a6;
  }
  .copies.full {
    color: var(--warn);
  }
  .copies .bar {
    position: absolute;
    left: 22px;
    bottom: 0;
    height: 2px;
    max-width: calc(100% - 22px);
    border-radius: 1px;
    background: var(--accent);
    opacity: 0.7;
  }
  /* (Long paths lose their start, not their end: the folder's own name is what tells them apart.) */
  .path {
    overflow: hidden;
    direction: rtl;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
    font-size: 11.5px;
  }
  .gear {
    position: absolute;
    top: 50%;
    right: 18px;
    font-size: 16px;
    transform: translateY(-50%);
    transition: transform 0.3s;
  }
  .footer:hover .gear {
    color: var(--text);
    transform: translateY(-50%) rotate(60deg);
  }

  @media (min-width: 761px) {
    :global(.sidebar-hidden) .sidebar {
      display: none;
    }
  }
  @media (max-width: 760px) {
    .resizer {
      display: none;
    }
    .sidebar {
      position: fixed;
      inset: 0 auto 0 0;
      z-index: 40;
      width: min(300px, 86vw);
      transform: translateX(-100%);
      transition: transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
    }
    :global(.sidebar-open) .sidebar {
      transform: none;
      box-shadow: 0 0 80px rgb(0 0 0 / 0.6);
    }
    /* (A swipe to the left puts it away: sideways moves are the page's, not the list's.) */
    .sidebar,
    .sidebar :global(*) {
      touch-action: pan-y;
    }
  }
  .cover-slot {
    flex: none;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    background: var(--panel-2);
  }
</style>
