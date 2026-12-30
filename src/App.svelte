<script>
  import { onMount, tick, untrack } from 'svelte';
  import Icon from './components/Icon.svelte';
  import Sidebar from './components/Sidebar.svelte';
  import Hero from './components/Hero.svelte';
  import TrackList from './components/TrackList.svelte';
  import Player from './components/Player.svelte';
  import TrackDialog from './components/TrackDialog.svelte';
  import SelectionBar from './components/SelectionBar.svelte';
  import PromptDialog from './components/PromptDialog.svelte';
  import Home from './components/Home.svelte';
  import SignIn from './components/SignIn.svelte';
  import { auth, loadAuth } from './lib/auth.svelte.js';
  import QueuePanel from './components/QueuePanel.svelte';
  import NowPlaying from './components/NowPlaying.svelte';
  import { prepareSpotifySdk, sdkWanted } from './lib/spotifysdk.svelte.js';
  import CoverView from './components/CoverView.svelte';
  import PlayerDock from './components/PlayerDock.svelte';
  import JobStatus from './components/JobStatus.svelte';
  import Menu from './components/Menu.svelte';
  import Toasts from './components/Toasts.svelte';
  import { store } from './lib/store.svelte.js';
  import { player } from './lib/player.svelte.js';
  import { jobs } from './lib/jobs.svelte.js';
  import { copies } from './lib/copies.svelte.js';
  import { selection } from './lib/selection.svelte.js';
  import { isExternalDrag } from './lib/dnd.svelte.js';
  import { runUndo } from './lib/undo.js';
  import { ui, closeMenu, anyDialogOpen, toggleSidebar } from './lib/ui.svelte.js';
  import { confirmDeleteTracks, endReorder, finishSpotifySignIn, handleExternalDrop, openSettings, removeAt } from './lib/actions.js';
  import { isPlayable } from './lib/player.svelte.js';
  import { EDGE, closeOnBack, inSidewaysScroller, smallScreen, swipe } from './lib/input.js';
  import { recoverPlays } from './lib/listening.svelte.js';
  import { followWindows } from './lib/toplayer.js';
  import { toast } from './lib/toast.svelte.js';

  // Windows (and views) used now and then are loaded the first time they're needed, then kept:
  // the page starts with less to download and run. [whether it's wanted, how to load it]
  const later = {
    welcome: [() => store.loaded && !store.info.initialized, () => import('./components/Welcome.svelte')],
    stats: [() => store.view.kind === 'stats', () => import('./components/Stats.svelte')],
    settings: [() => ui.settings, () => import('./components/SettingsDialog.svelte')],
    startOver: [() => ui.startOver, () => import('./components/StartOverDialog.svelte')],
    autoLink: [() => ui.autoLink, () => import('./components/AutoLinkDialog.svelte')],
    batch: [() => ui.batch, () => import('./components/BatchAddDialog.svelte')],
    picker: [() => ui.picker, () => import('./components/FileBrowser.svelte')],
    linkSearch: [() => ui.linkSearch, () => import('./components/LinkSearch.svelte')],
    versions: [() => ui.versions, () => import('./components/VersionsDialog.svelte')],
    share: [() => ui.share, () => import('./components/ShareDialog.svelte')],
    syncSetup: [() => ui.syncSetup, () => import('./components/SyncSetupDialog.svelte')],
    restore: [() => ui.restore, () => import('./components/RestoreDialog.svelte')],
    review: [() => ui.review, () => import('./components/LinkReviewDialog.svelte')],
    spotifyConnect: [() => ui.spotifyConnect, () => import('./components/SpotifyConnectDialog.svelte')],
    importer: [() => ui.importer, () => import('./components/ImportDialog.svelte')],
    inbox: [() => ui.inbox, () => import('./components/InboxDialog.svelte')],
    shortcuts: [() => ui.shortcuts, () => import('./components/ShortcutsDialog.svelte')],
    copies: [() => ui.copies, () => import('./components/CopiesDialog.svelte')],
    history: [() => ui.history, () => import('./components/SpotifyHistoryDialog.svelte')],
    coverPicker: [() => ui.coverPicker, () => import('./components/CoverDialog.svelte')],
  };
  const loaded = $state({}); // name → component
  const loading = new Set();
  $effect(() => {
    for (const [name, [wanted, load]] of Object.entries(later)) {
      if (loaded[name] || loading.has(name) || !wanted()) continue;
      loading.add(name);
      load().then(
        (m) => (loaded[name] = m.default),
        (err) => {
          loading.delete(name); // (asked again next time)
          toast(`Couldn’t load that window: ${err.message}. Reload the page and try again.`, 'error');
        },
      );
    }
  });

  let main = $state();
  let scrolled = $state(false);

  onMount(async () => {
    await loadAuth(); // (with a password and no session, only the sign-in shows)
    if (auth.needed) return;
    store.refresh();
    jobs.poll(); // pick up a YouTube lookup that's still running
    copies.refresh(); // a network music folder: copies of its files on this computer
    finishSpotifySignIn(); // back from Spotify's sign-in page?
    recoverPlays(); // plays a closed tab (or a crash) didn't get to send, for Stats
  });

  $effect(() => {
    document.title = `${store.viewTitle} · Playlister`;
  });

  // (Windows keep clear of the player while it shows: --room in app.css.)
  $effect(() => {
    document.documentElement.classList.toggle('player-on', Boolean(player.currentId));
  });

  // What was playing last time comes back (paused where it was) once the library is here.
  $effect(() => {
    if (store.loaded && !store.error) untrack(() => player.restore());
  });

  // Spotify through your account (full tracks; spotifysdk.svelte.js): its player gets ready with
  // the page, so the first Spotify track doesn't wait for it.
  $effect(() => {
    if (store.loaded && sdkWanted()) untrack(() => prepareSpotifySdk());
  });

  // A phone's Back closes the sidebar or a panel that's open, rather than leaving the page. (Menus:
  // Menu.svelte; a cover shown large: CoverView.svelte. Windows close with Back by themselves, and
  // the full-screen player has a step in the history: ui.svelte.js.)
  $effect(() => {
    if (ui.sidebarOpen) return closeOnBack(() => (ui.sidebarOpen = false));
  });
  $effect(() => {
    if (ui.queueOpen) return closeOnBack(() => (ui.queueOpen = false));
  });
  $effect(() => {
    if (ui.nowPlaying) return closeOnBack(() => (ui.nowPlaying = false));
  });
  $effect(() => {
    if (ui.reorder) return closeOnBack(endReorder); // (reordering a playlist: Back is Done)
  });

  // ── Phones: a swipe to the right, from anywhere on the page, brings the sidebar in, following
  //    the finger; one back to the left (on it, or on the page it dims) puts it away. A track's
  //    own swipe to the right queues it (TrackList), except from near the left edge; what scrolls
  //    sideways (the source pills) keeps its swipes; the full-screen player has its own. ───────
  let drawerEl = null;
  let scrimEl = null;
  const drawerFree = () => !anyDialogOpen() && !ui.fullPlayer && !ui.queueOpen && !ui.nowPlaying && !ui.menu && !ui.reorder;
  function drawerAt(x, w) {
    // (x: how much of it shows, 0 to w)
    drawerEl.style.transition = scrimEl.style.transition = 'none';
    drawerEl.style.transform = `translateX(${x - w}px)`;
    scrimEl.style.opacity = String(x / w);
  }
  const drawerSwipe = swipe({
    dirs: () => (ui.sidebarOpen ? ['left'] : ['right']),
    start(e) {
      if (!smallScreen() || !drawerFree() || e.target.closest('.player, input, textarea, select, [contenteditable]')) return false;
      drawerEl = document.querySelector('.shell > .sidebar');
      scrimEl = document.querySelector('.shell > .scrim');
      if (!drawerEl || !scrimEl) return false;
      if (ui.sidebarOpen) return Boolean(e.target.closest('.sidebar, .scrim'));
      if (e.clientX <= EDGE) return true;
      return !e.target.closest('.list-body .row') && !inSidewaysScroller(e.target);
    },
    move({ dx }) {
      const w = drawerEl.offsetWidth;
      drawerAt(ui.sidebarOpen ? Math.min(w, Math.max(0, w + dx)) : Math.min(w, Math.max(0, dx)), w);
    },
    end({ dx, v, cancelled }) {
      const w = drawerEl.offsetWidth;
      const open = ui.sidebarOpen ? cancelled || !(dx < -w * 0.3 || v < -0.35) : !cancelled && (dx > w * 0.35 || v > 0.35);
      // (From where the finger left it, it slides the rest of the way.)
      drawerEl.style.transition = scrimEl.style.transition = '';
      drawerEl.style.transform = '';
      scrimEl.style.opacity = '';
      ui.sidebarOpen = open;
    },
  });

  // Picked rows follow their tracks when the list changes under them (Spotify Sync, another device):
  // Delete then removes what you picked, not what moved into its place.
  selection.idAt = (pos) => store.baseTracks[pos - 1]?.id ?? null;
  $effect(() => {
    const tracks = store.baseTracks;
    untrack(() => selection.follow(tracks));
  });

  let viewEl = $state();
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  function onhashchange() {
    selection.clear();
    store.setRoute();
    main?.scrollTo({ top: 0 });
    // The new page comes in with a short fade (opacity and position only: cheap even for long lists).
    if (!calm.matches) {
      tick().then(() =>
        viewEl?.animate(
          [
            { opacity: 0, transform: 'translateY(6px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 180, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
        ),
      );
    }
    ui.sidebarOpen = false;
    if (ui.renaming?.where === 'hero') ui.renaming = null; // (the header shows another list now; a sidebar row stays)
    ui.nowPlaying = false;
    ui.reorder = null; // (startReorder for another playlist sets it again, after this)
    closeMenu();
  }

  // A menu closes when the window gets wider or narrower (where it pointed has moved). Not when
  // it only gets taller or shorter: on a phone that's the keyboard coming up (a menu's search
  // box) or the address bar sliding away.
  let lastWidth = typeof window === 'undefined' ? 0 : window.innerWidth;
  function onresize() {
    if (window.innerWidth === lastWidth) return;
    lastWidth = window.innerWidth;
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
    if (!typing && !mod && e.key === '?') {
      e.preventDefault();
      ui.shortcuts = true;
    } else if (!typing && mod && e.key.toLowerCase() === 'a' && store.visible.length) {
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
    } else if (e.key === 'Escape' && !typing && ui.reorder) {
      endReorder();
    } else if (e.key === '/' && !typing) {
      e.preventDefault();
      // (In the playlist header: SearchBox. From Home or Stats, which have none: All tracks', then.)
      const box = document.getElementById('track-search');
      if (box) box.focus();
      else {
        location.hash = '#/all';
        tick().then(() => setTimeout(() => document.getElementById('track-search')?.focus(), 50));
      }
    } else if (e.key === 'Escape' && target?.id === 'track-search') {
      store.query = '';
      target.blur();
    } else if (!typing && mod && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      toggleSidebar();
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

<svelte:window {onhashchange} {onfocus} {onkeydown} {onresize} />

{#if auth.needed}
  <SignIn />
{:else if store.loaded && !store.info.initialized}
  {#if loaded.welcome}<loaded.welcome />{/if}
{:else}
<div
  {@attach drawerSwipe}
  class={[
    'shell',
    {
      'has-player': player.currentId,
      'is-paused': player.paused,
      'sidebar-open': ui.sidebarOpen,
      'sidebar-hidden': ui.sidebarHidden,
    },
  ]}
>
  <!-- (With the keyboard: past the sidebar's playlists, straight to the page. Its link is the route,
       so it moves the focus itself rather than follow an #anchor.) -->
  <a
    class="skip"
    href={location.hash || '#/'}
    onclick={(e) => {
      e.preventDefault();
      main?.focus();
    }}>Skip to content</a
  >
  <Sidebar />
  <button class="scrim" aria-label="Close sidebar" tabindex="-1" onclick={() => (ui.sidebarOpen = false)}></button>

  <!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
  <main
    bind:this={main}
    tabindex="-1"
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
          <span>Audio files from your local music folder, or a Spotify, YouTube, Bandcamp or SoundCloud link</span>
        </div>
      </div>
    {/if}
    <header class="topbar">
      <button class="icon-btn menu-btn" aria-label="Open sidebar" onclick={() => (ui.sidebarOpen = true)}>
        <Icon name="menu" />
      </button>
      <button
        class="icon-btn side-btn"
        aria-label={ui.sidebarHidden ? 'Show the sidebar' : 'Hide the sidebar'}
        title="{ui.sidebarHidden ? 'Show' : 'Hide'} the sidebar ({navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl'}+B)"
        aria-pressed={!ui.sidebarHidden}
        onclick={toggleSidebar}
      >
        <Icon name="sidebar" />
      </button>
      <span class="spacer"></span>
      <button class="icon-btn" title="Settings" aria-label="Settings" onclick={openSettings}><Icon name="settings" /></button>
    </header>

    <div class="view" bind:this={viewEl}>
      {#if store.view.kind === 'home'}
        <Home />
      {:else if store.view.kind === 'stats'}
        {#if loaded.stats}<loaded.stats />{/if}
      {:else}
        <Hero />
        <TrackList />
      {/if}
    </div>
  </main>

  <!-- (These stay usable while a window is open: they move into it. See toplayer.js.) -->
  <div class="layer" {@attach followWindows}><Player /></div>
</div>
<PlayerDock />
<SelectionBar />
<JobStatus />
{/if}

<TrackDialog />
{#if loaded.settings}<loaded.settings />{/if}
{#if loaded.startOver}<loaded.startOver />{/if}
{#if loaded.autoLink}<loaded.autoLink />{/if}
{#if loaded.batch}<loaded.batch />{/if}
<PromptDialog />
{#if loaded.picker}<loaded.picker />{/if}
{#if loaded.linkSearch}<loaded.linkSearch />{/if}
{#if loaded.versions}<loaded.versions />{/if}
{#if loaded.share}<loaded.share />{/if}
{#if loaded.syncSetup}<loaded.syncSetup />{/if}
{#if loaded.restore}<loaded.restore />{/if}
{#if loaded.review}<loaded.review />{/if}
{#if loaded.spotifyConnect}<loaded.spotifyConnect />{/if}
<div class="layer" {@attach followWindows}><QueuePanel /></div>
{#if loaded.importer}<loaded.importer />{/if}
{#if loaded.inbox}<loaded.inbox />{/if}
{#if loaded.shortcuts}<loaded.shortcuts />{/if}
{#if loaded.copies}<loaded.copies />{/if}
{#if loaded.history}<loaded.history />{/if}
{#if loaded.coverPicker}<loaded.coverPicker />{/if}
<div class="layer" {@attach followWindows}><NowPlaying /></div>
<div class="layer" {@attach followWindows}><CoverView /></div>
<div class="layer" {@attach followWindows}><Menu /></div>
<Toasts />

<style>
  .layer {
    display: contents;
  }
  .shell {
    display: grid;
    grid-template-columns: var(--sidebar-w) minmax(0, 1fr);
    height: 100dvh;
    transition: height 0.32s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .shell.has-player {
    height: calc(100dvh - var(--player-h));
  }
  /* The sidebar put away: the list takes the whole width. */
  .shell.sidebar-hidden {
    grid-template-columns: minmax(0, 1fr);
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

  .side-btn {
    margin-left: -10px;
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
    /* (Sideways swipes are the page's: from the left edge, the sidebar; on a track, the queue.) */
    .view,
    .topbar {
      touch-action: pan-y pinch-zoom;
    }
    .scrim {
      touch-action: none;
    }
    .topbar {
      gap: 8px;
      padding: 0 12px;
    }
    .side-btn {
      display: none;
    }
  }
  /* Shown only when the keyboard reaches it (the first thing a Tab gets to). */
  .skip {
    position: fixed;
    top: -60px;
    left: 12px;
    z-index: 100;
    padding: 10px 14px;
    border-radius: 10px;
    background: var(--panel-2);
    box-shadow: 0 8px 24px -6px rgb(0 0 0 / 0.6);
    color: var(--text);
    font-size: 13.5px;
    font-weight: 600;
  }
  .skip:focus-visible {
    top: 12px;
  }
  main:focus {
    outline: none;
  }
</style>
