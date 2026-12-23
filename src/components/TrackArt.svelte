<script>
  import Icon from './Icon.svelte';
  import { hue } from '../lib/util.js';

  /**
   * A track's cover (album art from Spotify/Bandcamp, the local file's, or the YouTube thumbnail),
   * or a tinted note when there's none. `size` is the CSS size in px; a smaller image is picked
   * for small sizes where the source has one.
   */
  let { track, size = 40 } = $props();
  let failed = $state('');

  const url = $derived(track?.cover ?? '');
  const img = $derived.by(() => {
    if (!url || failed === url) return null;
    // Spotify serves the same cover at 64/300/640 px; Bandcamp at _3 (100 px), _9 (210 px), …
    if (size <= 48 && url.includes('ab67616d00001e02')) {
      return { src: url.replace('ab67616d00001e02', 'ab67616d00004851'), srcset: `${url.replace('ab67616d00001e02', 'ab67616d00004851')} 1x, ${url} 2x` };
    }
    if (size <= 48 && /bcbits\.com\/img\/a\d+_\d+\.jpg$/.test(url)) return { src: url.replace(/_\d+\.jpg$/, '_3.jpg') };
    return { src: url };
  });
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
