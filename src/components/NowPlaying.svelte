<script>
  import { untrack } from 'svelte';
  import { fly } from 'svelte/transition';
  import Icon from './Icon.svelte';
  import TrackArt from './TrackArt.svelte';
  import Cover from './Cover.svelte';
  import ArtistArt from './ArtistArt.svelte';
  import { player, canPlayFrom } from '../lib/player.svelte.js';
  import { store } from '../lib/store.svelte.js';
  import { ui } from '../lib/ui.svelte.js';
  import { sourceBlocked, sourceHref, sourceMeta, sourceReason } from '../lib/sources.js';
  import { bigCover } from '../lib/covers.js';
  import { fmtTime, playlistHref } from '../lib/util.js';
  import PlaylistCover from './PlaylistCover.svelte';
  import { editTrack } from '../lib/actions.js';
  import { copies } from '../lib/copies.svelte.js';
  import { swallowNextClick, swipe } from '../lib/input.js';
  import ArtistLinks from './ArtistLinks.svelte';
  import { artistHref } from '../lib/names.js';

  /**
   * More about the playing track (the player's artist, album or "via"): its details, every source
   * it has (the one playing, the others to switch to, the ones that won't play here and why), links
   * out, where it's playing from and the playlists it's in. Closes on a click outside, or Esc.
   */
  let panel = $state();
  const track = $derived(player.current);
  // Where its local file plays from (a network share's copies): asked for afresh when the panel opens.
  const copyNote = $derived(copies.note(track));
  const localKey = $derived(track?.local || null);
  $effect(() => {
    if (!ui.nowPlaying || !localKey) return;
    untrack(() => {
      if (!copies.on) return;
      copies.refresh();
      store.followChanges(0);
    });
  });
  const SOURCES = ['spotify', 'youtube', 'bandcamp', 'soundcloud', 'local'];

  const sources = $derived(
    track
      ? SOURCES.filter((s) => track[s]).map((s) => ({
          s,
          meta: sourceMeta(s),
          playing: player.source === s,
          can: canPlayFrom(track, s),
          href: s === 'local' ? null : sourceHref(s, track[s]),
          why: sourceBlocked(track, s) ? sourceReason(track, s) : s === 'local' && track.local_status !== 'ok' ? 'the file wasn’t found' : '',
        }))
      : [],
  );
  const lists = $derived((track?.playlists ?? []).map((id) => ({ id, name: store.playlistName(id) })).filter((l) => l.name));
  const spotifyPage = (kind) => `/api/go/spotify/${kind}/${encodeURIComponent(track.id)}`;
  const mainArtist = $derived(store.artists.first(track?.artist));
  const close = () => (ui.nowPlaying = false);

  function showCover() {
    if (track?.cover) ui.coverView = { src: bigCover(track.cover), small: track.cover, title: track.title, track };
  }

  // A press outside closes it, and does only that (it doesn't play the track under it, say).
  function onwindowdown(e) {
    // (Not a press on the cover shown large over it: that closes the cover, and this stays.)
    if (ui.nowPlaying && panel && !panel.contains(e.target) && !e.target.closest?.('.menu, .lightbox')) {
      close();
      swallowNextClick();
    }
  }
  function onkeydown(e) {
    if (e.key === 'Escape' && ui.nowPlaying && !ui.coverView && !ui.menu) {
      e.preventDefault(); // (opened over a window: Esc closes this, not the window too)
      close();
    }
  }

  // A finger's swipe down on its top (the cover, the title) puts it away, following the finger.
  const panelSwipe = swipe({
    dirs: ['down'],
    move({ dy }) {
      if (!panel) return;
      panel.style.transition = 'none';
      panel.style.transform = `translateY(${Math.max(0, dy)}px)`;
    },
    end({ dy, v, cancelled }) {
      if (!panel) return;
      const go = !cancelled && (dy > 70 || (v > 0.4 && dy > 24));
      panel.style.transition = go ? '' : 'transform 0.2s ease';
      if (go) ui.nowPlaying = false;
      else panel.style.transform = '';
    },
  });
</script>

<svelte:window onpointerdown={onwindowdown} {onkeydown} />

