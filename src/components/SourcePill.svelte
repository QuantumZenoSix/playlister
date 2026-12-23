<script>
  import Icon from './Icon.svelte';
  import { sourceMeta, sourceHref, spotifyBlocked, spotifyReason } from '../lib/sources.js';
  import { player, canPlayFrom } from '../lib/player.svelte.js';
  import { chooseLocalFile, editTrack, findOnBandcamp, findOnYouTube, openSourceMenu, openSpotifyFix } from '../lib/actions.js';

  let { source, track } = $props();

  const meta = $derived(sourceMeta(source));
  const value = $derived(track[source]);
  const href = $derived(source === 'local' ? null : sourceHref(source, value));
  const playable = $derived(canPlayFrom(track, source));
  const blocked = $derived(source === 'spotify' && spotifyBlocked(track));
  /** This is the source the track is playing (or paused) from. */
  const live = $derived(player.currentId === track.id && player.source === source);
  const state = $derived(live ? (player.paused && !player.loading ? 'paused' : 'playing') : null);

  function onLinkClick(e) {
    // Plain click plays from this source; Ctrl/⌘/Shift/middle-click opens the link as usual.
    if (!playable || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    player.toggle(track, source);
  }

  const verb = $derived(live && !player.paused ? 'Pause' : 'Play');
</script>

{#if source === 'local'}
  {#if !value}
    <button class="src off" style:--c={meta.color}
    oncontextmenu={(e) => openSourceMenu(e, track, source)} title="No local file — choose one" onclick={() => chooseLocalFile(track)}>
      <Icon name={meta.icon} />
    </button>
  {:else if track.local_status !== 'ok'}
    <button
      class="src bad"
      style:--c={meta.color}
    oncontextmenu={(e) => openSourceMenu(e, track, source)}
      title="{track.local_status === 'unsupported' ? 'Unsupported file type' : 'File not found'}: {value} — choose another"
      onclick={() => chooseLocalFile(track)}
    >
      <Icon name={meta.icon} />
    </button>
  {:else}
    <button class={['src on', state]} style:--c={meta.color}
    oncontextmenu={(e) => openSourceMenu(e, track, source)} title="{verb} the local file — {value}" onclick={() => player.toggle(track, 'local')}>
      <Icon name={meta.icon} />
    </button>
  {/if}
{:else if blocked}
  <button
    class="src blocked"
    style:--c={meta.color}
    oncontextmenu={(e) => openSourceMenu(e, track, source)}
    title="Not playable on Spotify ({spotifyReason(track)}): it plays from your other sources instead. Click to find another version"
    onclick={(e) => openSpotifyFix(e.currentTarget, track)}
  >
    <Icon name={meta.icon} />
  </button>
{:else if href}
  <a
    class={['src on', state]}
    style:--c={meta.color}
    oncontextmenu={(e) => openSourceMenu(e, track, source)}
    {href}
    target="_blank"
    rel="noopener noreferrer"
    title={playable ? `${verb} from ${meta.label} (Ctrl/⌘-click to open it there)` : `Open on ${meta.label}`}
    onclick={onLinkClick}
  >
    <Icon name={meta.icon} />
  </a>
{:else if source === 'spotify' && track.spotifyLocked}
  <span class="src off" role="img" aria-label="Not on Spotify" style:--c={meta.color}
    oncontextmenu={(e) => openSourceMenu(e, track, source)} title="Not on Spotify">
    <Icon name={meta.icon} />
  </span>
{:else}
  <button
    class="src {value ? 'bad' : 'off'}"
    style:--c={meta.color}
    oncontextmenu={(e) => openSourceMenu(e, track, source)}
    title={value
      ? `Not a valid ${meta.label} link: ${value}`
      : source === 'youtube' || source === 'bandcamp'
        ? `No ${meta.label} link: search ${meta.label}`
        : `No ${meta.label} link — add one`}
    onclick={() => (value ? editTrack(track) : source === 'youtube' ? findOnYouTube(track) : source === 'bandcamp' ? findOnBandcamp(track) : editTrack(track))}
  >
    <Icon name={meta.icon} />
  </button>
{/if}
