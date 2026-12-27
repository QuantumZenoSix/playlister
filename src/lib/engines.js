/**
 * Playback engines behind the player. Each one has:
 *   load(target, { at }) → Promise   start playing `target`, `at` seconds in (resolves once it's loading/playing)
 *   play(), pause(), seek(seconds), setVolume(0–1), setMuted(bool), stop(),
 *   loaded() → how far in it has loaded (seconds; 0: can't tell)
 * and reports through the `on` callbacks it's given:
 *   on.state(paused), on.time(seconds, duration), on.ended(), on.error(message)
 *
 * - AudioEngine: an <audio> element (local files, Bandcamp streams)
 * - YouTubeEngine: the YouTube IFrame Player API (needs a visible host element)
 * - SoundCloudEngine: SoundCloud's embedded player (its Widget API)
 * - SpotifyEngine: Spotify's iFrame (embed) API. Full tracks when you're logged in to Spotify in
 *   this browser, 30-second previews otherwise. It has no volume control.
 */

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Couldn’t load ${new URL(src).hostname}`));
    document.head.append(s);
  });
}

export class AudioEngine {
  constructor(on) {
    this.on = on;
    const a = (this.a = new Audio());
    a.preload = 'auto';
    a.addEventListener('play', () => on.state(false));
    a.addEventListener('pause', () => on.state(true));
    a.addEventListener('timeupdate', () => on.time(a.currentTime, Number.isFinite(a.duration) ? a.duration : 0));
    a.addEventListener('durationchange', () => on.time(a.currentTime, Number.isFinite(a.duration) ? a.duration : 0));
    a.addEventListener('ended', () => on.ended());
    a.addEventListener('error', () => {
      if (a.getAttribute('src')) on.error('the browser couldn’t play it (unsupported format or unreachable)');
    });
  }
  async load(url, { at = 0 } = {}) {
    const a = this.a;
    const n = (this.loads = (this.loads ?? 0) + 1);
    a.src = url;
    if (at > 0) {
      // (Once the browser knows the file's length; skipped if another one was loaded since.)
      const go = () => n === this.loads && (a.currentTime = at);
      if (a.readyState >= 1) go();
      else a.addEventListener('loadedmetadata', go, { once: true });
    }
    // (A real failure arrives as an 'error' event. One the browser won't allow without a tap: paused,
    // so ▶ shows and plays it.)
    await a.play().catch((err) => err?.name === 'NotAllowedError' && n === this.loads && this.on.state(true));
  }
  play() {
    this.a.play().catch((err) => err?.name === 'NotAllowedError' && this.on.state(true));
  }
  pause() {
    this.a.pause();
  }
  seek(s) {
    this.a.currentTime = s;
  }
  loaded() {
    const { buffered: b, currentTime: t } = this.a;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.5 && t <= b.end(i)) return b.end(i);
    return 0;
  }
  setVolume(v) {
    this.a.volume = v;
  }
  setMuted(m) {
    this.a.muted = m;
  }
  stop() {
    this.a.pause();
    this.a.removeAttribute('src');
    this.a.load();
  }
}

let youTubeApi = null;
function loadYouTubeApi() {
  youTubeApi ??= new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve(window.YT);
    };
    loadScript('https://www.youtube.com/iframe_api').catch((err) => {
      youTubeApi = null;
      reject(err);
    });
  });
  return youTubeApi;
}

const YT_ERRORS = {
  2: 'that video id isn’t valid',
  5: 'the video player hit an error',
  100: 'the video was removed or is private',
  101: 'the owner doesn’t allow it to be played on other sites',
  150: 'the owner doesn’t allow it to be played on other sites',
};

/**
 * A video YouTube's player won't start: its "Sign in to confirm you're not a bot" screen (common on
 * a VPN) doesn't report an error, the video just never plays. So a video that hasn't started after
 * this long (counting only while the page is visible, and not once you've paused it) counts as
 * failed, and the player moves on to the track's next source.
 */
const YT_START_WITHIN = 10_000;

export class YouTubeEngine {
  constructor(on, host) {
    this.on = on;
    this.host = host;
    this.p = null;
    this.timer = 0;
    this.started = false; // the current video has played
    this.startAt = 0; // where it was asked to start (seconds)
    this.waited = 0; // ms it has been waiting to start (while the page is visible)
    this.held = false; // you paused it before it started: don't count that as failing
  }
  async load(id, { at = 0 } = {}) {
    const YT = await loadYouTubeApi();
    this.started = false;
    this.startAt = at;
    this.waited = 0;
    this.held = false;
    this.want = id; // (the video asked for last: an earlier load that's still waiting gives way)
    this.stopped = false;
    if (this.creating) {
      // (Its player is still being made: its methods only exist once it's ready.)
      await this.creating;
      if (this.want !== id || this.stopped) return;
      this.p.loadVideoById({ videoId: id, startSeconds: at });
    } else if (!this.p) {
      const el = document.createElement('div');
      this.host.replaceChildren(el);
      this.creating = new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('the YouTube player didn’t load')), 20_000);
        this.p = new YT.Player(el, {
          videoId: id,
          host: 'https://www.youtube-nocookie.com',
          width: '100%',
          height: '100%',
          playerVars: { autoplay: 1, rel: 0, playsinline: 1, ...(at > 0 ? { start: Math.floor(at) } : {}) },
          events: {
            onReady: () => {
              clearTimeout(t);
              if (this.want === id && !this.stopped) this.p.playVideo();
              resolve();
            },
            onStateChange: (e) => {
              if (e.data === YT.PlayerState.PLAYING) {
                this.started = true;
                this.on.state(false);
                this.#watch();
              } else if (e.data === YT.PlayerState.PAUSED) {
                this.on.state(true);
                this.#rest();
              } else if (e.data === YT.PlayerState.ENDED) {
                this.on.state(true);
                this.#rest();
                this.on.ended();
              }
            },
            onError: (e) => this.on.error(YT_ERRORS[e.data] ?? 'YouTube couldn’t play it', { youtube: e.data }),
          },
        });
      });
      try {
        await this.creating;
      } catch (err) {
        // (Never ready: made again next time, rather than every later video failing on it.)
        try {
          this.p?.destroy?.();
        } catch {}
        this.p = null;
        throw err;
      } finally {
        this.creating = null;
      }
    } else {
      this.p.loadVideoById({ videoId: id, startSeconds: at });
    }
    this.#watch();
  }
  /**
   * Follows the video: where it is (YouTube's player doesn't report it by itself), and whether it
   * has started. While it's paused or has ended there's nothing to follow (#rest), so no timer
   * runs then.
   */
  #watch() {
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      const t = this.p?.getCurrentTime?.() || 0;
      if (this.p?.getCurrentTime) this.on.time(t, this.p.getDuration() || 0);
      if (t > this.startAt + 0.5) this.started = true;
      // Not started yet: give it a while, then call it failed (see YT_START_WITHIN).
      if (!this.started && !this.held && !document.hidden) {
        this.waited += 400;
        if (this.waited >= YT_START_WITHIN) {
          this.held = true; // (once)
          this.on.error('it didn’t start (YouTube may be asking to confirm you’re not a bot, which happens on a VPN)', { youtube: 'stalled' });
        }
      }
    }, 400);
  }
  #rest() {
    clearInterval(this.timer);
    this.timer = 0;
    // (Where it stopped, once.)
    if (this.p?.getCurrentTime) this.on.time(this.p.getCurrentTime() || 0, this.p.getDuration() || 0);
  }
  play() {
    this.held = false;
    this.p?.playVideo?.();
  }
  pause() {
    this.held = true;
    this.p?.pauseVideo?.();
  }
  seek(s) {
    this.p?.seekTo?.(s, true);
  }
  loaded() {
    const f = this.p?.getVideoLoadedFraction?.() ?? 0;
    return f * (this.p?.getDuration?.() || 0);
  }
  setVolume(v) {
    this.p?.setVolume?.(Math.round(v * 100));
  }
  setMuted(m) {
    if (m) this.p?.mute?.();
    else this.p?.unMute?.();
  }
  stop() {
    clearInterval(this.timer);
    this.stopped = true; // (and if it's still being made, it doesn't start once it's ready)
    this.p?.stopVideo?.();
  }
}

// ── SoundCloud ───────────────────────────────────────────────────────────

let soundCloudApi = null;
/** SoundCloud's Widget API (its embedded player, driven from the page). */
export function loadSoundCloudApi() {
  soundCloudApi ??= (window.SC?.Widget ? Promise.resolve() : loadScript('https://w.soundcloud.com/player/api.js')).then(
    () => window.SC,
    (err) => {
      soundCloudApi = null;
      throw err;
    },
  );
  return soundCloudApi;
}

/** The embedded player: the compact one (title and waveform: the page shows the artwork), without what doesn't belong here. */
const SC_OPTIONS = {
  auto_play: true,
  visual: false,
  show_artwork: false,
  show_user: true,
  show_comments: false,
  show_reposts: false,
  show_teaser: false,
  hide_related: true,
  sharing: false,
  buying: false,
  download: false,
  single_active: false,
};
export const soundCloudPlayerUrl = (url, options = SC_OPTIONS) => `https://w.soundcloud.com/player/?${new URLSearchParams({ url, ...options })}`;

