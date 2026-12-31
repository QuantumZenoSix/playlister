<script>
  /** Spotify Sync's choices with a good default: how playlists made on Spotify start, and what follows one deleted there. */
  let { privacy = $bindable('private'), whenGone = $bindable('folder') } = $props();
  const GONE = {
    folder: ['Move to “Deleted in Spotify”', 'moved to a folder here'],
    delete: ['Delete here too', 'deleted here too'],
    keep: ['Keep as they are', 'kept here'],
  };
</script>

<details class="options">
  <summary>
    <b>Options</b>
    <span>New playlists on Spotify are {privacy}; ones deleted there are {GONE[whenGone][1]}</span>
  </summary>
  <label>
    <span class="text"><b>Playlists made on Spotify</b><small>When Playlister makes one there</small></span>
    <select class="input" bind:value={privacy}>
      <option value="private">Private</option>
      <option value="public">Public</option>
    </select>
  </label>
  <label>
    <span class="text"><b>Deleted on Spotify</b><small>A synced playlist you delete on Spotify, here</small></span>
    <select class="input" bind:value={whenGone}>
      {#each Object.entries(GONE) as [value, [label]] (value)}<option {value}>{label}</option>{/each}
    </select>
  </label>
</details>

<style>
  .options {
    flex: none;
    border: 1px solid var(--border);
    border-radius: 12px;
    text-align: left;
  }
  summary {
    padding: 11px 14px;
    color: var(--text-3);
    font-size: 12.5px;
    line-height: 1.45;
    cursor: pointer;
  }
  summary b {
    margin: 0 6px 0 2px;
    color: var(--text);
    font-size: 13px;
    font-weight: 600;
  }
  label {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 14px;
    padding: 11px 14px;
    border-top: 1px solid var(--border);
  }
  .text {
    display: flex;
    flex: 1 1 180px;
    flex-direction: column;
    gap: 1px;
  }
  .text b {
    font-size: 13px;
    font-weight: 600;
  }
  .text small {
    color: var(--text-3);
    font-size: 12.5px;
  }
  select {
    width: auto;
    max-width: 100%;
    height: 32px;
    padding: 0 8px;
    font-size: 12.5px;
  }
</style>
