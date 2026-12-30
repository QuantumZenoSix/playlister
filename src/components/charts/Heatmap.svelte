<script module>
  const fmtHour = new Intl.DateTimeFormat([], { hour: 'numeric' });
  const HOURS = Array.from({ length: 24 }, (_, h) => fmtHour.format(new Date(2000, 0, 1, h)));
</script>

<script>
  /**
   * When you listen: a row per weekday, a cell per hour, darker to brighter with more listening
   * (one hue). The hovered or focused cell says how much. With `table`, the same as a table.
   * rows: [{ label, values: number[24] }]
   */
  let { rows = [], format = String, table = false } = $props();
  let at = $state(null); // { r, h }

  const max = $derived(Math.max(0, ...rows.flatMap((r) => r.values)));
  const hourName = (h) => HOURS[h];
  /** Step 0 is nothing; steps 1–5 rise to the accent at the most listened hour. */
  const step = (v) => (v > 0 && max > 0 ? Math.max(1, Math.ceil((v / max) * 5)) : 0);
</script>

{#if table}
  <div class="table-wrap">
    <table>
      <thead>
        <tr><th scope="col">Hour</th>{#each rows as r (r.label)}<th scope="col">{r.label}</th>{/each}</tr>
      </thead>
      <tbody>
        {#each Array.from({ length: 24 }, (_, h) => h) as h (h)}
          <tr>
            <th scope="row">{hourName(h)}</th>
            {#each rows as r (r.label)}<td>{r.values[h] ? format(r.values[h]) : ''}</td>{/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{:else}
  <div class="heat" role="group" aria-label="Listening by weekday and hour (arrow keys move between hours)" onpointerleave={() => (at = null)}>
    {#each rows as r, ri (r.label)}
      <span class="day">{r.label}</span>
      {#each r.values as v, h (h)}
        <button
          type="button"
          class={['cell', `s${step(v)}`, { on: at?.r === ri && at?.h === h }]}
          tabindex={ri === 0 && h === 0 ? 0 : -1}
          aria-label="{r.label} {hourName(h)}: {v ? format(v) : 'nothing'}"
          onpointerenter={() => (at = { r: ri, h })}
          onfocus={() => (at = { r: ri, h })}
          onkeydown={(e) => {
            const dh = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            const dr = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
            if (!dh && !dr) return;
            e.preventDefault();
            const cells = e.currentTarget.parentElement.querySelectorAll('.cell');
            const nr = Math.min(rows.length - 1, Math.max(0, ri + dr));
            const nh = Math.min(23, Math.max(0, h + dh));
            cells[nr * 24 + nh]?.focus();
          }}
        ></button>
      {/each}
    {/each}
    <span></span>
    {#each Array.from({ length: 24 }, (_, h) => h) as h (h)}
      <span class="hour">{h % 6 === 0 ? hourName(h) : ''}</span>
    {/each}
    {#if at}
      <div class="tip" style:--r={at.r} style:--c={at.h}>
        <b>{rows[at.r].values[at.h] ? format(rows[at.r].values[at.h]) : 'Nothing'}</b>
        <span>{rows[at.r].label}, {hourName(at.h)}</span>
      </div>
    {/if}
  </div>
  <div class="legend" aria-hidden="true">
    <span>Less</span>
    {#each [0, 1, 2, 3, 4, 5] as s (s)}<span class="cell s{s}"></span>{/each}
    <span>More</span>
  </div>
{/if}

<style>
  .heat {
    --cell: minmax(0, 1fr);
    position: relative;
    display: grid;
    grid-template-columns: 34px repeat(24, var(--cell));
    gap: 2px;
    align-items: center;
  }
  .day,
  .hour {
    color: var(--text-3);
    font-size: 11px;
  }
  .hour {
    overflow: visible;
    padding-top: 4px;
    white-space: nowrap;
  }
  .cell {
    display: block;
    width: 100%;
    padding: 0;
    aspect-ratio: 1;
    max-height: 22px;
    border-radius: 3px;
    background: var(--panel-2);
    outline: none;
  }
  /* One hue, rising from the surface to the accent. */
  .s1 {
    background: color-mix(in oklab, var(--accent) 22%, var(--panel-2));
  }
  .s2 {
    background: color-mix(in oklab, var(--accent) 40%, var(--panel-2));
  }
  .s3 {
    background: color-mix(in oklab, var(--accent) 58%, var(--panel-2));
  }
  .s4 {
    background: color-mix(in oklab, var(--accent) 78%, var(--panel-2));
  }
  .s5 {
    background: var(--accent);
  }
  .cell.on,
  .cell:focus-visible {
    box-shadow: 0 0 0 2px var(--text);
  }
  .tip {
    position: absolute;
    left: calc(34px + (100% - 34px) * (var(--c) + 0.5) / 24);
    top: calc(var(--r) * (100% / 8));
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
    transform: translate(-50%, calc(-100% - 6px));
    pointer-events: none;
  }
  .tip b {
    color: var(--text);
    font-size: 13px;
  }
  .legend {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 3px;
    margin-top: 10px;
    color: var(--text-3);
    font-size: 11px;
  }
  .legend .cell {
    width: 12px;
    height: 12px;
  }
  .legend span:first-child {
    margin-right: 4px;
  }
  .legend span:last-child {
    margin-left: 4px;
  }
  .table-wrap {
    max-height: 260px;
    overflow: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
  }
  th,
  td {
    padding: 4px 6px;
    border-bottom: 1px solid var(--border);
    text-align: left;
    font-weight: 400;
    white-space: nowrap;
  }
  thead th {
    position: sticky;
    top: 0;
    background: var(--panel);
    color: var(--text-3);
    font-size: 11px;
    font-weight: 600;
  }
  td {
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
  }
</style>