/** Like YouTube's (YT_START_WITHIN): a track that hasn't started after this long counts as failed. */
const SC_START_WITHIN = 15_000;

/**
 * SoundCloud's embedded player (its Widget API). Besides what every engine reports, it tells
 * `on.sound({ seconds, preview })` what it loaded: the track's full length, and whether it only
 * plays a preview here (tracks for SoundCloud Go+ listeners play 30 seconds outside it).
 */
export class SoundCloudEngine {
  constructor(on, host) {
    this.on = on;
    this.host = host;
    this.w = null;
    this.loads = 0;
    this.timer = 0;
    this.duration = 0; // ms, what the player plays (a preview's 30 s)
    this.position = 0;
    this.loadedPart = 0;
    this.volume = 80;
    this.muted = false;
    this.started = false;
    this.held = false;
    this.waited = 0;
    this.startAt = 0;
    this.endedFor = 0;
  }
  async load(url, { at = 0 } = {}) {
    const SC = await loadSoundCloudApi();
    const n = ++this.loads;
    Object.assign(this, { duration: 0, position: 0, loadedPart: 0, started: false, held: false, waited: 0, startAt: at > 0 ? at : 0 });
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('the SoundCloud player didn’t load')), 20_000);
      const ready = () => {
        clearTimeout(t);
        resolve();
      };
      if (!this.w) {
        const iframe = document.createElement('iframe');
        iframe.allow = 'autoplay; encrypted-media';
        iframe.title = 'SoundCloud player';
        iframe.src = soundCloudPlayerUrl(url);
        this.host.replaceChildren(iframe);
        this.w = SC.Widget(iframe);
        this.#listen(SC.Widget.Events);
        this.w.bind(SC.Widget.Events.READY, () => {
          this.w.unbind(SC.Widget.Events.READY);
          ready();
        });
      } else {
        this.w.load(url, { ...SC_OPTIONS, callback: ready });
      }
    });
    if (n !== this.loads) return;
    this.#apply();
    this.w.play();
    this.w.getCurrentSound((s) => n === this.loads && this.#sound(s));
    this.w.getDuration((ms) => n === this.loads && ms > 0 && (this.duration = ms));
    clearInterval(this.timer);
    const timer = (this.timer = setInterval(() => {
      // Not started yet: give it a while, then call it failed (see SC_START_WITHIN). Started (or
      // another track loaded): this check is done.
      if (n !== this.loads || this.started) return void clearInterval(timer);
      if (this.held || document.hidden) return;
      this.waited += 500;
      if (this.waited >= SC_START_WITHIN) {
        this.held = true; // (once)
        this.on.error('it didn’t start', { soundcloud: 'stalled' });
      }
    }, 500));
  }
  #listen(E) {
    const w = this.w;
    w.bind(E.PLAY, () => {
      this.on.state(false);
      // Starting partway in: once it plays (a seek before that doesn't take).
      if (this.startAt) {
        w.seekTo(Math.round(this.startAt * 1000));
        this.startAt = 0;
      }
      if (!this.duration) w.getDuration((ms) => ms > 0 && (this.duration = ms));
    });
    w.bind(E.PAUSE, () => this.on.state(true));
    w.bind(E.FINISH, () => {
      this.on.state(true);
      if (this.endedFor === this.loads) return;
      this.endedFor = this.loads;
      this.on.ended();
    });
    w.bind(E.PLAY_PROGRESS, (e) => {
      this.position = Number(e?.currentPosition) || 0;
      if (this.position > 300 && !this.startAt) this.started = true;
      this.on.time(this.position / 1000, this.duration / 1000);
    });
    w.bind(E.LOAD_PROGRESS, (e) => {
      this.loadedPart = Number(e?.loadProgress) || 0;
    });
    // (Shown on the player: the track can't be played, isn't there any more, …)
    w.bind(E.ERROR, () => this.on.error('SoundCloud’s player couldn’t play it', { soundcloud: 'error' }));
  }
  /** What SoundCloud's player loaded: its full length, and whether it's only a preview (or blocked) here. */
  #sound(s) {
    if (!s) return;
    const full = Number(s.full_duration) || Number(s.duration) || 0;
    const plays = Number(s.duration) || 0;
    if (s.policy === 'BLOCK') return this.on.error('SoundCloud doesn’t play it in your country', { soundcloud: 'blocked' });
    const preview = s.policy === 'SNIP' || (plays > 0 && plays <= 31_000 && full - plays > 10_000);
    this.on.sound?.({ seconds: Math.round(full / 1000), preview });
  }
  #apply() {
    this.w?.setVolume(this.muted ? 0 : this.volume);
  }
  play() {
    this.held = false;
    this.w?.play();
  }
  pause() {
    this.held = true;
    this.w?.pause();
  }
  seek(s) {
    this.w?.seekTo(Math.round(s * 1000));
  }
  loaded() {
    return (this.loadedPart * this.duration) / 1000;
  }
  setVolume(v) {
    this.volume = Math.round(v * 100);
    this.#apply();
  }
  setMuted(m) {
    this.muted = m;
    this.#apply();
  }
  stop() {
    clearInterval(this.timer);
    this.loads++; // (whatever it was doing for the last track no longer counts)
    this.w?.pause();
  }
}

