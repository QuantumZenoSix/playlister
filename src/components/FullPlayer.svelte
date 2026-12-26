<script>
  import { untrack } from 'svelte';
  import { fly } from 'svelte/transition';
  import Icon from './Icon.svelte';
  import TrackArt from './TrackArt.svelte';
  import SeekBar from './SeekBar.svelte';
  import { waves } from '../lib/waveform.svelte.js';
  import { player, playableSources, spotifyPlayback } from '../lib/player.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { ui, openMenu, closeFullPlayer, anyDialogOpen, toggleTimeLeft } from '../lib/ui.svelte.js';
  import { sourceMeta } from '../lib/sources.js';
  import { addTracks, editTrack, openVersions, playlistTargets, promptNewPlaylist, shareTrack, trackLinks } from '../lib/actions.js';
  import { fmtTime, hue, playlistHref } from '../lib/util.js';
  import { swallowNextClick } from '../lib/input.js';
  import ArtistLinks from './ArtistLinks.svelte';
  import { artistHref } from '../lib/names.js';

  /**
   * The full-screen player (phones; the mini player opens it, like Spotify's): big artwork (or the
   * YouTube video, when it shows), seek, the controls, and what's playing from where. Swipe down,
   * the ⌄ button, Esc or the phone's Back button close it. Swiping the artwork (or the title)
   * sideways goes to the next or the previous track.
   */
  const track = $derived(player.current);
  const open = $derived(ui.fullPlayer && Boolean(track));
  const via = $derived(player.source ? sourceMeta(player.source) : null);
  const docked = $derived(player.dockable);
  const links = $derived(trackLinks(track, player.source));
  const from = $derived(player.context.playlistId ? store.listById.get(player.context.playlistId) : null);
  const tint = $derived(hue(track?.album || track?.title || ''));

  let scrub = $state(null); // seconds, while dragging the seek bar
  const shown = $derived(scrub ?? player.time);

  // (Its seek bar shows the waveform: a local file's is measured now, if it hasn't been; on a
  // network share, once its copy on this computer is there.)
  $effect(() => {
    if (open && track) {
      void track.local_copy;
      untrack(() => waves.want(track));
    }
  });

  // (Nothing playing any more, or a window opening: it closes.)
  $effect(() => {
    if (ui.fullPlayer && (!player.currentId || anyDialogOpen())) untrack(() => closeFullPlayer());
  });

  function close() {
    closeFullPlayer();
  }
  function goTo(href) {
    closeFullPlayer({ leaving: true });
    location.hash = href;
  }
  const mainArtist = (t) => store.artists.first(t?.artist);
  /** A link's click: this view closes, then the page opens (see goTo). */
  const follow = (e) => {
    e.preventDefault();
    goTo(e.currentTarget.getAttribute('href'));
  };

  function menu(e) {
    const t = track;
    if (!t) return;
    const sources = playableSources(t);
    openMenu(
      e.currentTarget,
      [
        ...(sources.length > 1
          ? [
              {
                label: 'Play from',
                icon: 'wave',
                items: sources.map((s) => ({
                  label: sourceMeta(s).label,
                  icon: sourceMeta(s).icon,
                  hint: s === 'spotify' && spotifyPlayback.previews ? 'Only a preview here' : undefined,
                  checked: player.source === s,
                  run: () => player.toggle(t, s),
                })),
              },
            ]
          : []),
        {
          label: 'Add to playlist',
          icon: 'list-plus',
          search: true,
          items: () =>
            playlistTargets((target) => (target ? addTracks(target, [t.id]) : promptNewPlaylist({ trackIds: [t.id] })), {
              checked: new Set(t.playlists ?? []),
            }),
        },
        { label: 'About this track', icon: 'help', run: () => (ui.nowPlaying = true) },
        ...(from ? [{ label: `Go to ${from.name}`, icon: 'library', run: () => goTo(playlistHref(from.id)) }] : []),
        ...(mainArtist(t) ? [{ label: `More by ${mainArtist(t)}`, icon: 'artist', run: () => goTo(artistHref(mainArtist(t))) }] : []),
        ...(t.album ? [{ label: 'Go to album', hint: t.album, icon: 'disc', run: () => goTo(store.albumHrefOf(t)) }] : []),
        ...(t.title ? [{ label: 'Other versions…', hint: 'live, acoustic, remixes…', icon: 'versions', run: () => openVersions(t, player.context.playlistId ?? null, { back: true }) }] : []),
        '-',
        { label: 'Edit details…', icon: 'edit', run: () => editTrack(t) },
        { label: 'Choose cover…', icon: 'image', run: () => (ui.coverPicker = { trackId: t.id }) },
        '-',
        { label: 'Close player', icon: 'x', run: () => player.close() },
      ],
      { head: { track: t } },
    );
  }

  function onkeydown(e) {
    if (e.key !== 'Escape' || !open || e.defaultPrevented || ui.menu || ui.nowPlaying || ui.queueOpen) return;
    e.preventDefault();
    close();
  }

  // ── Swipes: down (the top bar, the artwork) closes it; sideways (the artwork, the title) goes
  //    to the next track (to the left) or the previous one (to the right), like Spotify's. The
  //    first few pixels decide which way a press goes; until then it's still a tap. ──────────
  const GAP = 24; // px between the artwork and its neighbours while swiping (.side, below)
  const SLIDE = 220; // ms (.strip.settling, below)
  let dy = $state(0);
  let dx = $state(0);
  let settling = $state(false); // (sliding into place: back, or on to a neighbour)
  let peek = $state.raw(null); // { prev, next }: the tracks beside this one, shown while swiping
  let press = null; // { id, x, y, t, el, axis, sideways, down, lastX, lastT, v }

  function onpress(e, { sideways = false, down = false } = {}) {
    if (e.button > 0 || press || settling || e.target.closest('button:not(.names-btn), a, input')) return;
    const now = performance.now();
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: now, el: e.currentTarget, axis: null, sideways, down, lastX: e.clientX, lastT: now, v: 0 };
  }
  function onmove(e) {
    const p = press;
    if (!p || e.pointerId !== p.id) return;
    const mx = e.clientX - p.x;
    const my = e.clientY - p.y;
    if (!p.axis) {
      if (Math.hypot(mx, my) < 8) return;
      p.axis = p.sideways && Math.abs(mx) > Math.abs(my) ? 'x' : p.down ? 'y' : 'none';
      if (p.axis === 'none') return;
      p.el.setPointerCapture?.(e.pointerId);
      if (p.axis === 'x') peek = { prev: player.peekPrev(), next: player.peekNext };
    }
    if (p.axis === 'y') dy = Math.max(0, my);
    else if (p.axis === 'x') {
      // (Toward nothing, no track that way: it only gives a little.)
      dx = (mx < 0 ? peek.next : peek.prev) ? mx : mx * 0.25;
      const now = performance.now();
      p.v = 0.6 * ((e.clientX - p.lastX) / Math.max(1, now - p.lastT)) + 0.4 * p.v; // px/ms, smoothed
      p.lastX = e.clientX;
      p.lastT = now;
    }
  }
  function onlift(e) {
    const p = press;
    if (!p || e.pointerId !== p.id) return;
    press = null;
    const cancelled = e.type === 'pointercancel';
    if (p.axis === 'x' || p.axis === 'y') swallowNextClick(); // (a swipe that began on the title isn't a tap on it)
    if (p.axis === 'y') {
      const fast = dy / Math.max(1, performance.now() - p.t) > 0.6; // (a flick)
      if (!cancelled && (dy > 120 || (fast && dy > 40))) close();
      dy = 0;
    } else if (p.axis === 'x') {
      const held = performance.now() - p.lastT > 120; // (stopped before letting go: no flick)
      settle(cancelled || held ? 0 : p.v, cancelled);
    }
  }
  /** Lets go of a sideways swipe: far enough (or flicked), on to that track; else back. */
  function settle(v, cancelled) {
    const toNext = dx < 0;
    const to = toNext ? peek?.next : peek?.prev;
    const width = art?.clientWidth || innerWidth;
    const flicked = Math.abs(v) > 0.4 && Math.abs(dx) > 30 && Math.sign(v) === Math.sign(dx);
    const go = !cancelled && Boolean(to) && (Math.abs(dx) > width * 0.3 || flicked);
    settling = true;
    dx = go ? (toNext ? -1 : 1) * (width + GAP) : 0;
    setTimeout(() => {
      // (The neighbour now sits where the artwork was: it becomes the track, and nothing moves.)
      if (go) toNext ? player.next() : player.prev({ restart: false });
      settling = false;
      dx = 0;
      peek = null;
    }, SLIDE);
  }

  // ── The YouTube / Spotify player, shown over the artwork ─────────────────
  // (It stays where it lives, in the dock: moving an iframe reloads it. The dock moves on screen,
  // by CSS, to where the artwork is: PlayerDock reads --fp-art-*.)
  let art = $state();
  function place() {
    if (!art) return;
    const root = document.documentElement;
    const r = art.getBoundingClientRect();
    root.style.setProperty('--fp-art-top', `${r.top}px`);
    root.style.setProperty('--fp-art-left', `${r.left}px`);
    root.style.setProperty('--fp-art-size', `${r.width}px`);
    root.classList.toggle('fp-open', r.width > 0); // (no artwork shown, a phone on its side: the dock stays put)
  }
  $effect(() => {
    if (!open || !art) return;
    place();
    const ro = new ResizeObserver(place);
    ro.observe(art);
    const scroller = art.parentElement;
    scroller.addEventListener('scroll', place, { passive: true });
    addEventListener('resize', place);
    return () => {
      ro.disconnect();
      scroller.removeEventListener('scroll', place);
      removeEventListener('resize', place);
      document.documentElement.classList.remove('fp-open');
    };
  });
  // (It follows the artwork while you swipe the player down, too.)
  $effect(() => {
    void dy;
    if (open) requestAnimationFrame(place);
  });