{#if ui.nowPlaying && track}
  <div class="panel" bind:this={panel} role="dialog" aria-label="About the playing track" transition:fly={{ y: 12, duration: 160 }}>
    <header {@attach panelSwipe}>
      {#if track.cover}
        <button class="art" title="Show the cover larger" onclick={showCover}><TrackArt {track} size={96} /></button>
      {:else}
        <Cover name={track.album || track.title} size="sm" />
      {/if}
      <div class="what">
        <b class="title">{track.title}</b>
        {#if track.artist}<span class="by"
            ><ArtistArt name={track.artist} title={track.title} size="mini" /><span class="names"><ArtistLinks field={track.artist} onclick={close} /></span></span
          >{/if}
        {#if track.album}<a class="dim album" href={store.albumHrefOf(track)} title="Your tracks from {track.album}" onclick={close}>{track.album}</a>{/if}
        <span class="dim small">
          {Number(track.duration) > 0 ? fmtTime(Number(track.duration)) : ''}{track.added_at ? `${Number(track.duration) > 0 ? ' · ' : ''}added ${track.added_at}` : ''}
        </span>
      </div>
      <button class="icon-btn xs x" aria-label="Close" onclick={close}><Icon name="x" /></button>
    </header>

    <section>
      <h4>Plays from</h4>
      <ul class="sources">
        {#each sources as src (src.s)}
          <li class={{ playing: src.playing, blocked: !src.can }} style:--c={src.meta.color}>
            <span class="ico"><Icon name={src.meta.icon} /></span>
            <span class="name">
              {src.meta.label}
              {#if src.playing}<em>playing now</em>{:else if !src.can}<em title={src.why}>won’t play: {src.why}</em>{/if}
              {#if src.s === 'local'}
                <small class="path">{track.local}</small>
                {#if copyNote}<small class="where">{copyNote}</small>{/if}
              {/if}
            </span>
            {#if src.can && !src.playing}
              <button class="btn ghost sm" onclick={() => player.play(track, undefined, { source: src.s })}>Play from here</button>
            {/if}
            {#if src.href}
              <a class="icon-btn xs" href={src.href} target="_blank" rel="noopener noreferrer" title="Open on {src.meta.label}"><Icon name="external" /></a>
            {/if}
          </li>
        {/each}
      </ul>
    </section>

    {#if player.contextHref || lists.length}
      <section>
        {#if player.contextHref}
          <h4>Playing from</h4>
          <p><a class="list" href={player.contextHref} onclick={close}>{player.context.label}</a></p>
        {/if}
        {#if lists.length}
          <h4>In {lists.length === 1 ? 'a playlist' : `${lists.length} playlists`}</h4>
          <p class="tags">
            {#each lists.slice(0, 8) as l (l.id)}
              <a class="tag" href={playlistHref(l.id)} title={l.name} onclick={close}><PlaylistCover id={l.id} name={l.name} size="tiny" /><span>{l.name}</span></a>
            {/each}
            {#if lists.length > 8}<span class="dim small">and {lists.length - 8} more</span>{/if}
          </p>
        {/if}
      </section>
    {/if}

    <footer>
      {#if mainArtist}<a class="btn ghost sm" href={artistHref(mainArtist)} title="Your tracks by {mainArtist}" onclick={close}><Icon name="artist" /><span class="t">More by {mainArtist}</span></a>{/if}
      {#if track.artist}<a class="btn ghost sm" href={spotifyPage('artist')} target="_blank" rel="noopener noreferrer"><Icon name="spotify" />Artist</a>{/if}
      {#if track.album}<a class="btn ghost sm" href={spotifyPage('album')} target="_blank" rel="noopener noreferrer"><Icon name="spotify" />Album</a>{/if}
      <button class="btn ghost sm" onclick={() => (close(), (ui.coverPicker = { trackId: track.id }))}><Icon name="image" />Choose cover…</button>
      {#if store.byId.has(track.id)}<button class="btn ghost sm" onclick={() => (close(), editTrack(store.byId.get(track.id)))}><Icon name="edit" />Details…</button>{/if}
    </footer>
  </div>
{/if}

<style>
  .panel {
    position: fixed;
    left: 12px;
    bottom: calc(var(--player-h) + 10px);
    z-index: 49; /* over the job chip, selection bar, full-screen player and queue; under menus (50+) and toasts */
    display: grid;
    grid-template-columns: minmax(0, 1fr); /* (never wider than itself: a long name wraps or is cut, it doesn't widen it) */
    gap: 4px;
    width: min(480px, calc(100vw - 24px));
    max-height: calc(100dvh - var(--player-h) - 30px);
    overflow-y: auto;
    padding: 14px 14px 12px;
    border: 1px solid var(--border-2);
    border-radius: 16px;
    background: #17171c;
    box-shadow: 0 24px 60px -12px rgb(0 0 0 / 0.75);
  }
  header {
    display: flex;
    align-items: flex-start;
    gap: 14px;
  }
  /* (Touch: a swipe down from here closes it.) */
  @media (hover: none) {
    header {
      touch-action: none;
    }
  }
  .art {
    flex: none;
    display: grid;
    border-radius: 10px;
  }
  .art:hover {
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 70%, transparent);
  }
  .what {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    padding-top: 2px;
    font-size: 13px;
  }
  /* (Long titles and names wrap rather than being cut off.) */
  .what > * {
    overflow-wrap: anywhere;
  }
  .title {
    font-size: 15px;
    font-weight: 700;
  }
  .dim {
    color: var(--text-3);
  }
  .small {
    font-size: 12px;
  }
  .x {
    flex: none;
    margin: -4px -4px 0 0;
  }
  section {
    padding-top: 8px;
    border-top: 1px solid var(--border);
    margin-top: 8px;
  }
  h4 {
    margin: 0 0 6px;
    color: var(--text-3);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  h4 + p {
    margin: 0 0 8px;
  }
  .sources {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .sources li {
    display: flex;
    flex-wrap: wrap; /* (its buttons go under the name when there isn't room beside it) */
    align-items: center;
    gap: 4px 10px;
    min-height: 34px;
    padding: 2px 4px 2px 6px;
    border-radius: 8px;
    font-size: 13px;
  }
  .sources li.playing {
    background: color-mix(in srgb, var(--c) 12%, transparent);
  }
  .ico {
    display: grid;
    flex: none;
    color: var(--c);
    font-size: 15px;
  }
  .blocked .ico {
    opacity: 0.45;
  }
  .name {
    display: flex;
    flex: 1 1 200px;
    flex-direction: column;
    min-width: 0;
  }
  .sources li > :global(.btn) {
    margin-left: auto;
  }
  .name em {
    color: var(--text-3);
    font-size: 11.5px;
    font-style: normal;
  }
  .playing .name em {
    color: var(--c);
  }
  .blocked .name em {
    color: var(--warn);
  }
  .name small {
    color: var(--text-3);
    font-size: 11px;
  }
  /* The file's path, all of it: it wraps (at any character: paths have few spaces). */
  .name .path {
    margin-top: 2px;
    overflow-wrap: anywhere;
    font-family: ui-monospace, 'JetBrains Mono', 'SF Mono', Menlo, monospace;
    line-height: 1.45;
  }
  .list {
    color: var(--text);
    font-size: 13px;
  }
  .list:hover {
    text-decoration: underline;
  }
  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .tag {
    display: flex;
    align-items: center;
    gap: 5px;
    flex: none;
    max-width: 100%;
    padding: 2px 8px 2px 2px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: rgb(255 255 255 / 0.04);
    color: var(--text-2);
    font-size: 12px;
    font-weight: 500;
    transition:
      background 0.15s,
      color 0.15s;
  }
  .tag:hover {
    background: rgb(255 255 255 / 0.1);
    color: var(--text);
  }
  .tag span {
    min-width: 0;
    overflow-wrap: anywhere; /* (a long name wraps, rather than being cut) */
  }
  footer {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
    margin-top: 8px;
  }
  /* (A button with a long name, "More by …": as wide as the panel at most, its name wrapping.) */
  footer :global(.btn) {
    max-width: 100%;
    height: auto;
    min-height: 32px;
    padding-block: 6px;
  }
  footer .t {
    min-width: 0;
    overflow-wrap: anywhere;
    text-align: left;
    white-space: normal;
  }
  .by {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .by .names {
    min-width: 0;
  }
  .album {
    text-underline-offset: 2px;
  }
  .album:hover {
    color: var(--text);
    text-decoration: underline;
  }
</style>
