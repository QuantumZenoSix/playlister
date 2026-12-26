import { SvelteMap } from 'svelte/reactivity';
import { copies } from './copies.svelte.js';

/**
 * Waveforms for the seek bar: how loud each stretch of a track is.
 *
 * For a local file it's the real thing: the browser decodes the file (at a low sample rate, so it
 * stays small) and measures each of POINTS stretches: its loudness and its peaks. Once per track,
 * kept in this browser. Spotify, YouTube, SoundCloud and Bandcamp play in their own players, whose sound the
 * page can't read: their tracks get a stylised wave, the same every time for a track
 * (`real: false`). `shape` turns either into the bars the seek bar draws.
 *
 * Local files are measured when they start playing if reading them is cheap (a copy on this
 * computer, or a music folder that isn't on a network share); otherwise the first time the wave
 * is asked for (`want`): hovering over the seek bar, or opening the full-screen player. A file on a
 * network share that's being copied to this computer isn't read from the share for its wave (a
 * whole read of it there holds up copying, as playing from the share does, whatever source the
 * track is playing from): it's put first in the copying queue instead, and measured from its copy,
 * when it's asked for again.
 */
export const POINTS = 288; // (measured; the seek bar draws as many bars as fit: see shape)
const STORE_KEY = 'playlister:waveforms:2';
const OLD_KEYS = ['playlister:waveforms']; // (an earlier, flatter measure)
const KEEP = 400; // (tracks remembered)
const MAX_BYTES = 120e6; // (bigger files, and very long tracks, aren't measured: decoding them costs too much memory)
const MAX_SECONDS = 25 * 60;

const keyOf = (t) => (t?.local && t.local_status === 'ok' ? `${t.id}|${t.local}` : null);

