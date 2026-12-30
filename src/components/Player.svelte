<script>
  import Icon from './Icon.svelte';
  import Cover from './Cover.svelte';
  import TrackArt from './TrackArt.svelte';
  import FullPlayer from './FullPlayer.svelte';
  import SeekBar from './SeekBar.svelte';
  import { waves } from '../lib/waveform.svelte.js';
  import { copies } from '../lib/copies.svelte.js';
  import { player } from '../lib/player.svelte.js';
  import { ui, openFullPlayer, toggleTimeLeft } from '../lib/ui.svelte.js';
  import { sourceMeta } from '../lib/sources.js';
  import { openVersions, shareTrack, trackLinks } from '../lib/actions.js';
  import { bigCover } from '../lib/covers.js';
  import { fmtTime, hue } from '../lib/util.js';
  import { mouseDevice, smallScreen, swipe } from '../lib/input.js';
  import { MediaQuery } from 'svelte/reactivity';
  import ArtistLinks from './ArtistLinks.svelte';
  import { store } from '../lib/store.svelte.js';

  let scrub = $state(null); // seconds, while dragging the seek bar

  const track = $derived(player.current);

  // A local file's waveform is measured shortly after it starts, when reading it is cheap (a copy
  // on this computer, or a music folder that isn't on a network share); otherwise when it's
  // first shown (SeekBar's onwant).
  // (Not on a touch screen: the player bar there has no waveform to show, and the full-screen
  // player asks for its own when it opens; a phone would download the file a second time for nothing.)
  $effect(() => {
    const t = player.current;
    if (!mouseDevice || !t?.local || t.local_status !== 'ok' || player.parked || player.paused) return;
    if (!t.local_copy && (copies.on || copies.unsure)) return;
    const timer = setTimeout(() => waves.want(t), 1500);
    return () => clearTimeout(timer);
  });
  const shown = $derived(scrub ?? player.time);
  const vol = $derived(player.muted ? 0 : player.volume);
  const via = $derived(player.source ? sourceMeta(player.source) : null);
  const docked = $derived(!player.parked && player.dockable);
  const from = $derived(player.contextHref); // (where it's playing from: a playlist, an artist's page…)
  const links = $derived(trackLinks(track, player.source));
  const shareTitle = $derived(
    !links.length ? 'Nothing to share: this track only has a local file' : links.length === 1 ? `Copy the ${links[0].label} link` : 'Copy a link to share',
  );

  function showCover() {
    if (!track?.cover) return;
    ui.coverView = { src: bigCover(track.cover), small: track.cover, title: track.title, track };
  }
  // (Phones: the bar on top of the mini player is a thin line led by a dot, which a finger drags to
  // seek; no waveform. A tap elsewhere on the mini player still opens the full-screen one.)
  const phone = new MediaQuery('max-width: 760px');

  // ── Phones: what's playing, swiped sideways, goes to the next track (to the left) or the
  //    previous one (to the right), like Spotify's; swiped up, it opens the full-screen player. ──
  let npEl = $state();
  let skipping = false;
  const miniSwipe = swipe({
    dirs: ['left', 'right', 'up'],
    start: (e) => smallScreen() && !skipping && !e.target.closest('.controls, .right, .seek'),
    move({ dx, dy, axis }) {
      if (!npEl) return;
      npEl.style.transition = 'none';
      if (axis === 'x') {
        // (Toward no track, it only gives a little.)
        const to = dx < 0 ? player.peekNext : player.peekPrev();
        const x = to ? dx : dx * 0.25;
        npEl.style.transform = `translateX(${x}px)`;
        npEl.style.opacity = String(1 - Math.min(0.7, Math.abs(x) / innerWidth));
      } else npEl.style.transform = `translateY(${Math.max(-24, dy / 3)}px)`;
    },
    end({ dx, dy, axis, v, cancelled }) {
      if (!npEl) return;
      const back = () => {
        npEl.style.transition = '';
        npEl.style.transform = '';
        npEl.style.opacity = '';
      };
      if (axis === 'y') {
        back();
        if (!cancelled && (dy < -40 || v < -0.4)) openFullPlayer();
        return;
      }
      const toNext = dx < 0;
      const to = toNext ? player.peekNext : player.peekPrev();
      const go = !cancelled && Boolean(to) && (Math.abs(dx) > innerWidth * 0.25 || (Math.abs(v) > 0.4 && Math.abs(dx) > 30 && Math.sign(v) === Math.sign(dx)));
      if (!go) return back();
      // (Off it slides, the track changes, and the next one comes in from the other side.)
      skipping = true;
      npEl.style.transition = 'transform 0.16s ease-in, opacity 0.16s';
      npEl.style.transform = `translateX(${toNext ? -innerWidth : innerWidth}px)`;
      npEl.style.opacity = '0';
      setTimeout(() => {
        if (toNext) player.next();
        else player.prev({ restart: false });
        npEl.style.transition = 'none';
        npEl.style.transform = `translateX(${toNext ? 60 : -60}px)`;
        requestAnimationFrame(() => {
          back();
          skipping = false;
        });
      }, 160);
    },
  });

  // (The panel closes when you click outside it; this button toggles it.)
  const toggleInfo = (e) => {
    e.stopPropagation();
    ui.nowPlaying = !ui.nowPlaying;
  };