/**
 * The tracks of a SoundCloud set (a playlist or album), read from SoundCloud's player, in a hidden
 * window of its own: oEmbed doesn't list them. → { tracks: [{ title, artist, album, duration,
 * soundcloud, art }], total: how many the set has (some may never get their details) }
 */
export async function soundCloudSetTracks(url, { name = '' } = {}) {
  const SC = await loadSoundCloudApi();
  const iframe = document.createElement('iframe');
  iframe.title = 'SoundCloud set';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  Object.assign(iframe.style, { position: 'fixed', left: '-10000px', top: '0', width: '300px', height: '300px', border: '0', opacity: '0' });
  iframe.src = soundCloudPlayerUrl(url, { ...SC_OPTIONS, auto_play: false });
  document.body.append(iframe);
  try {
    const w = SC.Widget(iframe);
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('SoundCloud’s player didn’t load the set')), 20_000);
      w.bind(SC.Widget.Events.READY, () => {
        clearTimeout(t);
        resolve();
      });
    });
    // The player fills in a long set's tracks a few at a time: ask until they're all there (or ~20 s).
    const getSounds = () => new Promise((resolve) => w.getSounds((s) => resolve(Array.isArray(s) ? s : [])));
    let sounds = await getSounds();
    for (let i = 0; i < 40 && sounds.some((s) => !s?.title); i++) {
      await new Promise((r) => setTimeout(r, 500));
      sounds = await getSounds();
    }
    return { tracks: sounds.filter((s) => s?.title && s.permalink_url).map((s) => soundTrack(s, name)), total: sounds.length };
  } finally {
    iframe.remove();
  }
}