function readStore() {
  try {
    for (const k of OLD_KEYS) localStorage.removeItem(k);
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}
const encode = (peaks) => btoa(String.fromCharCode(...peaks.map((p) => Math.round(p * 255))));
const decode = (s) => [...atob(s)].map((c) => c.charCodeAt(0) / 255);

class Waves {
  #real = new SvelteMap(); // key → peaks (0–1), measured this visit
  #decoded = new Map(); // key → peaks, read back from this browser's store (not reactive: never changes)
  #failed = new Set();
  #queue = [];
  #busy = false;
  #stored = null;

  /** The wave for `track`: { peaks, real }. */
  of(track) {
    const key = keyOf(track);
    if (key) {
      const known = this.#real.get(key) ?? this.#fromStore(key);
      if (known) return { peaks: known, real: true };
    }
    return { peaks: stylised(track?.id ?? ''), real: false };
  }

  /** Measure `track`'s local file, if it has one (and it hasn't been). */
  want(track) {
    const key = keyOf(track);
    if (!key || this.#real.has(key) || this.#failed.has(key) || this.#fromStore(key)) return;
    if (Number(track.duration) > MAX_SECONDS) return void this.#failed.add(key);
    if ((copies.on || copies.unsure) && !track.local_copy) return void copies.prioritize([track], 3);
    if (!this.#queue.some((q) => q.key === key)) this.#queue.push({ key, id: track.id });
    this.#next();
  }

  #fromStore(key) {
    if (this.#decoded.has(key)) return this.#decoded.get(key);
    this.#stored ??= readStore();
    const s = this.#stored[key];
    const peaks = s ? decode(s.p) : null;
    if (peaks) this.#decoded.set(key, peaks);
    return peaks;
  }

  #remember(key, peaks) {
    this.#stored ??= readStore();
    this.#stored[key] = { p: encode(peaks), at: Date.now() };
    const keys = Object.keys(this.#stored);
    if (keys.length > KEEP) {
      keys.sort((a, b) => this.#stored[a].at - this.#stored[b].at);
      for (const k of keys.slice(0, keys.length - KEEP)) delete this.#stored[k];
    }
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.#stored));
    } catch {}
  }

  async #next() {
    if (this.#busy) return;
    const job = this.#queue.pop(); // (the latest asked for first)
    if (!job) return;
    this.#busy = true;
    try {
      const peaks = await measure(job.id);
      if (peaks) {
        this.#real.set(job.key, peaks);
        this.#remember(job.key, peaks);
      } else this.#failed.add(job.key);
    } catch {
      this.#failed.add(job.key);
    } finally {
      this.#busy = false;
      this.#next();
    }
  }
}

/** Decodes a track’s local file and measures POINTS stretches of it (loudness and peaks, 0–1). → points or null */
async function measure(id) {
  if (typeof OfflineAudioContext === 'undefined') return null;
  const res = await fetch(`/api/local/${encodeURIComponent(id)}`);
  if (!res.ok) return null;
  if (Number(res.headers.get('content-length')) > MAX_BYTES) {
    res.body?.cancel();
    return null;
  }
  const bytes = await res.arrayBuffer();
  // (8 kHz: plenty to see loudness by, and a fifth of the memory of 44.1 kHz.)
  const audio = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(bytes);
  const channels = Array.from({ length: Math.min(2, audio.numberOfChannels) }, (_, c) => audio.getChannelData(c));
  const n = channels[0].length;
  const rms = [];
  const peak = [];
  for (let b = 0; b < POINTS; b++) {
    const from = Math.floor((b * n) / POINTS);
    const to = Math.max(from + 1, Math.floor(((b + 1) * n) / POINTS));
    let sum = 0;
    let count = 0;
    let top = 0;
    for (let i = from; i < to; i += 2) {
      for (const ch of channels) {
        const v = ch[i];
        sum += v * v;
        if (v > top) top = v;
        else if (-v > top) top = -v;
      }
      count += channels.length;
    }
    rms.push(Math.sqrt(sum / Math.max(1, count)));
    peak.push(top);
  }
  // Loudness mostly, with some of each stretch's peaks for its bite: 0–1 (shape draws it).
  const maxRms = Math.max(...rms) || 1;
  const maxPeak = Math.max(...peak) || 1;
  return rms.map((r, i) => Math.min(1, 0.7 * (r / maxRms) + 0.3 * (peak[i] / maxPeak)));
}

/**
 * The bars to draw, `n` of them (as many as fit the bar's width), from a wave's points: each bar
 * the louder half of its stretch; the contrast stretched between the quieter and louder parts of
 * the track (so its peaks and valleys show), the valleys deepened; and tapering away over the
 * first and last tenth. A steady sound stays flat (the stretch is held to at most about double).
 */
export function shape(points, n) {
  const bars = [];
  for (let b = 0; b < n; b++) {
    const from = Math.floor((b * points.length) / n);
    const to = Math.max(from + 1, Math.floor(((b + 1) * points.length) / n));
    let top = 0;
    let sum = 0;
    for (let i = from; i < to; i++) {
      top = Math.max(top, points[i]);
      sum += points[i];
    }
    bars.push(0.55 * top + 0.45 * (sum / (to - from)));
  }
  const sorted = [...bars].sort((a, b) => a - b);
  const hi = sorted[Math.floor((n - 1) * 0.97)] || 1;
  const lo = Math.min(sorted[Math.floor((n - 1) * 0.06)], hi * 0.55);
  return bars.map((v, i) => {
    const y = Math.pow(Math.min(1, Math.max(0, (v - lo) / Math.max(1e-6, hi - lo))), 1.5);
    const edge = Math.min(1, ((i + 0.5) / n) / 0.1, (1 - (i + 0.5) / n) / 0.1);
    const taper = 0.5 - 0.5 * Math.cos(Math.PI * edge);
    return 0.05 + 0.95 * y * (0.12 + 0.88 * taper);
  });
}

/**
 * A stylised wave for a track whose sound the page can't read, built like a song: sections of
 * different loudness (quieter verses, louder choruses, a break), with movement within them; the
 * same every time for a given track.
 */
const styled = new Map();
export function stylised(id) {
  if (styled.has(id)) return styled.get(id);
  let seed = 2166136261;
  for (const ch of String(id)) seed = Math.imul(seed ^ ch.codePointAt(0), 16777619);
  const rand = () => {
    seed = Math.imul(seed ^ (seed >>> 15), 2246822507) ^ Math.imul(seed ^ (seed >>> 13), 3266489909);
    return ((seed ^= seed >>> 16) >>> 0) / 4294967296;
  };
  const SECTIONS = 9 + Math.floor(rand() * 5);
  const levels = Array.from({ length: SECTIONS }, () => 0.25 + 0.75 * rand());
  const raw = Array.from({ length: POINTS }, (_, i) => {
    const at = (i / POINTS) * SECTIONS;
    const k = Math.floor(at);
    const blend = Math.min(1, (at - k) * 4); // (a quick move into each section)
    const level = (levels[k - 1] ?? levels[k]) * (1 - blend) + levels[k] * blend;
    return level * (0.45 + 0.55 * rand());
  });
  const points = raw.map((v, i) => ((raw[i - 1] ?? v) + 2 * v + (raw[i + 1] ?? v)) / 4); // (a little smoother)
  styled.set(id, points);
  return points;
}

export const waves = new Waves();
