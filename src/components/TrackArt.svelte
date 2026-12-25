<script>
  import Icon from './Icon.svelte';
  import { hue } from '../lib/util.js';
  import { coverSrc } from '../lib/covers.js';

  /**
   * A track's cover (album art from Spotify/Bandcamp, SoundCloud artwork, the local file's, or the YouTube thumbnail),
   * or a tinted note when there's none. `size` is the CSS size in px; a smaller image is picked
   * for small sizes where the source has one.
   */
  let { track, size = 40 } = $props();
  let failed = $state('');

  const url = $derived(track?.cover ?? '');
  const img = $derived(url && failed !== url ? coverSrc(url, size) : null);
</script>

<span class="art" style:--s="{size}px" style:--h={hue(track?.album || track?.title || '')} aria-hidden="true">
  {#if img}
    <img src={img.src} srcset={img.srcset} alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror={() => (failed = url)} />
  {:else}
    <Icon name="note" />
  {/if}
</span>

<style>
  .art {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--s);
    height: var(--s);
    overflow: hidden;
    border-radius: calc(var(--s) / 7);
    background: linear-gradient(135deg, hsl(var(--h) 35% 22%), hsl(calc(var(--h) + 50) 30% 13%));
    box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.06);
    color: hsl(var(--h) 40% 70% / 0.55);
    font-size: calc(var(--s) * 0.42);
  }
  img {
    width: 100%;
    height: 100%;
    object-fit: cover; /* YouTube thumbnails are 16:9 */
  }
</style>
