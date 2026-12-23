<script>
  import MenuPanel from './MenuPanel.svelte';
  import { ui, closeMenu } from '../lib/ui.svelte.js';

  const m = $derived(ui.menu);
  /** Element anchors open below the element; points (right-clicks) open at the pointer. */
  const at = $derived(m ? (m.anchor instanceof Element ? { anchor: m.anchor.getBoundingClientRect() } : m.anchor) : null);

  function onpointerdown(e) {
    if (!ui.menu) return;
    if (e.target.closest?.('.menu')) return;
    if (ui.menu.anchor instanceof Element && ui.menu.anchor.contains(e.target)) return;
    closeMenu();
  }

  function onkeydown(e) {
    if (e.key === 'Escape' && ui.menu) {
      e.preventDefault();
      closeMenu();
    }
  }

  function pick(item) {
    closeMenu();
    item.run?.();
  }
</script>

<svelte:window {onpointerdown} {onkeydown} onblur={closeMenu} />

{#if m}
  {#key m}
    <MenuPanel items={m.items} {at} search={m.search} onpick={pick} />
  {/key}
{/if}
