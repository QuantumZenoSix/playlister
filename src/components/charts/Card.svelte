<script>
  import Scope from './Scope.svelte';

  /**
   * A Stats card: a title, a line under it, and what it shows. With `tableable`, a button switches
   * its chart to a table of the same numbers (handed to the content as `table`). `scope` labels
   * what it counts (see Scope.svelte).
   */
  let { title, sub = '', tableable = false, wide = false, scope = null, children } = $props();
  let table = $state(false);
</script>

<section class={['card', { wide }]}>
  <header>
    <div>
      <h3>{title}</h3>
      {#if sub}<p>{sub}</p>{/if}
    </div>
    {#if scope || tableable}
      <div class="tools">
        {#if scope}<Scope {scope} />{/if}
        {#if tableable}
          <button class="btn ghost sm" aria-pressed={table} title={table ? 'Show as a chart' : 'Show as a table'} onclick={() => (table = !table)}>
            {table ? 'Chart' : 'Table'}
          </button>
        {/if}
      </div>
    {/if}
  </header>
  {@render children(table)}
</section>

<style>
  .card {
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-width: 0;
    padding: 16px 18px 18px;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--panel);
  }
  .wide {
    grid-column: 1 / -1;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px 12px;
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    margin-left: auto;
  }
  h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 650;
  }
  p {
    margin: 3px 0 0;
    color: var(--text-3);
    font-size: 12.5px;
  }
</style>
