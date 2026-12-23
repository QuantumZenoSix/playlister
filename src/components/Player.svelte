<script>
  import Icon from './Icon.svelte';
  import Cover from './Cover.svelte';
  import { player } from '../lib/player.svelte.js';
  import { fmtTime } from '../lib/util.js';

  let scrub = $state(null); // seconds, while dragging the seek bar

  const track = $derived(player.current);
  const shown = $derived(scrub ?? player.time);
  const pct = $derived(player.duration ? (shown / player.duration) * 100 : 0);
  const vol = $derived(player.muted ? 0 : player.volume);
</script>

<footer class={['player', { show: player.currentId }]} aria-label="Player">
  {#if track}
    <div class="np">
      <Cover name={track.album || track.title} size="sm" />
      <div class="np-text">
        <div class="np-title">{track.title}</div>
        <div class="np-artist">{track.artist || 'Unknown artist'}</div>
      </div>
    </div>

    <div class="center">
      <div class="controls">
        <button class="icon-btn" title="Previous" aria-label="Previous" onclick={() => player.prev()}>
          <Icon name="prev" />
        </button>
        <button
          class="ctrl-play"
          title={player.paused ? 'Play' : 'Pause'}
          aria-label={player.paused ? 'Play' : 'Pause'}
          onclick={() => player.toggle()}
        >
          <Icon name={player.paused ? 'play' : 'pause'} />
        </button>
        <button class="icon-btn" title="Next" aria-label="Next" disabled={!player.hasNext} onclick={() => player.next()}>
          <Icon name="next" />
        </button>
      </div>
      <div class="progress">
        <span class="time">{fmtTime(shown)}</span>
        <input
          type="range"
          class="range"
          min="0"
          max={player.duration || 0}
          step="0.1"
          value={shown}
          style:--p="{pct}%"
          aria-label="Seek"
          oninput={(e) => (scrub = Number(e.currentTarget.value))}
          onchange={(e) => {
            player.seek(Number(e.currentTarget.value));
            scrub = null;
          }}
        />
        <span class="time">{fmtTime(player.duration)}</span>
      </div>
    </div>

    <div class="right">
      <button
        class="icon-btn sm"
        title={vol ? 'Mute' : 'Unmute'}
        aria-label={vol ? 'Mute' : 'Unmute'}
        onclick={() => player.toggleMute()}
      >
        <Icon name={vol ? 'volume' : 'mute'} />
      </button>
      <input
        type="range"
        class="range vol"
        min="0"
        max="1"
        step="0.01"
        value={vol}
        style:--p="{vol * 100}%"
        aria-label="Volume"
        oninput={(e) => player.setVolume(Number(e.currentTarget.value))}
      />
      <button class="icon-btn sm" title="Close player" aria-label="Close player" onclick={() => player.close()}>
        <Icon name="x" />
      </button>
    </div>
  {/if}
</footer>

<style>
  .player {
    position: fixed;
    inset: auto 0 0 0;
    z-index: 20;
    display: grid;
    grid-template-columns: minmax(180px, 1fr) minmax(280px, 2fr) minmax(180px, 1fr);
    align-items: center;
    gap: 24px;
    height: var(--player-h);
    padding: 0 20px;
    border-top: 1px solid var(--border);
    background: rgb(13 13 17 / 0.88);
    backdrop-filter: blur(22px) saturate(160%);
    transform: translateY(105%);
    transition: transform 0.32s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .player.show {
    transform: none;
  }

  .np {
    display: flex;
    align-items: center;
    gap: 14px;
    min-width: 0;
  }
  .np-text {
    min-width: 0;
  }
  .np-title,
  .np-artist {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .np-title {
    font-weight: 600;
  }
  .np-artist {
    color: var(--text-2);
    font-size: 12.5px;
  }

  .center {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .ctrl-play {
    display: grid;
    place-items: center;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    background: #f2f2f5;
    color: #0b0b0e;
    font-size: 16px;
    transition: transform 0.12s;
  }
  .ctrl-play:hover {
    transform: scale(1.07);
  }
  .progress {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    max-width: 620px;
  }
  .time {
    width: 42px;
    color: var(--text-3);
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    text-align: center;
  }

  .right {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
  }

  .range {
    --p: 0%;
    flex: 1;
    min-width: 0;
    height: 4px;
    margin: 0;
    border-radius: 4px;
    appearance: none;
    background: linear-gradient(90deg, var(--text) var(--p), rgb(255 255 255 / 0.15) var(--p));
    cursor: pointer;
  }
  .range:hover {
    background: linear-gradient(90deg, var(--accent) var(--p), rgb(255 255 255 / 0.2) var(--p));
  }
  .range::-webkit-slider-thumb {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    appearance: none;
    background: #fff;
    opacity: 0;
    transition: opacity 0.15s;
  }
  .range::-moz-range-thumb {
    width: 12px;
    height: 12px;
    border: 0;
    border-radius: 50%;
    background: #fff;
    opacity: 0;
  }
  .range:hover::-webkit-slider-thumb,
  .range:focus-visible::-webkit-slider-thumb {
    opacity: 1;
  }
  .range:hover::-moz-range-thumb,
  .range:focus-visible::-moz-range-thumb {
    opacity: 1;
  }
  .vol {
    flex: none;
    width: 96px;
  }

  @media (max-width: 760px) {
    .player {
      grid-template-columns: minmax(0, 1fr) auto auto;
      gap: 8px;
      padding: 0 12px;
    }
    .center {
      position: static;
    }
    .progress {
      position: absolute;
      inset: -2px 0 auto 0;
      max-width: none;
    }
    .time,
    .vol,
    .right .icon-btn:first-child {
      display: none;
    }
    .controls {
      gap: 4px;
    }
  }
</style>
