<script>
  import { untrack } from 'svelte';

  /**
   * A name edited in place (a playlist's or folder's): Enter or clicking away saves, Esc cancels.
   * Clicks inside don't reach what it sits in (a link, a draggable row).
   */
  let { value, onsave, oncancel, class: cls = '', label = 'Name' } = $props();
  let text = $state(untrack(() => value)); // (starts from the name; your typing isn't overwritten)
  let done = false;

  function finish(save) {
    if (done) return;
    done = true;
    const name = text.trim();
    if (save && name && name !== value) onsave(name);
    else oncancel();
  }

  const focus = (el) => {
    el.focus();
    el.select();
  };
</script>

<input
  class={['inline-name', cls]}
  bind:value={text}
  aria-label={label}
  spellcheck="false"
  autocomplete="off"
  {@attach focus}
  onkeydown={(e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  }}
  onblur={() => finish(true)}
  onclick={(e) => {
    e.preventDefault();
    e.stopPropagation();
  }}
  ondblclick={(e) => e.stopPropagation()}
  onmousedown={(e) => e.stopPropagation()}
  ondragstart={(e) => e.preventDefault()}
/>

<style>
  .inline-name {
    min-width: 0;
    margin: 0;
    padding: 1px 6px;
    border: 1px solid rgb(139 123 255 / 0.7);
    border-radius: 6px;
    outline: none;
    background: rgb(0 0 0 / 0.45);
    box-shadow: 0 0 0 3px rgb(139 123 255 / 0.16);
    color: var(--text);
    font: inherit;
    letter-spacing: inherit;
  }
</style>
