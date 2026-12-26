<script>
  import { fade, scale } from 'svelte/transition';
  import Icon from './Icon.svelte';
  import { ui } from '../lib/ui.svelte.js';
  import { closeOnBack } from '../lib/input.js';
  import { store } from '../lib/store.svelte.js';
  import ArtistLinks from './ArtistLinks.svelte';

  /**
   * A cover shown large (the player's cover, or the now-playing panel's): the biggest version there
   * is (falling back to the one shown if that won't load). A click anywhere, Esc or a phone's Back closes it;
   * a click on the artist or album under it also goes to their page (and closes the panel it was opened from).
   * ui.coverView = { src, small, title, track }
   */
  const leave = () => (ui.nowPlaying = false);
  let failed = $state(false);
  const v = $derived(ui.coverView);
  const close = () => {
    ui.coverView = null;
    failed = false;
  };
  const open = $derived(Boolean(v));
  $effect(() => {
    if (open) return closeOnBack(close); // (a phone's Back closes it)
  });
</script>

<!-- (preventDefault: opened over a window, Esc closes this, not the window too) -->
<svelte:window onkeydown={(e) => e.key === 'Escape' && v && (e.stopPropagation(), e.preventDefault(), close())} />

{#if v}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="lightbox" role="dialog" aria-label="Cover of {v.title}" tabindex="-1" onclick={close} transition:fade={{ duration: 140 }}>
    <figure transition:scale={{ start: 0.94, duration: 180 }}>
      <img src={failed ? v.small : v.src} alt="Cover of {v.title}" referrerpolicy="no-referrer" onerror={() => (failed = true)} />
      <figcaption>
        <b>{v.title}</b>
        {#if v.track}<span
            ><ArtistLinks field={v.track.artist} onclick={leave} />{#if v.track.album}{' · '}<a
                class="album"
                href={store.albumHrefOf(v.track)}
                title="Your tracks from {v.track.album}"
                onclick={leave}>{v.track.album}</a
              >{/if}</span
          >{/if}
      </figcaption>
    </figure>
    <button class="icon-btn close" aria-label="Close" title="Close (Esc)"><Icon name="x" /></button>
  </div>
{/if}

<style>
  .lightbox {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: grid;
    place-items: center;
    padding: 24px;
    background: rgb(5 5 8 / 0.86);
    backdrop-filter: blur(10px);
    cursor: zoom-out;
  }
  figure {
    display: grid;
    justify-items: center;
    gap: 14px;
    margin: 0;
  }
  img {
    display: block;
    width: min(78vmin, 720px);
    height: min(78vmin, 720px);
    border-radius: 12px;
    object-fit: cover;
    box-shadow: 0 30px 80px -20px rgb(0 0 0 / 0.9);
  }
  figcaption {
    display: grid;
    justify-items: center;
    gap: 2px;
    max-width: min(78vmin, 720px);
    text-align: center;
  }
  figcaption b {
    font-size: 16px;
  }
  figcaption span {
    color: var(--text-2);
    font-size: 13px;
  }
  .album {
    color: inherit;
    text-underline-offset: 2px;
  }
  .album:hover {
    color: var(--text);
    text-decoration: underline;
  }
  .close {
    position: absolute;
    top: 16px;
    right: 16px;
  }
</style>
