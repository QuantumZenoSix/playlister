<script>
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { ui } from '../lib/ui.svelte.js';

  /** The keyboard shortcuts (? from anywhere, or Settings). */
  let dialog = $state();
  const mod = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform) ? '⌘' : 'Ctrl';
  const GROUPS = [
    {
      title: 'Playing',
      keys: [
        [['Space'], 'Play / pause'],
        [['Enter'], 'Play the selected tracks'],
        [['Double-click'], 'Play a row (or choose its file, if it has nothing to play)'],
        [['Media keys'], 'Play / pause, next, previous'],
        [['← / →'], 'On the seek bar: back or forward 5 seconds (Page Up / Down: 30)'],
      ],
    },
    {
      title: 'Finding and choosing',
      keys: [
        [['/'], 'Find in this list'],
        [[mod, 'A'], 'Select everything shown'],
        [['Shift', 'click'], 'Select a range'],
        [['Esc'], 'Clear the search or the selection, or close a panel'],
      ],
    },
    {
      title: 'Changing',
      keys: [
        [['Delete'], 'Remove the selection from the playlist (from the library in All tracks)'],
        [[mod, 'Z'], 'Undo the last change'],
        [['F2'], 'Rename the selected playlist or folder'],
      ],
    },
    {
      title: 'Around',
      keys: [
        [[mod, 'B'], 'Hide or show the sidebar'],
        [['?'], 'These shortcuts'],
      ],
    },
  ];

  $effect(() => {
    if (!ui.shortcuts) {
      if (dialog?.open) dialog.close();
      return;
    }
    untrack(() => !dialog.open && dialog.showModal());
  });
  const close = () => (ui.shortcuts = false);
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="shortcuts" aria-label="Keyboard shortcuts" onclose={close} onclick={(e) => e.target === dialog && close()}>
  {#if ui.shortcuts}
    <header>
      <h2><Icon name="menu" />Keyboard shortcuts</h2>
      <button class="icon-btn" aria-label="Close" onclick={close}><Icon name="x" /></button>
    </header>
    <div class="body">
      {#each GROUPS as g (g.title)}
        <section>
          <h3>{g.title}</h3>
          <dl>
            {#each g.keys as [keys, what] (what)}
              <dt>
                {#each keys as k, i (i)}{#if i}<span class="plus">+</span>{/if}<kbd>{k}</kbd>{/each}
              </dt>
              <dd>{what}</dd>
            {/each}
          </dl>
        </section>
      {/each}
    </div>
  {/if}
</dialog>

<style>
  .shortcuts {
    width: min(680px, calc(100vw - 24px));
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 18px 16px 6px 24px;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0;
    font-size: 19px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  h2 :global(svg) {
    color: var(--accent-2);
  }
  .body {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
    gap: 6px 28px;
    max-height: calc(var(--room) - 120px);
    overflow-y: auto;
    padding: 4px 24px 22px;
  }
  h3 {
    margin: 14px 0 8px;
    color: var(--text-3);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 8px 14px;
    align-items: baseline;
    margin: 0;
  }
  dt {
    display: flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
  }
  dd {
    margin: 0;
    color: var(--text-2);
    font-size: 13px;
    line-height: 1.45;
  }
  kbd {
    display: inline-block;
    min-width: 22px;
    padding: 2px 7px;
    border-radius: 6px;
    background: var(--panel-2);
    box-shadow:
      inset 0 0 0 1px var(--border-2),
      inset 0 -2px 0 rgb(0 0 0 / 0.35);
    color: var(--text);
    font-family: inherit;
    font-size: 12px;
    font-weight: 600;
    line-height: 1.5;
    text-align: center;
  }
  .plus {
    color: var(--text-3);
    font-size: 11px;
  }
</style>
