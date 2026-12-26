<script>
  import Cover from './Cover.svelte';
  import { artistPicture, wantArtistPicture } from '../lib/artists.svelte.js';

  /**
   * An artist's picture, round (artist.jpg, Spotify or Deezer: see artistart.js), or their initials
   * until there is one. `title`: one of their tracks, to find the right artist. size: 'xs' | 'mini' |
   * 'lg' (an artist's page; it can be resized from outside: its picture fills it).
   */
  let { name, title = '', size = 'xs' } = $props();
  let broken = $state(null); // the src that didn't load

  $effect(() => wantArtistPicture(name, title));
  const src = $derived(artistPicture(name));
</script>

<span class="artist {size}">
  {#if src && broken !== src}
    <img {src} alt="" loading="lazy" decoding="async" onerror={() => (broken = src)} />
  {:else}
    <Cover {name} {size} />
  {/if}
</span>

<style>
  .artist {
    display: grid;
    flex: none;
    overflow: hidden;
    border-radius: 50%;
    background: var(--panel-2);
  }
  .artist :global(.cover) {
    border-radius: 50%;
  }
  .xs,
  .xs img {
    width: 32px;
    height: 32px;
  }
  .mini,
  .mini img {
    width: 20px;
    height: 20px;
  }
  .lg {
    width: 200px;
    height: 200px;
    box-shadow: 0 30px 70px -20px rgb(0 0 0 / 0.7);
  }
  .lg img,
  .lg :global(.cover) {
    width: 100%;
    height: 100%;
  }
  @media (max-width: 760px) {
    .lg {
      width: 132px;
      height: 132px;
    }
  }
  img {
    display: block;
    object-fit: cover;
  }
</style>
