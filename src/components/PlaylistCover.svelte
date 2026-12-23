<script>
  import Cover from './Cover.svelte';
  import Icon from './Icon.svelte';
  import { store } from '../lib/store.svelte.js';
  import { coverSrc } from '../lib/covers.js';

  /**
   * A playlist's icon: a 2×2 grid of covers from its first 4 different albums (other images fill
   * in when it has fewer albums), one cover if it has fewer than 4 images, or the generated
   * gradient if it has none yet. An image that doesn't load is replaced by the next one.
   */
  // onpick(url): a cover was clicked (the playlist header plays its album); tip(url): its tooltip.
  // size: tiny (16px, in tags), mini (20px, in menus), xs, sm or lg
  let { id, name = '', size = 'xs', onpick = null, tip = null } = $props();
  const PX = { tiny: 16, mini: 20, xs: 32, sm: 52, lg: 200 };
  let failed = $state([]);

  const all = $derived((store.listCovers.get(id) ?? []).filter((c) => !failed.includes(c)));
  const shown = $derived(all.length >= 4 ? all.slice(0, 4) : all.slice(0, 1)); // best first
  const px = $derived(shown.length === 4 ? PX[size] / 2 : PX[size]);
  const images = $derived(shown.map((url) => ({ url, ...coverSrc(url, px) })));
</script>

{#if shown.length}
  <span class={['mosaic', size, { grid: shown.length === 4 }]} aria-hidden={onpick ? undefined : 'true'}>
    {#each images as img (img.url)}
      {#if onpick}
        <button type="button" class="tile" title={tip?.(img.url)} aria-label={tip?.(img.url)} onclick={() => onpick(img.url)}>
          {@render image(img)}
          <span class="play"><Icon name="play" /></span>
        </button>
      {:else}
        {@render image(img)}
      {/if}
    {/each}
  </span>
{:else}
  <Cover {name} {size} />
{/if}

{#snippet image(img)}
  <img
    src={img.src}
    srcset={img.srcset}
    alt=""
    loading="lazy"
    decoding="async"
    referrerpolicy="no-referrer"
    onerror={() => (failed = [...failed, img.url])}
  />
{/snippet}

<style>
  .mosaic {
    display: grid;
    flex: none;
    overflow: hidden;
    background: var(--panel-2);
    box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.06);
  }
  .mosaic.grid {
    grid-template-columns: 1fr 1fr;
    grid-template-rows: 1fr 1fr;
  }
  /* In the playlist header, each cover plays its album. */
  .tile {
    position: relative;
    display: block;
    min-width: 0;
    min-height: 0;
    padding: 0;
    overflow: hidden;
  }
  .tile img {
    transition:
      transform 0.25s,
      filter 0.2s;
  }
  .tile:hover img,
  .tile:focus-visible img {
    filter: brightness(0.7);
    transform: scale(1.04);
  }
  .play {
    position: absolute;
    top: 50%;
    left: 50%;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: var(--accent);
    color: #fff;
    font-size: 18px;
    box-shadow: 0 8px 24px -6px rgb(0 0 0 / 0.7);
    opacity: 0;
    transform: translate(-50%, -40%) scale(0.9);
    transition:
      opacity 0.15s,
      transform 0.2s;
  }
  .grid .play {
    width: 36px;
    height: 36px;
    font-size: 15px;
  }
  .tile:hover .play,
  .tile:focus-visible .play {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
  }
  img {
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    object-fit: cover; /* YouTube thumbnails are 16:9 */
  }
  .tiny {
    width: 16px;
    height: 16px;
    border-radius: 3px;
  }
  .mini {
    width: 20px;
    height: 20px;
    border-radius: 4px;
  }
  .xs {
    width: 32px;
    height: 32px;
    border-radius: 8px;
  }
  .sm {
    width: 52px;
    height: 52px;
    border-radius: 10px;
  }
  .lg {
    width: 200px;
    height: 200px;
    border-radius: 20px;
    box-shadow:
      inset 0 0 0 1px rgb(255 255 255 / 0.1),
      0 30px 70px -20px rgb(0 0 0 / 0.8);
  }
</style>
