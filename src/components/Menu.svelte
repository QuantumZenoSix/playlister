<script>
  import MenuPanel from './MenuPanel.svelte';
  import MenuSheet from './MenuSheet.svelte';
  import { ui, closeMenu } from '../lib/ui.svelte.js';
  import { closeOnBack, smallScreen, swallowNextClick } from '../lib/input.js';

  const m = $derived(ui.menu);
  // On a phone: a sheet from the bottom of the screen instead of a popup.
  const sheet = $derived(Boolean(m) && smallScreen());
  /** Element anchors open below the element; points (right-clicks) open at the pointer. */
  const at = $derived(m ? (m.anchor instanceof Element ? { anchor: m.anchor.getBoundingClientRect() } : m.anchor) : null);

  // A phone's Back closes it (and not the page behind it), however many menus led to this one.
  const open = $derived(Boolean(m));
  $effect(() => {
    if (open) return closeOnBack(closeMenu);
  });

  function onpointerdown(e) {
    if (!ui.menu) return;
    if (e.target.closest?.('.menu')) return;
    if (ui.menu.anchor instanceof Element && ui.menu.anchor.contains(e.target)) return;
    closeMenu();
    swallowNextClick(); // (that press only closes the menu: it doesn't play the track under it, say)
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
    {#if sheet}
      <MenuSheet items={m.items} head={m.head} search={m.search} onpick={pick} onclose={closeMenu} />
    {:else}
      <MenuPanel items={m.items} {at} search={m.search} onpick={pick} />
    {/if}
  {/key}
{/if}
