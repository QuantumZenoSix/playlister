<script>
  import { tick } from 'svelte';
  import Icon from './Icon.svelte';
  import MenuPanel from './MenuPanel.svelte';
  import PlaylistCover from './PlaylistCover.svelte';

  /**
   * One menu panel. Items:
   *   '-'                                   separator
   *   { heading }                           section title
   *   { label, icon?, cover?, hint?, checked?, danger?, disabled?, run, remove? }
   *       cover: a playlist id, shown as its cover grid (instead of an icon)
   *       remove: { label, run } adds a small ✕ button at the end of the item
   *   { label, icon?, items: Item[] | () => Item[], search? }   opens a submenu
   *
   * `at` is { x, y } (a point), { anchor: DOMRect } (below a button) or { beside: DOMRect } (submenu).
   */
  let { items, at, onpick, search = false, depth = 0 } = $props();

  let el = $state();
  let listEl = $state();
  let more = $state(false); // (more of the menu below: its bottom fades, so it shows it scrolls)
  const fade = () => (more = Boolean(listEl) && listEl.scrollTop + listEl.clientHeight < listEl.scrollHeight - 2);
  $effect(() => {
    void shown.length;
    if (listEl) requestAnimationFrame(fade);
  });
  let input = $state();
  let pos = $state({ left: -9999, top: -9999 });
  let open = $state(-1); // index of the item whose submenu is open
  let subAt = $state(null);
  let query = $state('');
  let hoverTimer;

  const resolve = (list) => (typeof list === 'function' ? list() : list);

  /** With a search query, nested submenus flatten into matching leaves (with their path as a hint). */
  const shown = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    const out = [];
    const walk = (list, path) => {
      for (const it of resolve(list)) {
        if (it === '-' || it.heading) continue;
        if (it.items) walk(it.items, [...path, it.label]);
        else if (it.label.toLowerCase().includes(q)) out.push({ ...it, hint: it.hint ?? path.join(' / ') });
      }
    };
    walk(items, []);
    return out.length ? out : [{ heading: 'No matches' }];
  });

  $effect(() => {
    void at;
    void shown;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let left;
    let top;
    if (at.beside) {
      left = at.beside.right - 4;
      if (left + w > innerWidth - 8) left = at.beside.left - w + 4;
      top = at.beside.top - 7;
    } else if (at.anchor) {
      left = at.anchor.right - w;
      top = at.anchor.bottom + 6;
      if (top + h > innerHeight - 8) top = at.anchor.top - h - 6;
    } else {
      left = at.x;
      top = at.y;
      if (left + w > innerWidth - 8) left = at.x - w;
      if (top + h > innerHeight - 8) top = at.y - h;
    }
    pos = {
      left: Math.max(8, Math.min(left, innerWidth - w - 8)),
      top: Math.max(8, Math.min(top, innerHeight - h - 8)),
    };
  });

  $effect(() => {
    if (search && input && matchMedia('(pointer: fine)').matches) input.focus();
  });

  function openSub(i, itemEl) {
    clearTimeout(hoverTimer);
    if (open === i) return;
    open = i;
    subAt = { beside: itemEl.getBoundingClientRect() };
  }

  function onenter(i, it, e) {
    clearTimeout(hoverTimer);
    const target = e.currentTarget;
    hoverTimer = setTimeout(() => (it.items && !it.disabled ? openSub(i, target) : (open = -1)), it.items ? 90 : 160);
  }

  function activate(i, it, e) {
    if (it.disabled) return;
    if (it.items) return openSub(i, e.currentTarget);
    onpick(it);
  }

  async function onkeydown(e) {
    const buttons = [...el.querySelectorAll(':scope > .list .item:not(:disabled)')];
    const i = buttons.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? (i + 1) % buttons.length : (i - 1 + buttons.length) % buttons.length;
      buttons[next]?.focus();
    } else if (e.key === 'ArrowRight' && i >= 0) {
      const idx = Number(buttons[i].dataset.index);
      if (shown[idx]?.items) {
        e.preventDefault();
        openSub(idx, buttons[i]);
        await tick();
      }
    } else if (e.key === 'ArrowLeft' && depth > 0) {
      e.preventDefault();
      el.dispatchEvent(new CustomEvent('menu-back', { bubbles: true }));
    }
  }

  function onback(e) {
    if (e.target === el) return; // came from this panel: let the parent handle it
    e.stopPropagation();
    const btn = el.querySelector(`:scope > .list .item[data-index="${open}"]`);
    open = -1;
    btn?.focus();
  }
</script>

