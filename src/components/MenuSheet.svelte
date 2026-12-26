<script>
  import { fade, fly } from 'svelte/transition';
  import Icon from './Icon.svelte';
  import TrackArt from './TrackArt.svelte';
  import Cover from './Cover.svelte';
  import PlaylistCover from './PlaylistCover.svelte';
  import ArtistLinks from './ArtistLinks.svelte';
  import { store } from '../lib/store.svelte.js';

  /**
   * A menu as a sheet from the bottom of the screen (on a phone, instead of MenuPanel's popup):
   * big targets, room for long menus, and a submenu opens in its place (with a way back). `head`:
   * { track } or { label }, what it's about. A tap outside closes it (Menu.svelte), and so does
   * a swipe down.
   */
  let { items, head = null, search = false, onpick, onclose } = $props();

  const resolve = (list) => (typeof list === 'function' ? list() : list);
  let stack = $state([]); // submenus opened: [{ label, items, search }]
  let query = $state('');
  const level = $derived(stack.at(-1) ?? { items, search });

  /** With a search query, nested submenus flatten into matching leaves (with their path as a hint). */
  const shown = $derived.by(() => {
    const list = resolve(level.items);
    const q = query.trim().toLowerCase();
    if (!q) return list;
    const out = [];
    const walk = (l, path) => {
      for (const it of resolve(l)) {
        if (it === '-' || it.heading) continue;
        if (it.items) walk(it.items, [...path, it.label]);
        else if (it.label.toLowerCase().includes(q)) out.push({ ...it, hint: it.hint ?? path.join(' / ') });
      }
    };
    walk(list, []);
    return out.length ? out : [{ heading: 'No matches' }];
  });

  function activate(it) {
    if (it.disabled) return;
    if (it.items) {
      stack = [...stack, { label: it.label, items: resolve(it.items), search: it.search }];
      query = '';
      return;
    }
    onpick(it);
  }
  function back() {
    stack = stack.slice(0, -1);
    query = '';
  }

  // A swipe down from its top (the handle, the header) closes it. (The list itself scrolls.)
  let el = $state();
  let listEl = $state();
  // (More below than fits: the list fades out at its bottom edge, until it's scrolled there.)
  let more = $state(false);
  const checkMore = () => listEl && (more = listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight > 4);
  $effect(() => {
    void shown;
    requestAnimationFrame(checkMore);
  });
  let swipe = null; // { id, y }
  let dy = $state(0);
  function onpointerdown(e) {
    // (Not from a link in the header, the track's artist or album: a tap there follows it.)
    if (e.pointerType === 'mouse' || e.target.closest('a') || !e.target.closest('.grab, .head, .back')) return;
    swipe = { id: e.pointerId, y: e.clientY };
    el.setPointerCapture(e.pointerId);
  }
  function onpointermove(e) {
    if (!swipe || e.pointerId !== swipe.id) return;
    dy = Math.max(0, e.clientY - swipe.y);
  }
  function onpointerup(e) {
    if (!swipe || e.pointerId !== swipe.id) return;
    swipe = null;
    if (dy > 90) onclose();
    dy = 0;
  }
</script>

