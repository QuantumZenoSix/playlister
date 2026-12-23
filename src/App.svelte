<script>
  import { onMount } from 'svelte';
  import Icon from './components/Icon.svelte';
  import Sidebar from './components/Sidebar.svelte';
  import Hero from './components/Hero.svelte';
  import TrackList from './components/TrackList.svelte';
  import Player from './components/Player.svelte';
  import TrackDialog from './components/TrackDialog.svelte';
  import SettingsDialog from './components/SettingsDialog.svelte';
  import StartOverDialog from './components/StartOverDialog.svelte';
  import AutoLinkDialog from './components/AutoLinkDialog.svelte';
  import BatchAddDialog from './components/BatchAddDialog.svelte';
  import SelectionBar from './components/SelectionBar.svelte';
  import PromptDialog from './components/PromptDialog.svelte';
  import FileBrowser from './components/FileBrowser.svelte';
  import LinkSearch from './components/LinkSearch.svelte';
  import LinkReviewDialog from './components/LinkReviewDialog.svelte';
  import SpotifyConnectDialog from './components/SpotifyConnectDialog.svelte';
  import QueuePanel from './components/QueuePanel.svelte';
  import ImportDialog from './components/ImportDialog.svelte';
  import PlayerDock from './components/PlayerDock.svelte';
  import Welcome from './components/Welcome.svelte';
  import JobStatus from './components/JobStatus.svelte';
  import Menu from './components/Menu.svelte';
  import Toasts from './components/Toasts.svelte';
  import { store } from './lib/store.svelte.js';
  import { player } from './lib/player.svelte.js';
  import { jobs } from './lib/jobs.svelte.js';
  import { selection } from './lib/selection.svelte.js';
  import { isExternalDrag } from './lib/dnd.svelte.js';
  import { runUndo } from './lib/undo.js';
  import { ui, closeMenu, anyDialogOpen } from './lib/ui.svelte.js';
  import { confirmDeleteTracks, finishSpotifySignIn, handleExternalDrop, openSettings, removeAt } from './lib/actions.js';
  import { isPlayable } from './lib/player.svelte.js';

  let main = $state();
  let search = $state();
  let scrolled = $state(false);

  onMount(() => {
    store.refresh();
    jobs.poll(); // pick up a YouTube lookup that's still running
    finishSpotifySignIn(); // back from Spotify's sign-in page?
  });

  $effect(() => {
    document.title = `${store.viewTitle} · Playlister`;
  });

  function onhashchange() {
    selection.clear();
    store.setRoute();
    main?.scrollTo({ top: 0 });
    ui.sidebarOpen = false;
    closeMenu();
  }

  // Pick up hand edits to the library CSVs when you come back to the tab.
  function onfocus() {
    if (Date.now() - store.lastRefresh > 2000 && !anyDialogOpen()) store.refresh();
  }

  function onkeydown(e) {
    if (document.querySelector('dialog[open]') || e.defaultPrevented) return;
    const target = e.target instanceof Element ? e.target : null;
    const typing = target?.closest('input, textarea, select, [contenteditable="true"]');
    const mod = e.metaKey || e.ctrlKey;
    const picked = selection.rows(store.visible);
    if (!typing && mod && e.key.toLowerCase() === 'a' && store.visible.length) {
      e.preventDefault();
      selection.set(store.visible.map((r) => r.pos));
    } else if (!typing && mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      runUndo();
    } else if (!typing && (e.key === 'Delete' || e.key === 'Backspace') && picked.length) {
      e.preventDefault();
      if (store.currentList) removeAt(store.currentList.id, picked.map((r) => r.pos - 1));
      else confirmDeleteTracks([...new Map(picked.map((r) => [r.t.id, r.t])).values()]);
    } else if (!typing && e.key === 'Enter' && picked.length && !target?.closest('button, a')) {
      const tracks = picked.map((r) => r.t);
      const first = tracks.find(isPlayable);
      if (first) player.play(first, tracks);
    } else if (e.key === 'Escape' && !typing && selection.size) {
      selection.clear();
    } else if (e.key === '/' && !typing) {
      e.preventDefault();
      search?.focus();
    } else if (e.key === 'Escape' && target === search) {
      store.query = '';
      search.blur();
    } else if (e.code === 'Space' && !typing && !target?.closest('button, a') && player.currentId) {
      e.preventDefault();
      player.toggle();
    }
  }

  function onscroll() {
    scrolled = main.scrollTop > 4;
    closeMenu();
  }

  // Files from the desktop or links from another tab can be dropped anywhere on the page.
  let dropping = $state(false);
  function onMainDragOver(e) {
    if (!isExternalDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    dropping = true;
  }
  function onMainDragLeave(e) {
    if (!main.contains(e.relatedTarget)) dropping = false;
  }
  function onMainDrop(e) {
    dropping = false;
    if (!isExternalDrag(e)) return;
    e.preventDefault();
    handleExternalDrop(e.dataTransfer, store.currentList?.id ?? null);
  }
  function onMainClick(e) {
    if (selection.size && !e.target.closest('.row, button, a, input, label, .menu')) selection.clear();
  }
</script>

<svelte:window {onhashchange} {onfocus} {onkeydown} onresize={closeMenu} />

{#if store.loaded && !store.info.initialized}
  <Welcome />
{:else}
<div
  class={[
    'shell',
    { 'has-player': player.currentId, 'is-paused': player.paused, 'sidebar-open': ui.sidebarOpen },
  ]}
>
  <Sidebar />
  <button class="scrim" aria-label="Close sidebar" tabindex="-1" onclick={() => (ui.sidebarOpen = false)}></button>

  <!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
  <main
    bind:this={main}
    {onscroll}
    class={{ scrolled }}
    ondragover={onMainDragOver}
    ondragleave={onMainDragLeave}
    ondrop={onMainDrop}
    onclick={onMainClick}
  >
    {#if dropping}
      <div class="dropzone" aria-hidden="true">
        <div class="drop-card">
          <Icon name="plus" />
          <b>Drop to add to {store.currentList ? `“${store.currentList.name}”` : 'your library'}</b>
          <span>Audio files from your local music folder, or a Spotify, YouTube or Bandcamp link</span>
        </div>
      </div>
    {/if}
    <header class="topbar">
      <button class="icon-btn menu-btn" aria-label="Open sidebar" onclick={() => (ui.sidebarOpen = true)}>
        <Icon name="menu" />
      </button>
      <label class="search">
        <Icon name="search" />
        <input
          bind:this={search}
          bind:value={store.query}
          type="search"
          placeholder="Search titles, artists, albums…"
          autocomplete="off"
          spellcheck="false"
        />
        {#if store.query}
          <button class="clear" aria-label="Clear search" onclick={() => (store.query = '')}><Icon name="x" /></button>
        {:else}
          <kbd>/</kbd>
        {/if}
      </label>
      <span class="spacer"></span>
      <button class="icon-btn" title="Settings" aria-label="Settings" onclick={openSettings}><Icon name="settings" /></button>
    </header>

    <Hero />
    <TrackList />
  </main>

  <Player />
</div>
<PlayerDock />
<SelectionBar />
<JobStatus />
{/if}

<TrackDialog />
<SettingsDialog />
<StartOverDialog />
<AutoLinkDialog />
<BatchAddDialog />
<PromptDialog />
<FileBrowser />
<LinkSearch />
<LinkReviewDialog />
<SpotifyConnectDialog />
<QueuePanel />
<ImportDialog />
<Menu />
<Toasts />

<style>
  .shell {
    display: grid;
    grid-template-columns: var(--sidebar-w) minmax(0, 1fr);
    height: 100dvh;
    transition: height 0.32s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .shell.has-player {
    height: calc(100dvh - var(--player-h));
  }

  main {
    position: relative;
    min-width: 0;
    overflow-x: hidden;
    overflow-y: auto;
  }

  .topbar {
    position: sticky;
    top: 0;
    z-index: 10;
    display: flex;
    align-items: center;
    gap: 12px;
    height: var(--topbar-h);
    padding: 0 32px;
    border-bottom: 1px solid transparent;
    transition:
      background 0.2s,
      border-color 0.2s;
  }
  main.scrolled .topbar {
    border-bottom-color: var(--border);
    background: rgb(10 10 12 / 0.8);
    backdrop-filter: blur(18px) saturate(150%);
  }
  .spacer {
    flex: 1;
  }

  .dropzone {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: var(--sidebar-w);
    z-index: 30;
    display: grid;
    place-items: center;
    padding: 24px;
    background: rgb(10 10 12 / 0.7);
    backdrop-filter: blur(4px);
    pointer-events: none;
  }
  .drop-card {
    display: grid;
    justify-items: center;
    gap: 8px;
    padding: 36px 44px;
    border: 2px dashed var(--accent);
    border-radius: 20px;
    background: rgb(139 123 255 / 0.08);
    color: var(--text-2);
    font-size: 13px;
    text-align: center;
  }
  .drop-card :global(svg) {
    color: var(--accent-2);
    font-size: 28px;
  }
  .drop-card b {
    color: var(--text);
    font-size: 17px;
  }
  @media (max-width: 760px) {
    .dropzone {
      left: 0;
    }
  }

  .search {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: 1;
    max-width: 440px;
    height: 40px;
    padding: 0 8px 0 14px;
    border-radius: 999px;
    border: 1px solid var(--border-2);
    background: rgb(0 0 0 / 0.28);
    color: var(--text-3);
    font-size: 16px;
    transition:
      border-color 0.15s,
      box-shadow 0.15s,
      background 0.15s;
  }
  .search:focus-within {
    border-color: rgb(139 123 255 / 0.7);
    background: rgb(0 0 0 / 0.45);
    box-shadow: 0 0 0 4px rgb(139 123 255 / 0.16);
    color: var(--text-2);
  }
  .search input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: 0;
    background: none;
    color: var(--text);
    font-size: 14px;
  }
  .search input::placeholder {
    color: var(--text-3);
  }
  .search input::-webkit-search-cancel-button {
    display: none;
  }
  kbd {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    margin-right: 2px;
    border-radius: 6px;
    border: 1px solid var(--border-2);
    color: var(--text-3);
    font: 500 11px/1 inherit;
  }
  .clear {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    color: var(--text-2);
    font-size: 14px;
  }
  .clear:hover {
    background: var(--hover-strong);
    color: var(--text);
  }

  .menu-btn,
  .scrim {
    display: none;
  }

  @media (max-width: 760px) {
    .shell {
      grid-template-columns: minmax(0, 1fr);
    }
    .menu-btn {
      display: inline-grid;
      margin-left: -6px;
    }
    .scrim {
      position: fixed;
      inset: 0;
      z-index: 39;
      display: block;
      background: rgb(0 0 0 / 0.55);
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.25s;
    }
    .sidebar-open .scrim {
      opacity: 1;
      pointer-events: auto;
    }
    .topbar {
      gap: 8px;
      padding: 0 12px;
    }
    .search kbd {
      display: none;
    }
  }
</style>
