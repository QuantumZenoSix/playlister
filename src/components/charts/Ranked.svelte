<script>
  import ArtistLinks from '../ArtistLinks.svelte';

  /**
   * A ranked list: per row its place, a picture, a name (and a line under it), a bar as long as its
   * share of the first one's, and its figure. Rows with `run` do something when clicked (play,
   * open a page), anywhere on them but the artists' names in the line under the name (`by`: an
   * artist field, each artist a link to their page; then `sub`).
   * rows: [{ key, name, by?, sub?, value, figure, run?, title? }]; `art(row)` draws the picture.
   */
  let { rows = [], art = null, empty = 'Nothing yet' } = $props();
  const max = $derived(Math.max(1, ...rows.map((r) => r.value)));
</script>

{#if rows.length}
  <ol class="ranked">
    {#each rows as r, i (r.key)}
      <li>
        {#if r.run}
          <div class="row runs">
            <button type="button" class="hit" title={r.title} aria-label={r.title || r.name} onclick={r.run}></button>{@render inner(r, i)}
          </div>
        {:else}
          <div class="row" title={r.title}>{@render inner(r, i)}</div>
        {/if}
      </li>
    {/each}
  </ol>
{:else}
  <p class="empty">{empty}</p>
{/if}

{#snippet inner(r, i)}
  <span class="n">{i + 1}</span>
  {#if art}<span class="art">{@render art(r)}</span>{/if}
  <span class="what">
    <b>{r.name}</b>
    {#if r.by || r.sub}<small>{#if r.by}<ArtistLinks field={r.by} />{#if r.sub}{' · '}{/if}{/if}{r.sub ?? ''}</small>{/if}
  </span>
  <span class="meter" aria-hidden="true"><i style:width="{(r.value / max) * 100}%"></i></span>
  <span class="fig">{r.figure}</span>
{/snippet}

<style>
  .ranked {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .row {
    display: grid;
    /* (Fixed widths after the name, so every row's bar starts and ends in the same place.) */
    grid-template-columns: 18px auto minmax(0, 1fr) minmax(48px, 30%) 68px;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 5px 6px;
    border-radius: 8px;
    color: var(--text);
    text-align: left;
  }
  .row:not(:has(.art)) {
    grid-template-columns: 18px minmax(0, 1fr) minmax(48px, 30%) 68px;
  }
  /* (The button lies under the whole row; what's on it lets clicks through, but the artists' links.) */
  .runs {
    position: relative;
  }
  .hit {
    position: absolute;
    inset: 0;
    border-radius: inherit;
  }
  .runs > :not(.hit) {
    position: relative;
    pointer-events: none;
  }
  .runs :global(.name-link) {
    pointer-events: auto;
  }
  .runs:hover,
  .runs:has(.hit:focus-visible) {
    background: var(--hover-strong);
  }
  .hit:focus-visible {
    outline: none;
  }
  .n {
    color: var(--text-3);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .art {
    display: grid;
  }
  .what {
    display: grid;
    min-width: 0;
  }
  .what b,
  .what small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .what b {
    font-size: 13px;
    font-weight: 500;
  }
  .what small {
    color: var(--text-3);
    font-size: 11.5px;
  }
  .meter {
    height: 6px;
    border-radius: 999px;
    background: color-mix(in oklab, var(--accent) 14%, var(--panel-2));
  }
  .meter i {
    display: block;
    height: 100%;
    min-width: 6px;
    border-radius: 999px;
    background: var(--accent);
  }
  .fig {
    color: var(--text-2);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }
  .empty {
    margin: 0;
    color: var(--text-3);
    font-size: 13px;
  }
  @media (max-width: 520px) {
    .row,
    .row:not(:has(.art)) {
      grid-template-columns: 18px minmax(0, 1fr) auto;
    }
    .art,
    .meter {
      display: none;
    }
  }
</style>
