<script>
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import { player } from '../lib/player.svelte.js';
  import { sourceHref, sourceMeta } from '../lib/sources.js';

  let yt = $state();
  let sp = $state();
  let sc = $state();

  onMount(() => player.attachHosts({ youtube: yt, spotify: sp, soundcloud: sc }));

  /** YouTube, SoundCloud and Spotify play in their own (embedded) players, shown here. */
  // (Not for a track back from last time until it plays: there's nothing in the player yet.)
  // (Spotify playing through your account has no window: see spotifysdk.svelte.js.)
  const which = $derived(player.currentId && !player.parked && player.dockable ? player.source : null);
  const meta = $derived(which ? sourceMeta(which) : null);
  const href = $derived(which && player.current ? sourceHref(which, player.current[which]) : null);
</script>

<!-- The players stay mounted (and keep playing) even while tucked away. -->
<div class={['dock', which, { away: !which || player.dockHidden }]} aria-hidden={!which || player.dockHidden} style:--c={meta?.color}>
  <div class="bar">
    {#if meta}<Icon name={meta.icon} /><span>Playing on {meta.label}</span>{/if}
    <span class="spacer"></span>
    {#if href}
      <a class="icon-btn xs" href={href} target="_blank" rel="noopener noreferrer" title="Open on {meta.label}" aria-label="Open on {meta?.label}">
        <Icon name="external" />
      </a>
    {/if}
    <button
      class="icon-btn xs"
      title="Hide the player (keeps playing; the cover in the player bar brings it back)"
      aria-label="Hide the player"
      onclick={() => player.toggleDock(false)}
    >
      <Icon name="chevron-down" />
    </button>
  </div>
  <div class="host yt" bind:this={yt}></div>
  <div class="host sp" bind:this={sp}></div>
  <div class="host sc" bind:this={sc}></div>
</div>

<style>
  .dock {
    position: fixed;
    right: 16px;
    bottom: calc(var(--player-h) + 12px);
    z-index: 25;
    width: 360px;
    overflow: hidden;
    border: 1px solid var(--border-2);
    border-radius: 14px;
    background: #111115;
    box-shadow: 0 24px 60px -12px rgb(0 0 0 / 0.75);
    transition:
      transform 0.28s cubic-bezier(0.2, 0.8, 0.2, 1),
      opacity 0.2s;
  }
  /* Tucked away in place (not moved off screen: browsers slow down off-screen embedded players,
     which would make the progress bar and track ends lag). */
  .dock.away {
    transform: translateY(12px) scale(0.97);
    opacity: 0;
    pointer-events: none;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 34px;
    padding: 0 6px 0 12px;
    color: var(--text-2);
    font-size: 12px;
    font-weight: 600;
  }
  .bar :global(svg) {
    color: var(--c);
  }
  .bar .icon-btn :global(svg) {
    color: inherit;
  }
  .spacer {
    flex: 1;
  }
  .host {
    display: none;
  }
  /* (YouTube asks for an embedded player of at least 200×200 px.) */
  .dock.youtube .yt {
    display: block;
    aspect-ratio: 16 / 9;
    min-height: 200px;
    background: #000;
  }
  /* Tucked away, it shrinks to that smallest size (still on screen, so not slowed down): YouTube
     picks the video's quality by the player's size, and nobody's watching it. (Resized, not
     reloaded: it plays on.) */
  .dock.youtube.away .yt {
    width: 200px;
  }
  .dock.spotify .sp {
    display: block;
    height: 80px;
  }
  .dock.soundcloud .sc {
    display: block;
    height: 166px;
    background: #fff;
  }
  .host :global(iframe) {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
  }
  @media (max-width: 760px) {
    .dock {
      right: 8px;
      left: 8px;
      width: auto;
    }
    /* The full-screen player is open: shown where its artwork is (FullPlayer sets --fp-art-*),
       over it. (Moved on screen only: moving the iframe itself would reload it.) */
    :global(.fp-open) .dock {
      top: calc(var(--fp-art-top) + (var(--fp-art-size) - var(--dock-h)) / 2);
      right: auto;
      bottom: auto;
      left: var(--fp-art-left);
      z-index: 47;
      width: var(--fp-art-size);
      --dock-h: calc(34px + max(200px, var(--fp-art-size) * 9 / 16));
    }
    :global(.fp-open) .dock.spotify {
      --dock-h: 114px;
    }
    :global(.fp-open) .dock.soundcloud {
      --dock-h: 200px;
    }
  }
</style>
