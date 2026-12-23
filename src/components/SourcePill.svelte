<script>
  import Icon from './Icon.svelte';
  import { sourceMeta, sourceHref } from '../lib/sources.js';
  import { player } from '../lib/player.svelte.js';
  import { chooseLocalFile, editTrack } from '../lib/actions.js';

  let { source, track } = $props();

  const meta = $derived(sourceMeta(source));
  const value = $derived(track[source]);
  const href = $derived(source === 'local' ? null : sourceHref(source, value));
</script>

{#if source === 'local'}
  {#if !value}
    <button class="src off" style:--c={meta.color} title="No local file — choose one" onclick={() => chooseLocalFile(track)}>
      <Icon name={meta.icon} />
    </button>
  {:else if track.local_status !== 'ok'}
    <button
      class="src bad"
      style:--c={meta.color}
      title="{track.local_status === 'unsupported' ? 'Unsupported file type' : 'File not found'}: {value} — choose another"
      onclick={() => chooseLocalFile(track)}
    >
      <Icon name={meta.icon} />
    </button>
  {:else}
    <button class="src on" style:--c={meta.color} title="Play local file — {value}" onclick={() => player.toggle(track)}>
      <Icon name={meta.icon} />
    </button>
  {/if}
{:else if href}
  <a class="src on" style:--c={meta.color} {href} target="_blank" rel="noopener noreferrer" title="Open on {meta.label}">
    <Icon name={meta.icon} />
  </a>
{:else if source === 'spotify'}
  <span
    class="src off"
    style:--c={meta.color}
    title={track.locked ? 'Not on Spotify (a local file in your Spotify library)' : 'Not on Spotify'}
  >
    <Icon name={meta.icon} />
  </span>
{:else}
  <button
    class="src {value ? 'bad' : 'off'}"
    style:--c={meta.color}
    title={value ? `Not a valid ${meta.label} link: ${value}` : `No ${meta.label} link — add one`}
    onclick={() => editTrack(track)}
  >
    <Icon name={meta.icon} />
  </button>
{/if}
