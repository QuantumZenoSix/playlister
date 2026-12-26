<script>
  import { store } from '../lib/store.svelte.js';
  import { artistHref } from '../lib/names.js';

  /**
   * A track's artists, each a link to their page (an artist field can name several: see names.js),
   * with what's between them ("feat.", commas) as plain text.
   * hits: the letters a search matched (indexes into the field), marked.
   * onclick / ondblclick: also run on a link's click (close a panel; in a track row, not a row click).
   */
  let { field, hits = null, fallback = 'Unknown artist', onclick = undefined, ondblclick = undefined } = $props();
  const parts = $derived(store.artists.parts(field));

  /** A run's text in pieces, the matched letters marked: [{ text, on }]. */
  function pieces(p) {
    const on = new Set((hits ?? []).filter((i) => i >= p.start && i < p.start + p.text.length).map((i) => i - p.start));
    if (!on.size) return [{ text: p.text, on: false }];
    const out = [];
    for (let i = 0; i < p.text.length; i++) {
      const m = on.has(i);
      if (out.at(-1)?.on === m) out.at(-1).text += p.text[i];
      else out.push({ text: p.text[i], on: m });
    }
    return out;
  }
</script>

{#snippet text(p)}{#each pieces(p) as r, i (i)}{#if r.on}<mark>{r.text}</mark>{:else}{r.text}{/if}{/each}{/snippet}

{#if !parts.some((p) => p.name)}{fallback}{:else}{#each parts as p (p.start)}{#if p.name}<a
        class="name-link"
        href={artistHref(p.name)}
        title="Your tracks by {p.name}"
        draggable="false"
        {onclick}
        {ondblclick}>{@render text(p)}</a
      >{:else}{@render text(p)}{/if}{/each}{/if}

<style>
  .name-link {
    color: inherit;
    text-underline-offset: 2px;
  }
  .name-link:hover {
    color: var(--text);
    text-decoration: underline;
  }
  mark {
    border-radius: 2px;
    background: rgb(139 123 255 / 0.22);
    color: inherit;
  }
</style>