/** A sound from SoundCloud's player as a track: "Artist - Title" uploads split, else the uploader's the artist. */
function soundTrack(s, album) {
  const tidy = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
  let title = tidy(s.title);
  let artist = tidy(s.publisher_metadata?.artist);
  if (!artist) {
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(title);
    if (m) [artist, title] = [m[1].trim(), m[2].trim()];
    else artist = tidy(s.user?.username);
  }
  const ms = Number(s.full_duration) || Number(s.duration) || 0;
  return {
    title,
    artist,
    album: tidy(s.publisher_metadata?.album_title) || album,
    duration: ms > 0 ? String(Math.round(ms / 1000)) : '',
    soundcloud: s.permalink_url,
    art: /^https:\/\/[^/]+\.sndcdn\.com\/artworks-/.test(s.artwork_url ?? '') ? s.artwork_url.replace(/-large\./, '-t500x500.') : '',
  };
}

// ── Spotify ──────────────────────────────────────────────────────────────

let spotifyApi = null;
function loadSpotifyApi() {
  spotifyApi ??= new Promise((resolve, reject) => {
    window.onSpotifyIframeApiReady = (api) => resolve(api);
    loadScript('https://open.spotify.com/embed/iframe-api/v1').catch((err) => {
      spotifyApi = null;
      reject(err);
    });
  });
  return spotifyApi;
}

