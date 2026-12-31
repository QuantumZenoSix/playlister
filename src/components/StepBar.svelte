<script>
  import Icon from './Icon.svelte';

  /** Where you are in a window with steps: [{ id, label }]. Steps already done can be gone back to (`onpick`). */
  let { steps, at, onpick, busy = false } = $props();
  const now = $derived(steps.findIndex((s) => s.id === at));
</script>

<ol class="stepbar" aria-label="Steps">
  {#each steps as s, i (s.id)}
    <li class={{ done: i < now, on: i === now }} aria-current={i === now ? 'step' : undefined}>
      <button type="button" disabled={i >= now || busy} onclick={() => onpick(s.id)} title={i < now ? `Back to “${s.label}”` : undefined}>
        <span class="dot">{#if i < now}<Icon name="check" />{:else}{i + 1}{/if}</span>
        <span class="label">{s.label}</span>
      </button>
    </li>
  {/each}
</ol>

<style>
  .stepbar {
    display: flex;
    align-items: center;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    min-width: 0;
  }
  li + li {
    flex: 1 0 auto;
  }
  li + li::before {
    flex: 1;
    min-width: 12px;
    height: 1px;
    margin: 0 12px;
    background: var(--border-2);
    content: '';
  }
  li.on::before,
  li.done::before {
    background: color-mix(in srgb, var(--accent) 60%, transparent);
  }
  button {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    border-radius: 99px;
    color: var(--text-3);
    font-size: 12.5px;
    font-weight: 600;
    white-space: nowrap;
  }
  .on button {
    color: var(--text);
  }
  .done button {
    color: var(--text-2);
  }
  .done button:hover:not(:disabled) {
    color: var(--text);
  }
  .dot {
    display: grid;
    flex: none;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--hover-strong);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .on .dot {
    background: var(--accent);
    color: #fff;
  }
  .done .dot {
    background: color-mix(in srgb, var(--accent) 20%, transparent);
    color: var(--accent-2);
  }
  /* Phones: the name of the step you're on, the others as their numbers. */
  @media (max-width: 560px) {
    li:not(.on) .label {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
</style>