{#snippet entry(it, i)}
  <button
    class={['item', { danger: it.danger, open: open === i }]}
    role="menuitem"
    data-index={i}
    disabled={it.disabled}
    onpointerenter={(e) => onenter(i, it, e)}
    onclick={(e) => activate(i, it, e)}
  >
    {#if it.cover}
      <PlaylistCover id={it.cover} name={it.label} size="mini" />
    {:else if it.icon}
      <Icon name={it.icon} />
    {:else}
      <span class="blank"></span>
    {/if}
    <span class="label">
      {it.label}
      {#if it.hint}<small>{it.hint}</small>{/if}
    </span>
    {#if it.checked}<span class="check"><Icon name="check" /></span>{/if}
    {#if it.kbd}<kbd>{it.kbd}</kbd>{/if}
    {#if it.items}<span class="more"><Icon name="chevron" /></span>{/if}
  </button>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="menu"
  role="menu"
  tabindex="-1"
  bind:this={el}
  style:left="{pos.left}px"
  style:top="{pos.top}px"
  style:z-index={50 + depth}
  {onkeydown}
  onmenu-back={onback}
  onpointerleave={() => clearTimeout(hoverTimer)}
>
  {#if search}
    <label class="search">
      <Icon name="search" />
      <input bind:this={input} bind:value={query} placeholder="Find a playlist…" onkeydown={(e) => e.stopPropagation()} />
    </label>
  {/if}
  <div class={['list', { more }]} bind:this={listEl} onscroll={fade}>
    {#each shown as it, i (i)}
      {#if it === '-'}
        <div class="sep"></div>
      {:else if it.heading}
        <div class="heading">{it.heading}</div>
      {:else if it.remove}
        <div class="with-x">
          {@render entry(it, i)}
          <button class="x" title={it.remove.label} aria-label={it.remove.label} onclick={() => onpick({ run: it.remove.run })}>
            <Icon name="x" />
          </button>
        </div>
      {:else}
        {@render entry(it, i)}
      {/if}
    {/each}
  </div>
</div>

{#if open >= 0 && shown[open]?.items}
  <MenuPanel items={resolve(shown[open].items)} at={subAt} search={shown[open].search} depth={depth + 1} {onpick} />
{/if}

<style>
  .menu {
    position: fixed;
    display: flex;
    flex-direction: column;
    min-width: 220px;
    max-width: 320px;
    max-height: calc(100dvh - 16px); /* (as tall as the window lets it: "Delete playlist" in view) */
    padding: 6px;
    border: 1px solid var(--border-2);
    border-radius: 14px;
    background: #17171c;
    box-shadow: 0 24px 60px -12px rgb(0 0 0 / 0.75);
    animation: menu-in 0.12s ease-out;
  }
  .menu:focus {
    outline: none;
  }
  @keyframes menu-in {
    from {
      opacity: 0;
      transform: translateY(-3px) scale(0.985);
    }
  }
  .list {
    overflow-y: auto;
  }
  .list.more {
    mask-image: linear-gradient(#000 calc(100% - 28px), transparent);
  }
  .search {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    margin: 0 0 6px;
    padding: 0 10px;
    height: 34px;
    border-radius: 9px;
    background: var(--input);
    box-shadow: inset 0 0 0 1px var(--border-2);
    color: var(--text-3);
  }
  .search input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: 0;
    background: none;
    font-size: 13px;
  }
  .item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 7px 10px;
    border-radius: 8px;
    color: var(--text);
    font-size: 13.5px;
    text-align: left;
  }
  .item:hover,
  .item:focus-visible,
  .item.open {
    background: rgb(255 255 255 / 0.07);
    outline: none;
  }
  .item:disabled {
    opacity: 0.4;
    pointer-events: none;
  }
  .item > :global(svg) {
    color: var(--text-2);
    font-size: 16px;
  }
  .item.danger,
  .item.danger > :global(svg) {
    color: var(--danger);
  }
  .with-x {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .with-x .item {
    flex: 1;
    min-width: 0;
  }
  .x {
    display: grid;
    flex: none;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 7px;
    color: var(--text-3);
    font-size: 14px;
    opacity: 0.55;
    transition:
      opacity 0.12s,
      color 0.12s,
      background 0.12s;
  }
  .with-x:hover .x,
  .x:focus-visible {
    opacity: 1;
  }
  .x:hover,
  .x:focus-visible {
    background: color-mix(in srgb, var(--danger) 16%, transparent);
    color: var(--danger);
    outline: none;
  }
  .blank {
    width: 16px;
    flex: none;
  }
  .label {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .label small {
    overflow: hidden;
    color: var(--text-3);
    font-size: 11.5px;
    text-overflow: ellipsis;
  }
  .check {
    color: var(--accent-2);
    font-size: 15px;
  }
  .more {
    color: var(--text-3);
    font-size: 14px;
  }
  kbd {
    color: var(--text-3);
    font: 500 11px/1 inherit;
  }
  .sep {
    height: 1px;
    margin: 6px 4px;
    background: var(--border);
  }
  .heading {
    padding: 8px 10px 4px;
    color: var(--text-3);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.09em;
    text-transform: uppercase;
  }
</style>
