<script>
  import Icon from './Icon.svelte';
  import { sourceBlocked, sourceMeta, sourceHref, sourceReason } from '../lib/sources.js';
  import { player, canPlayFrom } from '../lib/player.svelte.js';
  import { copies } from '../lib/copies.svelte.js';
  import {
    chooseLocalFile,
    editTrack,
    findOnBandcamp,
    findOnSoundCloud,
    findOnSpotify,
    findOnYouTube,
    openBandcampFix,
    openSoundCloudFix,
    openSourceMenu,
    openSpotifyFix,
    openYouTubeFix,
  } from '../lib/actions.js';
  import { longPress } from '../lib/input.js';

  let { source, track } = $props();

  const meta = $derived(sourceMeta(source));
  /** Sources with an in-page search (SoundCloud: a search there, and its link pasted): a missing link's icon opens it. */
  const FIND = { youtube: findOnYouTube, spotify: findOnSpotify, bandcamp: findOnBandcamp, soundcloud: findOnSoundCloud };
  /** A link that won't play here: what to do about it. */
  const FIX = { youtube: openYouTubeFix, spotify: openSpotifyFix, soundcloud: openSoundCloudFix, bandcamp: openBandcampFix };
  const FIX_TITLE = {
    youtube: (r) => `Not playable here (${r}): it plays from your other sources instead. Click to find another video`,
    spotify: (r) => `Not playable on Spotify (${r}): it plays from your other sources instead. Click to find another version`,
    soundcloud: (r) => `Not playable from SoundCloud (${r}): it plays from your other sources instead. Click to link another or check again`,
    bandcamp: (r) => `Not playable from Bandcamp (${r}): it plays from your other sources instead. Click to find another or check again`,
  };
  const value = $derived(track[source]);
  const copyNote = $derived(source === 'local' ? copies.note(track) : '');
  const href = $derived(source === 'local' ? null : sourceHref(source, value));
  const playable = $derived(canPlayFrom(track, source));
  const blocked = $derived(sourceBlocked(track, source));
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
    title="{verb} the local file — {value}{copyNote ? `. ${copyNote}` : ''}"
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
    title={FIX_TITLE[source](sourceReason(track, source))}
    onclick={(e) => FIX[source](e.currentTarget, track)}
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
        ? source === 'soundcloud'
          ? `No ${meta.label} link: link one`
          : `No ${meta.label} link: search ${meta.label}`
        : `No ${meta.label} link — add one`}
    onclick={() => (value || !FIND[source] ? editTrack(track) : FIND[source](track))}
  >
    <Icon name={meta.icon} />
  </button>
{/if}