{#snippet entry(it)}
  <button class={['item', { danger: it.danger }]} role="menuitem" disabled={it.disabled} onclick={() => activate(it)}>
    {#if it.cover}
      <PlaylistCover id={it.cover} name={it.label} size="xs" />
    {:else if it.icon}
      <span class="ic"><Icon name={it.icon} /></span>
    {:else}
      <span class="ic"></span>
    {/if}
    <span class="label">
      {it.label}
      {#if it.hint}<small>{it.hint}</small>{/if}
    </span>
    {#if it.checked}<span class="check"><Icon name="check" /></span>{/if}
    {#if it.items}<span class="more"><Icon name="chevron" /></span>{/if}
  </button>
{/snippet}

<div class="sheet-backdrop" transition:fade={{ duration: 160 }}></div>
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class={['menu', 'sheet', { dragging: dy > 0 }]}
  role="menu"
  tabindex="-1"
  bind:this={el}
  style:transform={dy ? `translateY(${dy}px)` : null}
  transition:fly={{ y: 320, duration: 220, opacity: 1 }}
  {onpointerdown}
  {onpointermove}
  {onpointerup}
  onpointercancel={onpointerup}
>
  <div class="grab" aria-hidden="true"></div>
  {#if stack.length}
    <button class="back" onclick={back}><span class="flip"><Icon name="chevron" /></span>{level.label}</button>
  {:else if head?.track}
    <div class="head">
      {#if head.track.cover}<TrackArt track={head.track} size={44} />{:else}<Cover name={head.track.album || head.track.title} size="sm" />{/if}
      <div class="who">
        <b>{head.track.title || 'Untitled'}</b>
        <span
          ><ArtistLinks field={head.track.artist} onclick={() => onclose()} />{#if head.track.album}{' · '}<a
              class="album"
              href={store.albumHrefOf(head.track)}
              title="Your tracks from {head.track.album}"
              onclick={() => onclose()}>{head.track.album}</a
            >{/if}</span
        >
      </div>
    </div>
  {:else if head?.label}
    <div class="head"><div class="who"><b>{head.label}</b></div></div>
  {/if}
  {#if level.search}
    <label class="search">
      <Icon name="search" />
      <input bind:value={query} placeholder="Find a playlist…" />
    </label>
  {/if}
  <div class={['list', { more }]} bind:this={listEl} onscroll={checkMore}>
    {#each shown as it, i (i)}
      {#if it === '-'}
        <div class="sep"></div>
      {:else if it.heading}
        <div class="heading">{it.heading}</div>
      {:else if it.remove}
        <div class="with-x">
          {@render entry(it)}
          <button class="x" aria-label={it.remove.label} onclick={() => onpick({ run: it.remove.run })}><Icon name="x" /></button>
        </div>
      {:else}
        {@render entry(it)}
      {/if}
    {/each}
  </div>
</div>

<style>
  .sheet-backdrop {
    position: fixed;
    inset: 0;
    z-index: 49;
    background: rgb(0 0 0 / 0.55);
  }
  .sheet {
    position: fixed;
    inset: auto 0 0 0;
    z-index: 50;
    display: flex;
    flex-direction: column;
    max-height: min(78dvh, 640px);
    padding: 6px 10px calc(10px + env(safe-area-inset-bottom));
    border-top: 1px solid var(--border-2);
    border-radius: 18px 18px 0 0;
    background: #17171c;
    box-shadow: 0 -20px 60px -10px rgb(0 0 0 / 0.7);
    transition: transform 0.2s ease;
    touch-action: pan-y;
  }
  .sheet.dragging {
    transition: none;
  }
  .sheet:focus {
    outline: none;
  }
  .grab {
    flex: none;
    width: 100%;
    height: 20px;
    margin: -6px 0 0;
    background: linear-gradient(rgb(255 255 255 / 0.22), rgb(255 255 255 / 0.22)) center / 38px 4px no-repeat;
  }
  /* (Its top: a swipe down there closes it, rather than scrolling.) */
  .grab,
  .head,
  .back {
    touch-action: none;
  }
  .head {
    display: flex;
    flex: none;
    align-items: center;
    gap: 12px;
    padding: 4px 8px 12px;
    border-bottom: 1px solid var(--border);
    margin-bottom: 6px;
  }
  .who {
    display: grid;
    min-width: 0;
  }
  .who b,
  .who span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .who b {
    font-size: 15px;
    font-weight: 600;
  }
  .who span {
    color: var(--text-2);
    font-size: 13px;
  }
  .album {
    color: inherit;
    text-underline-offset: 2px;
  }
  .back {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    padding: 8px 8px 12px;
    border-bottom: 1px solid var(--border);
    margin-bottom: 6px;
    color: var(--text);
    font-size: 15px;
    font-weight: 600;
    text-align: left;
  }
  .flip {
    display: grid;
    color: var(--text-2);
    transform: scaleX(-1);
  }
  .search {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    margin: 0 4px 6px;
    padding: 0 12px;
    height: 42px;
    border-radius: 10px;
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
    font-size: 16px; /* (16px: phones don't zoom in on it) */
  }
  .list {
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .list.more {
    mask-image: linear-gradient(#000 calc(100% - 36px), transparent);
  }
  .item {
    display: flex;
    align-items: center;
    gap: 14px;
    width: 100%;
    min-height: 48px;
    padding: 6px 10px;
    border-radius: 10px;
    color: var(--text);
    font-size: 15px;
    text-align: left;
  }
  .item:active {
    background: rgb(255 255 255 / 0.08);
  }
  .item:disabled {
    opacity: 0.4;
  }
  .ic {
    display: grid;
    flex: none;
    place-items: center;
    width: 22px;
    color: var(--text-2);
    font-size: 19px;
  }
  .item.danger,
  .item.danger .ic {
    color: var(--danger);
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
    font-size: 12.5px;
    text-overflow: ellipsis;
  }
  .check {
    color: var(--accent-2);
    font-size: 17px;
  }
  .more {
    color: var(--text-3);
    font-size: 16px;
  }
  .with-x {
    display: flex;
    align-items: center;
  }
  .with-x .item {
    flex: 1;
    min-width: 0;
  }
  .x {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 10px;
    color: var(--text-3);
    font-size: 16px;
  }
  .sep {
    height: 1px;
    margin: 6px 6px;
    background: var(--border);
  }
  .heading {
    padding: 10px 10px 4px;
    color: var(--text-3);
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.09em;
    text-transform: uppercase;
  }
</style>