</script>

<svelte:window {onkeydown} />

{#if open}
  <div
    class={['fp', { moving: dy > 0 }]}
    role="dialog"
    aria-label="Now playing"
    style:--h={tint}
    style:transform={dy ? `translateY(${dy}px)` : null}
    transition:fly={{ y: 600, duration: 280, opacity: 1 }}
    onintroend={place}
  >
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <header onpointerdown={(e) => onpress(e, { down: true })} onpointermove={onmove} onpointerup={onlift} onpointercancel={onlift}>
      <button class="icon-btn" aria-label="Close the player view" title="Close" onclick={close}><Icon name="chevron-down" /></button>
      <div class="from">
        {#if player.context.label}
          <small>{from ? 'Playing from playlist' : player.from === 'queue' ? 'Playing from your queue' : 'Playing from'}</small>
          {#if player.contextHref}
            <button class="from-name" onclick={() => goTo(player.contextHref)}>{from?.name ?? player.context.label}</button>
          {:else}
            <span class="from-name">{player.context.label}</span>
          {/if}
        {/if}
      </div>
      <button class="icon-btn" aria-label="More" title="More" onclick={menu}><Icon name="more" /></button>
    </header>

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="art-area"
      bind:this={art}
      onpointerdown={(e) => onpress(e, { sideways: true, down: true })}
      onpointermove={onmove}
      onpointerup={onlift}
      onpointercancel={onlift}
    >
      <div class={['strip', { settling }]} style:transform={dx ? `translateX(${dx}px)` : null}>
        {#if peek?.prev}<div class="side before" aria-hidden="true"><TrackArt track={peek.prev} size={480} /></div>{/if}
        <TrackArt {track} size={480} />
        {#if peek?.next}<div class="side after" aria-hidden="true"><TrackArt track={peek.next} size={480} /></div>{/if}
      </div>
    </div>

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="meta" onpointerdown={(e) => onpress(e, { sideways: true })} onpointermove={onmove} onpointerup={onlift} onpointercancel={onlift}>
      <div class="names">
        <button class="names-btn" title="About this track" onclick={() => (ui.nowPlaying = true)}><b>{track.title || 'Untitled'}</b></button>
        <span class="by"
          ><ArtistLinks field={track.artist} onclick={follow} />{#if track.album}{' · '}<a
              class="album"
              href={store.albumHrefOf(track)}
              title="Your tracks from {track.album}"
              onclick={follow}>{track.album}</a
            >{/if}</span
        >
      </div>
      <button
        class="icon-btn"
        aria-label="Share"
        title={links.length ? 'Copy a link to share' : 'Nothing to share: only a local file'}
        disabled={!links.length}
        onclick={(e) => shareTrack(e.currentTarget, track, player.source)}
      >
        <Icon name="share" />
      </button>
    </div>

    <div class="seek-wrap">
      <SeekBar
        size="lg"
        time={player.time}
        duration={player.duration}
        playing={!player.paused && !player.loading && !player.parked}
        onseek={(s) => player.seek(s)}
        loaded={player.loaded}
        hue={tint}
        wave={waves.of(track)}
        bind:scrub
      />
      <div class={['times', { scrubbing: scrub != null }]}>
        <span>{fmtTime(shown)}</span>
        <button
          class="length"
          aria-label={ui.timeLeft ? 'Time left: show the length instead' : 'Length: show the time left instead'}
          onclick={toggleTimeLeft}
          >{ui.timeLeft && player.duration ? `-${fmtTime(Math.max(0, player.duration - shown))}` : fmtTime(player.duration)}</button
        >
      </div>
    </div>

    <div class="controls">
      <button class="icon-btn big" aria-label="Previous" onclick={() => player.prev()}><Icon name="prev" /></button>
      <button class="play" aria-label={player.paused ? 'Play' : 'Pause'} onclick={() => player.toggle()}>
        <Icon name={player.paused ? 'play' : 'pause'} />
      </button>
      <button class="icon-btn big" aria-label="Next" disabled={!player.hasNext} onclick={() => player.next()}><Icon name="next" /></button>
    </div>

    <div class="bottom">
      {#if via}
        <button class={['via', { loading: player.loading }]} style:--c={via.color} onclick={() => (ui.nowPlaying = true)}>
          <Icon name={via.icon} />{player.loading ? `Loading from ${via.label}…` : player.parked ? `Where you left off · ${via.label}` : `via ${via.label}`}
        </button>
      {/if}
      <span class="grow"></span>
      {#if docked && !player.parked}
        <button
          class={['icon-btn', { on: !player.dockHidden }]}
          aria-pressed={!player.dockHidden}
          aria-label={player.dockHidden ? `Show ${via.label}’s player` : `Hide ${via.label}’s player`}
          title={player.dockHidden ? `Show ${via.label}’s player` : `Hide ${via.label}’s player`}
          onclick={() => player.toggleDock()}
        >
          <Icon name="pip" />
        </button>
      {/if}
      <button
        class="icon-btn"
        aria-label="Other versions: live, acoustic, demos, remixes"
        title="Other versions"
        disabled={!track.title}
        onclick={() => openVersions(track, player.context.playlistId ?? null, { back: true })}
      >
        <Icon name="versions" />
      </button>
            <button class={['icon-btn queue', { on: ui.queueOpen }]} aria-label="Queue" title="Queue" onclick={() => (ui.queueOpen = true)}>
        <Icon name="queue" />
        {#if player.upNext.length}<span class="badge">{player.upNext.length}</span>{/if}
      </button>
    </div>
  </div>
{/if}

<style>
  .fp {
    position: fixed;
    inset: 0;
    z-index: 46; /* over the player bar, the selection bar and the job chip; under the queue (48), the panel about the track (49), menus */
    display: flex;
    flex-direction: column;
    gap: 14px;
    overflow-x: hidden; /* (the neighbours beside the artwork, while swiping) */
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: max(10px, env(safe-area-inset-top)) 22px max(18px, env(safe-area-inset-bottom));
    background:
      linear-gradient(180deg, hsl(var(--h) 42% 24%) 0%, hsl(var(--h) 30% 12%) 45%, #0b0b0e 85%),
      #0b0b0e;
    transition: transform 0.22s ease;
  }
  .fp.moving {
    transition: none;
  }
  header {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    margin: 0 -10px;
    touch-action: none; /* (a swipe down here closes it) */
  }
  header .icon-btn {
    width: 44px;
    height: 44px;
    font-size: 22px;
  }
  .from {
    display: grid;
    flex: 1;
    justify-items: center;
    min-width: 0;
    text-align: center;
  }
  .from small {
    color: var(--text-2);
    font-size: 10.5px;
    font-weight: 600;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
  .from-name {
    max-width: 100%;
    overflow: hidden;
    color: var(--text);
    font-size: 13.5px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .art-area {
    flex: none;
    width: min(100%, calc(100dvh - 400px), 520px);
    aspect-ratio: 1;
    margin: auto; /* (in the middle of the room left) */
    touch-action: none; /* (swipes: down closes it, sideways changes track) */
  }
  .strip {
    position: relative;
    width: 100%;
    height: 100%;
  }
  .strip.settling {
    transition: transform 0.22s cubic-bezier(0.2, 0.7, 0.3, 1); /* (SLIDE) */
  }
  .side {
    position: absolute;
    top: 0;
    width: 100%;
    height: 100%;
  }
  .side.before {
    right: calc(100% + 24px); /* (GAP) */
  }
  .side.after {
    left: calc(100% + 24px);
  }
  .art-area :global(.art) {
    width: 100%;
    height: 100%;
    border-radius: 14px;
    box-shadow: 0 30px 70px -20px rgb(0 0 0 / 0.8);
  }
  .art-area :global(.art svg) {
    font-size: 30%;
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 10px;
    touch-action: pan-y; /* (sideways: the next or previous track; up and down still scrolls) */
  }
  .names {
    display: grid;
    flex: 1;
    min-width: 0;
    text-align: left;
  }
  .names-btn {
    display: grid;
    min-width: 0;
    text-align: left;
  }
  .names b,
  .names .by {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .names b {
    font-size: 21px;
    font-weight: 700;
    letter-spacing: -0.01em;
  }
  .names .by {
    color: var(--text-2);
    font-size: 14.5px;
  }
  .album {
    color: inherit;
    text-underline-offset: 2px;
  }
  .album:hover {
    color: var(--text);
    text-decoration: underline;
  }
  .meta .icon-btn {
    width: 44px;
    height: 44px;
    font-size: 20px;
  }
  .seek-wrap {
    display: grid;
    gap: 2px;
  }
  .times {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-top: -4px;
    color: var(--text-2);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .length {
    padding: 0 0 0 16px; /* (a bigger target for a thumb) */
    color: inherit;
    font: inherit;
    line-height: inherit;
  }
  .times.scrubbing span:first-child {
    color: var(--text);
    font-weight: 600;
  }
  .controls {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 28px;
  }
  .icon-btn.big {
    width: 56px;
    height: 56px;
    font-size: 28px;
  }
  .play {
    display: grid;
    place-items: center;
    width: 72px;
    height: 72px;
    border-radius: 50%;
    background: #f2f2f5;
    color: #0b0b0e;
    font-size: 28px;
  }
  .play:active {
    transform: scale(0.96);
  }
  .bottom {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
  }
  .bottom .icon-btn {
    position: relative;
    width: 44px;
    height: 44px;
    font-size: 20px;
  }
  .bottom .icon-btn.on {
    color: var(--accent-2);
  }
  .via {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    overflow: hidden;
    color: var(--text-2);
    font-size: 12.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .via :global(svg) {
    flex: none;
    color: var(--c);
  }
  .via.loading {
    animation: blink 1.2s ease-in-out infinite;
  }
  @keyframes blink {
    50% {
      opacity: 0.45;
    }
  }
  .grow {
    flex: 1;
  }
  .badge {
    position: absolute;
    top: 4px;
    right: 2px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 8px;
    background: var(--accent);
    color: #fff;
    font-size: 10px;
    font-weight: 700;
    line-height: 16px;
    text-align: center;
  }
  /* A phone on its side: no room for the artwork. */
  @media (max-height: 520px) {
    .art-area {
      display: none;
    }
    .fp {
      justify-content: center;
    }
  }
  /* (Only on phone-sized screens: the player bar has it all on larger ones.) */
  @media (min-width: 761px) {
    .fp {
      display: none;
    }
  }
</style>
