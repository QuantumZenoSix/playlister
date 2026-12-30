<script>
  import Icon from './Icon.svelte';
  import { store } from '../lib/store.svelte.js';
  import { fmtCount } from '../lib/util.js';

  /**
   * Finding tracks in the list (fuzzy, see fuzzy.js), with how many match of those here.
   * `/` focuses it from anywhere, Esc clears it (see App.svelte: it looks for #track-search).
   */
</script>

<label class="search">
  <Icon name="search" />
  <input
    id="track-search"
    bind:value={store.query}
    type="search"
    placeholder="Find in {store.currentList ? 'this playlist' : store.named?.album ? 'this album' : store.named ? 'their tracks' : 'your library'}…"
    aria-label="Find tracks"
    autocomplete="off"
    spellcheck="false"
  />
  {#if store.query}
    <span class="found" title="{fmtCount(store.visible.length)} of the {fmtCount(store.baseTracks.length)} tracks here match"
      >{fmtCount(store.visible.length)}/{fmtCount(store.baseTracks.length)}</span
    >
    <button class="clear" aria-label="Clear search" onclick={() => (store.query = '')}><Icon name="x" /></button>
  {:else}
    <kbd title="Press / to find">/</kbd>
  {/if}
</label>

<style>
  /* (Starts small and grows to 300 px when there's room: laid out at 300, it would put the
     header's tools on a second line before shrinking.) */
  .search {
    display: flex;
    flex: 1 1 180px;
    max-width: 300px;
    align-items: center;
    gap: 10px;
    min-width: 200px;
    height: 38px;
    padding: 0 8px 0 14px;
    border-radius: 999px;
    border: 1px solid var(--border-2);
    background: rgb(0 0 0 / 0.28);
    color: var(--text-3);
    font-size: 15px;
    transition:
      border-color 0.15s,
      box-shadow 0.15s,
      background 0.15s;
  }
  .search:focus-within {
    border-color: rgb(139 123 255 / 0.7);
    background: rgb(0 0 0 / 0.45);
    box-shadow: 0 0 0 4px rgb(139 123 255 / 0.16);
    color: var(--text-2);
  }
  .search input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: 0;
    background: none;
    color: var(--text);
    font-size: 14px;
    text-overflow: ellipsis; /* (a narrow box: "Find in this play…", not a word cut in half) */
  }
  .search input::placeholder {
    color: var(--text-3);
  }
  .search input::-webkit-search-cancel-button {
    display: none;
  }
  kbd {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    margin-right: 2px;
    border-radius: 6px;
    border: 1px solid var(--border-2);
    color: var(--text-3);
    font: 500 11px/1 inherit;
  }
  /* How many tracks match the search, of those here. */
  .found {
    flex: none;
    color: var(--text-3);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .clear {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    color: var(--text-2);
    font-size: 14px;
  }
  .clear:hover {
    background: var(--hover-strong);
    color: var(--text);
  }
  /* (A finger needs more than its 26 px: the same reach as the app's small icon buttons.) */
  @media (pointer: coarse) {
    .clear {
      position: relative;
    }
    .clear::after {
      position: absolute;
      inset: -9px;
      content: '';
    }
  }
  /* (Something typed: room for it, beside the count and ×.) */
  .search:has(input:not(:placeholder-shown)) {
    flex-basis: 300px;
  }
  @media (max-width: 760px) {
    /* (Between + and ⋯ in the header's row: Hero.) */
    kbd {
      display: none;
    }
  }
</style>
