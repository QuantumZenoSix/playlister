<script>
  import Icon from './Icon.svelte';
  import { sourceMeta, sourceHref, spotifyBlocked, spotifyReason, youtubeBlocked, youtubeReason } from '../lib/sources.js';
  import { player, canPlayFrom } from '../lib/player.svelte.js';
  import { copies } from '../lib/copies.svelte.js';
  import { chooseLocalFile, editTrack, findOnBandcamp, findOnSpotify, findOnYouTube, openSourceMenu, openSpotifyFix, openYouTubeFix } from '../lib/actions.js';
  import { longPress } from '../lib/input.js';

  let { source, track } = $props();

  const meta = $derived(sourceMeta(source));
  /** Sources with an in-page search: a missing link's icon opens it. */
  const FIND = { youtube: findOnYouTube, spotify: findOnSpotify, bandcamp: findOnBandcamp };
  const value = $derived(track[source]);
  const href = $derived(source === 'local' ? null : sourceHref(source, value));
  const playable = $derived(canPlayFrom(track, source));
  const blocked = $derived((source === 'spotify' && spotifyBlocked(track)) || (source === 'youtube' && youtubeBlocked(track)));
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
  // (A touch screen wide enough to show these, a tablet: a long press opens the menu a right-click does.)
  const press = longPress((node) => openSourceMenu(node, track, source));
</script>

{#if source === 'local'}
  {#if !value}
    <button class="src off" style:--c={meta.color}
    oncontextmenu={(e) => openSourceMenu(e, track, source)}
    {@attach press} title="No local file — choose one" onclick={() => chooseLocalFile(track)}>
      <Icon name={meta.icon} />
    </button>
  {:else if track.local_status !== 'ok'}
    <button
      class="src bad"
      style:--c={meta.color}
    oncontextmenu={(e) => openSourceMenu(e, track, source)}
    {@attach press}
      title="{track.local_status === 'unsupported' ? 'Unsupported file type' : 'File not found'}: {value} — choose another"
      onclick={() => chooseLocalFile(track)}
    >
      <Icon name={meta.icon} />
    </button>
  {:else}
    <button class={['src on', state]} style:--c={meta.color}
    oncontextmenu={(e) => openSourceMenu(e, track, source)}
    {@attach press}
    title="{verb} the local file — {value}{track.local_copy ? ' (from its copy on this computer)' : copies.on ? ' (from the network share: it’s being copied here)' : ''}"
    onclick={() => player.toggle(track, 'local')}>
      <Icon name={meta.icon} />
    </button>
  {/if}
{:else if blocked}
  <button
    class="src blocked"
    style:--c={meta.color}
    oncontextmenu={(e) => openSourceMenu(e, track, source)}
    {@attach press}
    title={source === 'youtube'
      ? `Not playable here (${youtubeReason(track)}): it plays from your other sources instead. Click to find another video`
      : `Not playable on Spotify (${spotifyReason(track)}): it plays from your other sources instead. Click to find another version`}
    onclick={(e) => (source === 'youtube' ? openYouTubeFix(e.currentTarget, track) : openSpotifyFix(e.currentTarget, track))}
  >
    <Icon name={meta.icon} />
  </button>
{:else if href}
  <a
    class={['src on', state]}
    style:--c={meta.color}
    oncontextmenu={(e) => openSourceMenu(e, track, source)}
    {@attach press}
    {href}
    target="_blank"
    rel="noopener noreferrer"
    title={playable ? `${verb} from ${meta.label} (Ctrl/⌘-click to open it there)` : `Open on ${meta.label}`}
    onclick={onLinkClick}
  >
    <Icon name={meta.icon} />
  </a>
{:else}
  <button
    class="src {value ? 'bad' : 'off'}"
    style:--c={meta.color}
    oncontextmenu={(e) => openSourceMenu(e, track, source)}
    {@attach press}
    title={value
      ? `Not a valid ${meta.label} link: ${value}`
      : FIND[source]
        ? `No ${meta.label} link: search ${meta.label}`
        : `No ${meta.label} link — add one`}
    onclick={() => (value || !FIND[source] ? editTrack(track) : FIND[source](track))}
  >
    <Icon name={meta.icon} />
  </button>
{/if}
