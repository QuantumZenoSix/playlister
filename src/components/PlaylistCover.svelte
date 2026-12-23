<script>
  import Cover from './Cover.svelte';
  import { store } from '../lib/store.svelte.js';
  import { coverSrc } from '../lib/covers.js';

  /**
   * A playlist's icon: a 2×2 grid of covers from its first 4 different albums (other images fill
   * in when it has fewer albums), one cover if it has fewer than 4 images, or the generated
   * gradient if it has none yet. An image that doesn't load is replaced by the next one.
   */
  let { id, name = '', size = 'xs' } = $props();
  const PX = { xs: 32, sm: 52, lg: 200 };
  let failed = $state([]);

  const all = $derived((store.listCovers.get(id) ?? []).filter((c) => !failed.includes(c)));
  const shown = $derived(all.length >= 4 ? all.slice(0, 4) : all.slice(0, 1)); // best first
  const px = $derived(shown.length === 4 ? PX[size] / 2 : PX[size]);
  const images = $derived(shown.map((url) => ({ url, ...coverSrc(url, px) })));
</script>

{#if shown.length}
  <div class={['mosaic', size, { grid: shown.length === 4 }]} aria-hidden="true">
    {#each images as img (img.url)}
      <img
        src={img.src}
        srcset={img.srcset}
        alt=""
        loading="lazy"
        decoding="async"
        referrerpolicy="no-referrer"
        onerror={() => (failed = [...failed, img.url])}
      />
    {/each}
  </div>
{:else}
  <Cover {name} {size} />
{/if}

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
  img {
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    object-fit: cover; /* YouTube thumbnails are 16:9 */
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