</script>

<footer class={['player', { show: player.currentId }]} aria-label="Player" {@attach miniSwipe}>
  {#if track}
    <!-- Phones: a tap on what's playing opens the full-screen player (FullPlayer). -->
    <button class="open-full" aria-label="Open the player: {track.title}" onclick={openFullPlayer}></button>
    <div class="np" bind:this={npEl}>
      <!-- The cover: shown large. -->
      {#if track.cover}
        <button class="cover-btn" title="Show the cover larger" aria-label="Show the cover larger" onclick={showCover}>
          <TrackArt {track} size={52} />
          <span class="peek"><Icon name="image" /></span>
        </button>
      {:else}
        <Cover name={track.album || track.title} size="sm" />
      {/if}
      <div class="np-text">
        {#if from}
          <a class="np-title link" href={from} title="Go to {player.context.label}">{track.title}</a>
        {:else}
          <button class="np-title link" title="About this track" onclick={toggleInfo}>{track.title}</button>
        {/if}
        <!-- (Their pages in your library. "via …" below opens About this track.) -->
        <div class="np-artist">
          <ArtistLinks field={track.artist} />{#if track.album}<span class="sep">·</span><a
              class="link"
              href={store.albumHrefOf(track)}
              title="Your tracks from {track.album}">{track.album}</a
            >{/if}
        </div>
        {#if via}
          <button class={['via', 'link', { loading: player.loading }]} style:--c={via.color} title="About this track" onclick={toggleInfo}>
            <Icon name={via.icon} />
            <span>{player.loading ? `Loading from ${via.label}…` : player.parked ? `Where you left off · ${via.label}` : `via ${via.label}`}</span>
          </button>
        {/if}
      </div>
      {#if docked && via}
        <!-- Spotify's (or YouTube's, SoundCloud's) own player, bottom right: shown or tucked away (it keeps playing). -->
        <button
          class={['icon-btn xs dock-btn', { on: !player.dockHidden }]}
          title={player.dockHidden ? `Show ${via.label}’s player` : `Hide ${via.label}’s player`}
          aria-label={player.dockHidden ? `Show ${via.label}’s player` : `Hide ${via.label}’s player`}
          aria-pressed={!player.dockHidden}
          onclick={() => player.toggleDock()}
        >
          <Icon name="pip" />
        </button>
      {/if}
      <!-- Other versions of what's playing (live, acoustic, demos, remixes…): a column of its own. -->
      <div class="np-col">
        <button
          class="versions"
          title="Other versions of this song: live, acoustic, demos, alternate takes, remixes, remasters"
          aria-label="Other versions of this track"
          disabled={!track?.title}
          onclick={() => openVersions(track, player.context.playlistId ?? store.currentList?.id ?? null)}
        >
          <Icon name="versions" />
          <span>Versions</span>
        </button>
      </div>
    </div>

    <div class="center">
      <div class="controls">
        <button class="icon-btn" title="Previous" aria-label="Previous" onclick={() => player.prev()}>
          <Icon name="prev" />
        </button>
        <button
          class="ctrl-play"
          title={player.parked && player.time >= 1 ? `Play from ${fmtTime(player.time)}, where you left off` : player.paused ? 'Play' : 'Pause'}
          aria-label={player.paused ? 'Play' : 'Pause'}
          onclick={() => player.toggle()}
        >
          <Icon name={player.paused ? 'play' : 'pause'} />
        </button>
        <button class="icon-btn" title="Next" aria-label="Next" disabled={!player.hasNext} onclick={() => player.next()}>
          <Icon name="next" />
        </button>
      </div>
      <div class="progress">
        <span class="time">{fmtTime(shown)}</span>
        <SeekBar
          time={player.time}
          duration={player.duration}
          playing={!player.paused && !player.loading && !player.parked}
          onseek={(s) => player.seek(s)}
          loaded={player.loaded}
          hue={track ? hue(track.album || track.title || '') : null}
          wave={track ? waves.of(track) : null}
          onwant={() => track && waves.want(track)}
          bind:scrub
          grab={phone.current ? 'knob' : 'bar'}
          flat={phone.current}
        />
        <button
          class="time length"
          title={ui.timeLeft ? 'Time left (click for the length)' : 'Length (click for the time left)'}
          aria-label={ui.timeLeft ? 'Time left: show the length instead' : 'Length: show the time left instead'}
          onclick={toggleTimeLeft}
          >{ui.timeLeft && player.duration ? `-${fmtTime(Math.max(0, player.duration - shown))}` : fmtTime(player.duration)}</button
        >
      </div>
    </div>

    <div class="right">
      <button
        class="icon-btn sm share-btn"
        title={shareTitle}
        aria-label="Share: {shareTitle}"
        aria-haspopup={links.length > 1 ? 'menu' : undefined}
        disabled={!links.length}
        onclick={(e) => shareTrack(e.currentTarget, track, player.source)}
      >
        <Icon name="share" />
      </button>
      <button
        class={['icon-btn sm queue-btn', { on: ui.queueOpen }]}
        title="Queue"
        aria-label="Queue"
        aria-pressed={ui.queueOpen}
        onclick={() => (ui.queueOpen = !ui.queueOpen)}
      >
        <Icon name="queue" />
        {#if player.upNext.length}<span class="badge">{player.upNext.length}</span>{/if}
      </button>
      <button
        class="icon-btn sm mute-btn"
        title={player.volumeControl ? (vol ? 'Mute' : 'Unmute') : 'Spotify’s player has no volume control here'}
        aria-label={vol ? 'Mute' : 'Unmute'}
        disabled={!player.volumeControl}
        onclick={() => player.toggleMute()}
      >
        <Icon name={vol ? 'volume' : 'mute'} />
      </button>
      <input
        type="range"
        class="range vol"
        min="0"
        max="1"
        step="0.01"
        value={vol}
        style:--p="{vol * 100}%"
        aria-label="Volume"
        disabled={!player.volumeControl}
        title={player.volumeControl ? 'Volume' : 'Spotify’s player has no volume control here'}
        oninput={(e) => player.setVolume(Number(e.currentTarget.value))}
      />
      <button class="icon-btn sm" title="Close player" aria-label="Close player" onclick={() => player.close()}>
        <Icon name="x" />
      </button>
    </div>
  {/if}
</footer>
<FullPlayer />

<style>
  .open-full {
    display: none;
  }
  .queue-btn {
    position: relative;
  }
  .queue-btn.on {
    color: var(--accent-2);
  }
  .badge {
    position: absolute;
    top: -2px;
    right: -4px;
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
  .player {
    position: fixed;
    inset: auto 0 0 0;
    z-index: 20;
    display: grid;
    grid-template-columns: minmax(180px, 1fr) minmax(280px, 2fr) minmax(180px, 1fr);
    align-items: center;
    gap: 24px;
    height: var(--player-h);
    padding: 0 20px;
    border-top: 1px solid var(--border);
    background: rgb(13 13 17 / 0.88);
    backdrop-filter: blur(22px) saturate(160%);
    transform: translateY(105%);
    transition: transform 0.32s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .player.show {
    transform: none;
  }

  .np {
    display: flex;
    align-items: center;
    gap: 14px;
    min-width: 0;
  }
  .np-text {
    min-width: 0;
  }
  .np-title,
  .np-artist {
    display: block;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* The title goes to where it's playing from, the artist and album to their pages, "via" opens
     About this track. */
  .link {
    padding: 0;
    color: inherit;
    font: inherit;
    text-align: left;
  }
  .link:hover {
    color: var(--text);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .sep {
    margin: 0 5px;
    opacity: 0.6;
  }
  .dock-btn {
    flex: none;
    align-self: flex-start;
    margin-top: 2px;
    color: var(--text-3);
  }
  .dock-btn.on {
    color: var(--accent-2);
  }
  .np-col {
    flex: none;
    display: flex;
    align-items: center;
    height: 44px;
    padding-left: 10px;
    border-left: 1px solid var(--border);
  }
  .versions {
    display: grid;
    justify-items: center;
    gap: 3px;
    padding: 5px 7px 4px;
    border-radius: 10px;
    color: var(--text-3);
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.02em;
    transition:
      background 0.12s,
      color 0.12s;
  }
  .versions :global(svg) {
    font-size: 17px;
  }
  .versions:hover:not(:disabled) {
    background: rgb(255 255 255 / 0.07);
    color: var(--text);
  }
  .versions:disabled {
    opacity: 0.4;
  }
  .np-title {
    font-weight: 600;
  }
  .np-artist {
    color: var(--text-2);
    font-size: 12.5px;
  }
  .via {
    display: flex;
    align-items: center;
    gap: 5px;
    margin-top: 1px;
    color: var(--text-3);
    font-size: 11px;
    white-space: nowrap;
  }
  .via :global(svg) {
    flex: none;
    color: var(--c);
    font-size: 11px;
    opacity: 0.85;
  }
  .via.loading span {
    animation: blink 1.2s ease-in-out infinite;
  }
  @keyframes blink {
    50% {
      opacity: 0.45;
    }
  }
  .cover-btn {
    position: relative;
    flex: none;
    display: grid;
    border-radius: 10px;
  }
  .cover-btn:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .peek {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    border-radius: inherit;
    background: rgb(0 0 0 / 0.5);
    color: #fff;
    font-size: 20px;
    opacity: 0;
    transition: opacity 0.12s;
  }
  .cover-btn:hover .peek,
  .cover-btn:focus-visible .peek {
    opacity: 1;
  }
  .range:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }

  .center {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .ctrl-play {
    display: grid;
    place-items: center;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    background: #f2f2f5;
    color: #0b0b0e;
    font-size: 16px;
    transition: transform 0.12s;
  }
  .ctrl-play:hover {
    transform: scale(1.07);
  }
  .progress {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    max-width: 620px;
  }
  .time {
    width: 42px;
    color: var(--text-3);
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }
  .time.length {
    padding: 0;
    border-radius: 4px;
  }
  .time.length:hover {
    color: var(--text);
  }

  .right {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
  }

  .range {
    --p: 0%;
    flex: 1;
    min-width: 0;
    height: 4px;
    margin: 0;
    border-radius: 4px;
    appearance: none;
    background: linear-gradient(90deg, var(--text) var(--p), rgb(255 255 255 / 0.15) var(--p));
    cursor: pointer;
  }
  .range:hover {
    background: linear-gradient(90deg, var(--accent) var(--p), rgb(255 255 255 / 0.2) var(--p));
  }
  .range::-webkit-slider-thumb {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    appearance: none;
    background: #fff;
    opacity: 0;
    transition: opacity 0.15s;
  }
  .range::-moz-range-thumb {
    width: 12px;
    height: 12px;
    border: 0;
    border-radius: 50%;
    background: #fff;
    opacity: 0;
  }
  .range:hover::-webkit-slider-thumb,
  .range:focus-visible::-webkit-slider-thumb {
    opacity: 1;
  }
  .range:hover::-moz-range-thumb,
  .range:focus-visible::-moz-range-thumb {
    opacity: 1;
  }
  .vol {
    flex: none;
    width: 96px;
  }

  @media (max-width: 760px) {
    .player {
      grid-template-columns: minmax(0, 1fr) auto auto;
      gap: 8px;
      padding: 0 12px;
    }
    .ctrl-play {
      width: 44px; /* (the most tapped control: a full finger's reach) */
      height: 44px;
    }
    .center {
      position: static;
    }
    .progress {
      position: absolute;
      inset: -2px 0 auto 0;
      max-width: none;
    }
    /* (Phones have their own volume buttons; the rest is in the full-screen player.) */
    .time,
    .vol,
    .mute-btn,
    .queue-btn,
    .share-btn,
    .np-col,
    .dock-btn,
    .controls button[aria-label='Previous'],
    .right button[aria-label='Close player'] {
      display: none;
    }
    .controls {
      gap: 4px;
    }
    /* (Swipes: sideways, the next or previous track; up, the full-screen player.) */
    .player {
      touch-action: none;
    }
    .np {
      transition:
        transform 0.2s ease,
        opacity 0.2s;
    }
    /* What's playing (cover, title, artist): one big button to the full-screen player. */
    .open-full {
      position: absolute;
      inset: 0;
      z-index: 1;
      display: block;
    }
    .controls,
    .right {
      position: relative;
      z-index: 2;
    }
    /* The thin bar on top, led by a dot: a finger drags the dot to seek (SeekBar's grab="knob"),
       the time it would go to shows above it. Presses anywhere else are the mini player's. */
    .progress {
      z-index: 2;
      pointer-events: none;
    }
    .progress :global(.seek) {
      --rail: 3px;
      --thumb: 9px;
      height: 3px;
    }
    .progress :global(.seek .rail) {
      border-radius: 0;
    }
    .progress :global(.seek.dragging .rail) {
      --rail: 4px;
    }
    .progress :global(.seek .glow) {
      display: none;
    }
  }
</style>
