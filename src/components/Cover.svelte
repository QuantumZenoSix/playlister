<script>
  import Icon from './Icon.svelte';
  import { hue, initials } from '../lib/util.js';

  /** Generated gradient artwork for a playlist (or an icon tile for library views). */
  let { name = '', size = 'sm', icon = null, h = null } = $props();
</script>

<span class="cover {size}" style:--h={h ?? hue(name)} aria-hidden="true">
  {#if icon}<Icon name={icon} />{:else if size !== 'tiny' && size !== 'mini'}<span>{initials(name)}</span>{/if}
</span>

<style>
  .cover {
    position: relative;
    display: grid;
    place-items: center;
    flex: none;
    overflow: hidden;
    color: rgb(255 255 255 / 0.94);
    font-weight: 800;
    letter-spacing: -0.03em;
    text-shadow: 0 2px 14px rgb(0 0 0 / 0.25);
    background:
      radial-gradient(120% 90% at 12% 8%, hsl(calc(var(--h) + 35) 90% 70% / 0.85), transparent 55%),
      radial-gradient(90% 90% at 95% 100%, hsl(calc(var(--h) - 35) 80% 38% / 0.9), transparent 60%),
      linear-gradient(135deg, hsl(var(--h) 70% 50%), hsl(calc(var(--h) + 60) 60% 18%));
    box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.08);
  }
  .cover::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg, rgb(255 255 255 / 0.12), transparent 40%);
    pointer-events: none;
  }
  /* (Too small for initials: just the colors.) */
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
    font-size: 11px;
  }
  .sm {
    width: 52px;
    height: 52px;
    border-radius: 10px;
    font-size: 17px;
  }
  .lg {
    width: 200px;
    height: 200px;
    border-radius: 20px;
    font-size: 68px;
    box-shadow:
      inset 0 0 0 1px rgb(255 255 255 / 0.1),
      0 30px 70px -20px hsl(var(--h) 70% 25% / 0.9);
  }
  .lg :global(svg) {
    font-size: 72px;
    stroke-width: 1.6;
  }
  @media (max-width: 760px) {
    .lg {
      width: 132px;
      height: 132px;
      border-radius: 16px;
      font-size: 46px;
    }
    .lg :global(svg) {
      font-size: 52px;
    }
  }
</style>
