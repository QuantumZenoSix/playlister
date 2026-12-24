<script>
  import Icon from '../Icon.svelte';

  /**
   * What a Stats tile or card counts, as a small label: { icon, label, title, kind }.
   * kind 'spotify' (with your Spotify history), 'here' (Playlister only) or 'disk' (this computer).
   */
  let { scope } = $props();
</script>

<span class={['scope', scope.kind]} title={scope.title}>
  <Icon name={scope.icon} />{scope.label}
  <span class="sr">: {scope.title}</span>
</span>

<style>
  .scope {
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 5px;
    width: max-content;
    max-width: 100%;
    padding: 2px 8px 2px 6px;
    border-radius: 999px;
    background: var(--panel-2);
    box-shadow: inset 0 0 0 1px var(--border);
    color: var(--text-3);
    font-size: 11px;
    font-weight: 500;
    line-height: 1.5;
    white-space: nowrap;
    cursor: help;
  }
  .scope :global(svg) {
    flex: none;
    font-size: 12px;
  }
  .here :global(svg) {
    color: var(--accent-2);
  }
  .spotify {
    background: rgb(30 215 96 / 0.08);
    box-shadow: inset 0 0 0 1px rgb(30 215 96 / 0.22);
    color: var(--text-2);
  }
  .spotify :global(svg) {
    color: #1ed760;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
