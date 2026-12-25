<script>
  import { untrack } from 'svelte';
  import { ui } from '../lib/ui.svelte.js';

  let dialog = $state();
  let input = $state();
  let value = $state('');
  let result = null;

  const p = $derived(ui.prompt);
  const wantsInput = $derived(p != null && p.value != null);

  $effect(() => {
    if (!ui.prompt) return;
    untrack(() => {
      value = ui.prompt.value ?? '';
      result = null;
      if (!dialog.open) dialog.showModal();
      if (input) {
        input.focus();
        input.select();
      }
    });
  });

  function submit(e) {
    e.preventDefault();
    if (wantsInput) {
      const v = value.trim();
      if (!v && !p.allowEmpty) return input?.focus();
      result = v;
    } else {
      result = true;
    }
    dialog.close();
  }

  function onclose() {
    const pending = ui.prompt;
    ui.prompt = null;
    pending?.resolve(result);
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} {onclose} onclick={(e) => e.target === dialog && dialog.close()} aria-label={p?.title}>
  {#if p}
    <form onsubmit={submit}>
      <h2>{p.title}</h2>
      {#if p.message}<p>{p.message}</p>{/if}
      {#if p.link?.href}
        <!-- (Somewhere to find what to type: e.g. a search on SoundCloud, in a new tab.) -->
        <p><a class="out" href={p.link.href} target="_blank" rel="noopener noreferrer">{p.link.label} ↗</a></p>
      {/if}
      {#if wantsInput}
        <input class="input" bind:this={input} bind:value placeholder={p.placeholder ?? ''} autocomplete="off" spellcheck="false" />
      {/if}
      <div class="actions">
        <button type="button" class="btn ghost" onclick={() => dialog.close()}>Cancel</button>
        {#if p.alt}
          <!-- A second choice (ask() resolves to 'alt') -->
          <button
            type="button"
            class="btn ghost"
            onclick={() => {
              result = 'alt';
              dialog.close();
            }}>{p.alt}</button
          >
        {/if}
        <button type="submit" class="btn {p.danger ? 'danger' : 'primary'}">{p.confirm ?? 'OK'}</button>
      </div>
    </form>
  {/if}
</dialog>

<style>
  dialog {
    width: min(440px, calc(100vw - 24px));
  }
  form {
    padding: 24px;
  }
  h2 {
    margin: 0 0 8px;
    font-size: 18px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  p {
    margin: 0 0 4px;
    color: var(--text-2);
    line-height: 1.55;
  }
  .input {
    margin-top: 12px;
  }
  .out {
    color: var(--accent);
    font-weight: 600;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 22px;
  }
</style>