export class SpotifyEngine {
  constructor(on, host) {
    this.on = on;
    this.host = host;
    this.c = null;
    this.last = 0;
    this.endedFor = null;
    this.uri = null;
    this.endTimer = 0;
    this.startAt = 0;
    this.startChecked = true;
  }
  /**
   * Starting partway in (`at`): the embed's own way, loadUri's startAt (whole seconds), which it
   * applies when play() is called. A seek right after play() doesn't do: the embed says it's
   * playing before the track has loaded, and with full tracks the track then starts from 0:00
   * anyway. In case startAt doesn't take either, #update checks once it really plays.
   */
  async load(uri, { at = 0 } = {}) {
    const api = await loadSpotifyApi();
    clearTimeout(this.endTimer);
    this.uri = uri;
    this.endedFor = null;
    this.last = 0; // (the last track's position at its end isn't this one's: it would end at once)
    this.startAt = at >= 1 ? Math.floor(at) : 0;
    this.startChecked = !this.startAt;
    if (!this.c) {
      const el = document.createElement('div');
      this.host.replaceChildren(el);
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('the Spotify player didn’t load')), 20_000);
        api.createController(el, { uri, width: '100%', height: 80 }, (c) => {
          this.c = c;
          c.addListener('ready', () => {
            clearTimeout(t);
            resolve();
          });
          c.addListener('playback_update', (e) => this.#update(e.data ?? {}));
        });
      });
      // (Made with the track loaded at its start: loaded again, from `at`.)
      if (this.startAt) this.c.loadUri(uri, false, this.startAt);
    } else if (this.startAt) {
      this.c.loadUri(uri, false, this.startAt);
    } else {
      this.c.loadUri(uri);
    }
    this.c.play();
  }
  #update({ isPaused, isBuffering, position = 0, duration = 0 }) {
    // Started partway in: once it really plays (its position moving), if it began well before
    // that point anyway, one seek there (unless that's past the end: a preview is shorter).
    if (!this.startChecked && !isPaused && !isBuffering && position > 0 && duration > 0) {
      this.startChecked = true;
      if (position < (this.startAt - 3) * 1000 && this.startAt < duration / 1000 - 3) this.c.seek(this.startAt);
    }
    this.on.time(position / 1000, duration / 1000);
    this.on.state(Boolean(isPaused));
    // The embed doesn't announce the end: a stop at (or a jump back to 0 from) the end counts, and
    // so does sitting at the end with no more updates (how a preview ends: still "playing").
    const atEnd = duration > 0 && (position >= duration - 800 || (position === 0 && this.last >= duration - 1500));
    clearTimeout(this.endTimer);
    if (atEnd && isPaused) this.#end();
    else if (duration > 0 && position >= duration - 800) this.endTimer = setTimeout(() => this.#end(), 2000);
    this.last = position;
  }
  #end() {
    if (this.endedFor === this.uri) return;
    this.endedFor = this.uri;
    this.on.ended();
  }
  play() {
    this.c?.resume();
  }
  pause() {
    this.c?.pause();
  }
  seek(s) {
    this.c?.seek(s);
  }
  setVolume() {}
  setMuted() {}
  loaded() {
    return 0; // (Spotify's player doesn't say)
  }
  stop() {
    clearTimeout(this.endTimer);
    this.c?.pause();
  }
}
