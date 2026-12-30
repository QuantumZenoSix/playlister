<script>
  /**
   * A column chart of one series: columns from one baseline, a few round ticks on hairlines, labels
   * under the columns where they fit (counted back from the last), and the hovered or focused
   * column's value. With `table`, the same numbers as a table.
   * points: [{ key, label, short?, value, note? }]: `label` names it in full (tooltip, table),
   * `short` under the column, `note` a second line in the tooltip.
   */
  let { points = [], format = String, name = 'Value', height = 180, table = false } = $props();
  let width = $state(0);
  let at = $state(-1);

  /** Round ticks from 0 past the highest value: steps of 1, 2, 2.5 or 5 × 10ⁿ, about four of them. */
  const ticks = $derived.by(() => {
    const max = Math.max(0, ...points.map((p) => p.value));
    if (max <= 0) return [0, 1];
    const raw = max / 4;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    const out = [];
    for (let v = 0; v < max + step * 0.999; v += step) out.push(Number(v.toPrecision(12)));
    return out;
  });
  const top = $derived(ticks.at(-1) || 1);
  // Labels every n-th column, so they don't collide (about 56px each).
  const every = $derived(Math.max(1, Math.ceil(points.length / Math.max(1, Math.floor((width - 48) / 56)))));
  const shown = (i) => (points.length - 1 - i) % every === 0;
</script>

{#if table}
  <div class="table-wrap">
    <table>
      <thead><tr><th scope="col">{points.length && points[0].label.match(/^\d{4}$/) ? 'Year' : 'When'}</th><th scope="col">{name}</th></tr></thead>
      <tbody>
        {#each points as p (p.key)}
          <tr><th scope="row">{p.label}</th><td>{format(p.value)}{p.note ? ` · ${p.note}` : ''}</td></tr>
        {/each}
      </tbody>
    </table>
  </div>
{:else}
  <div class="chart" role="group" aria-label={name} style:--plot-h="{height}px" {@attach (el) => { const ro = new ResizeObserver(() => (width = el.clientWidth)); ro.observe(el); return () => ro.disconnect(); }} onpointerleave={() => (at = -1)}>
    <div class="plot">
      {#each ticks as t (t)}
        <div class="tick" style:bottom="{(t / top) * 100}%"><span>{format(t)}</span></div>
      {/each}
      <div class="cols">
        {#each points as p, i (p.key)}
          <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
          <div
            class={['slot', { on: at === i }]}
            role="img"
            tabindex="0"
            aria-label="{p.label}: {format(p.value)}{p.note ? `, ${p.note}` : ''}"
            onpointerenter={() => (at = i)}
            onfocus={() => (at = i)}
            onblur={() => (at = -1)}
          >
            {#if p.value > 0}<div class="col" style:height="{(p.value / top) * 100}%"></div>{/if}
          </div>
        {/each}
      </div>
      {#if at >= 0 && points[at]}
        <div class="tip" style:left="{((at + 0.5) / points.length) * 100}%" style:bottom="{Math.min(100, (points[at].value / top) * 100)}%">
          <b>{format(points[at].value)}</b>
          <span>{points[at].label}</span>
          {#if points[at].note}<span>{points[at].note}</span>{/if}
        </div>
      {/if}
    </div>
    <div class="labels" aria-hidden="true">
      {#each points as p, i (p.key)}
        <span class={{ last: i === points.length - 1 && points.length > 1 }}>{shown(i) ? (p.short ?? p.label) : ''}</span>
      {/each}
    </div>
  </div>
{/if}

<style>
  .chart {
    --gutter: 48px;
    position: relative;
    padding-top: 8px;
  }
  .plot {
    position: relative;
    height: var(--plot-h);
    margin-left: var(--gutter);
  }
  .tick {
    position: absolute;
    left: 0;
    right: 0;
    border-top: 1px solid var(--border);
  }
  .tick span {
    position: absolute;
    right: calc(100% + 8px);
    top: -7px;
    color: var(--text-3);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .cols {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: flex-end;
  }
  .slot {
    display: flex;
    flex: 1;
    align-items: flex-end;
    justify-content: center;
    min-width: 0;
    height: 100%;
    border-radius: 6px;
    outline: none;
  }
  .slot.on {
    background: rgb(255 255 255 / 0.04);
  }
  .slot:focus-visible {
    box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--accent) 60%, transparent);
  }
  .col {
    width: min(24px, calc(100% - 2px));
    min-height: 2px;
    border-radius: 4px 4px 0 0;
    background: var(--accent);
    transition: filter 0.12s;
  }
  .on .col {
    filter: brightness(1.25);
  }
  .labels {
    display: flex;
    margin: 6px 0 0 var(--gutter);
  }
  .labels span {
    display: flex;
    flex: 1;
    justify-content: center;
    min-width: 0;
    color: var(--text-3);
    font-size: 11px;
    white-space: nowrap;
  }
  /* (The last one ends at the plot's edge instead of past it.) */
  .labels span.last {
    justify-content: flex-end;
  }
  .tip {
    position: absolute;
    z-index: 2;
    display: grid;
    gap: 1px;
    margin-bottom: 8px;
    padding: 6px 9px;
    border: 1px solid var(--border-2);
    border-radius: 8px;
    background: #1f1f26;
    box-shadow: 0 10px 30px -8px rgb(0 0 0 / 0.7);
    color: var(--text-2);
    font-size: 11.5px;
    white-space: nowrap;
    transform: translateX(-50%);
    pointer-events: none;
  }
  .tip b {
    color: var(--text);
    font-size: 13px;
  }
  .table-wrap {
    max-height: 260px;
    overflow: auto;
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
    position: sticky;
    top: 0;
    background: var(--panel);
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
