<script>
  /**
   * One whole split into parts: a tall bar of blocks (each its share wide, its share printed on it
   * where that fits), and a legend naming the parts in the same order with their amounts. The
   * hovered or focused block says all three. With `table`, a table instead.
   * parts: [{ key, label, value, color, amount }]: `amount` is the value in words ("3 hr 5 min").
   */
  let { parts = [], table = false, name = 'Amount' } = $props();
  let width = $state(0);
  let at = $state(-1);

  const total = $derived(parts.reduce((n, p) => n + p.value, 0));
  const shown = $derived(parts.filter((p) => p.value > 0));
  const share = (p) => (total > 0 ? p.value / total : 0);
  const pct = (p) => {
    const s = share(p) * 100;
    return s > 0 && s < 1 ? '<1%' : `${Math.round(s)}%`;
  };
  // A block prints its share when the text fits with room to spare (about 7px a character, plus padding).
  const fits = (p) => share(p) * width >= pct(p).length * 7 + 16;
</script>

{#if table}
  <table>
    <thead><tr><th scope="col">Part</th><th scope="col">{name}</th><th scope="col">Share</th></tr></thead>
    <tbody>
      {#each parts as p (p.key)}
        <tr><th scope="row">{p.label}</th><td>{p.amount}</td><td>{pct(p)}</td></tr>
      {/each}
    </tbody>
  </table>
{:else}
  <div class="wrap" role="group" aria-label={name} onpointerleave={() => (at = -1)}>
    <div class="bar" {@attach (el) => { const ro = new ResizeObserver(() => (width = el.clientWidth)); ro.observe(el); return () => ro.disconnect(); }}>
      {#each shown as p, i (p.key)}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div
          class={['part', { on: at === i }]}
          style:flex-grow={p.value}
          style:background={p.color}
          role="img"
          tabindex="0"
          aria-label="{p.label}: {p.amount}, {pct(p)}"
          onpointerenter={() => (at = i)}
          onfocus={() => (at = i)}
          onblur={() => (at = -1)}
        >
          {#if fits(p)}<span>{pct(p)}</span>{/if}
        </div>
      {/each}
    </div>
    {#if at >= 0 && shown[at]}
      <div class="tip">
        <b>{shown[at].amount}</b>
        <span>{shown[at].label} · {pct(shown[at])}</span>
      </div>
    {/if}
  </div>
  <ul class="legend">
    {#each parts as p (p.key)}
      <li class={{ none: !p.value }}><i style:background={p.color}></i>{p.label}<small>{p.amount}</small></li>
    {/each}
  </ul>
{/if}

<style>
  .wrap {
    position: relative;
  }
  .bar {
    display: flex;
    gap: 2px;
    height: 28px;
  }
  .part {
    display: flex;
    align-items: center;
    flex-basis: 0;
    min-width: 3px;
    padding: 0 8px;
    overflow: hidden;
    border-radius: 4px;
    outline: none;
    transition: filter 0.12s;
  }
  .part.on {
    filter: brightness(1.2);
  }
  .part:focus-visible {
    box-shadow: 0 0 0 2px var(--text);
  }
  /* (Every fill here is mid-dark: white reads on all of them.) */
  .part span {
    color: #fff;
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
  }
  .tip {
    position: absolute;
    left: 0;
    bottom: calc(100% + 6px);
    z-index: 2;
    display: grid;
    gap: 1px;
    padding: 6px 9px;
    border: 1px solid var(--border-2);
    border-radius: 8px;
    background: #1f1f26;
    box-shadow: 0 10px 30px -8px rgb(0 0 0 / 0.7);
    color: var(--text-2);
    font-size: 11.5px;
    white-space: nowrap;
    pointer-events: none;
  }
  .tip b {
    color: var(--text);
    font-size: 13px;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
    margin: 12px 0 0;
    padding: 0;
    list-style: none;
    font-size: 12.5px;
  }
  .legend li {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .legend li.none {
    color: var(--text-3);
  }
  .legend i {
    width: 10px;
    height: 10px;
    border-radius: 3px;
  }
  .legend small {
    color: var(--text-3);
    font-size: 12px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;
  }
  th,
  td {
    padding: 5px 8px;
    border-bottom: 1px solid var(--border);
    text-align: left;
    font-weight: 400;
  }
  thead th {
    color: var(--text-3);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  td {
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
  }
</style>
