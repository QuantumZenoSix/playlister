/**
 * YouTube without an API key:
 * - search: the public results page (its embedded `ytInitialData`), falling back to yt-dlp
 * - details for a link: the public oEmbed endpoint
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { norm } from './spotify.js';
import { inOrder, sameLength, similar } from './match.js';
import { coreTitle } from './files.js';
import { HttpError } from './util.js';
import { limitError, limitLeft, noteLimit, retryAfter, whenReady } from './limits.js';

/** YouTube said "too many requests": everyone waits (a minute unless it says otherwise). */
function tooMany(res) {
  noteLimit('youtube', retryAfter(res, 60_000));
  return limitError('youtube', limitLeft('youtube'));
}

const run = promisify(execFile);
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const HEADERS = { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.8', Cookie: 'SOCS=CAI' };

/** Video id from any common YouTube URL form (or a bare 11-character id). */
export function videoId(value) {
  const v = String(value ?? '').trim();
  if (!v) return null; // (most tracks have none: a thrown URL error each costs, over a whole library)
  if (/^[\w-]{11}$/.test(v)) return v;
  let url;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = url.searchParams.get('v') ?? /^\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(url.pathname)?.[1] ?? null;
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

export const watchUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

const text = (t) => t?.simpleText ?? t?.runs?.map((r) => r.text).join('') ?? '';
const seconds = (s) => (s ? String(s).split(':').reduce((acc, n) => acc * 60 + Number(n), 0) : 0);

/** Videos (at most 15) in YouTube's search data, in order. */
function videosIn(data) {
  const found = [];
  (function walk(o) {
    if (!o || typeof o !== 'object' || found.length >= 15) return;
    if (o.videoRenderer?.videoId) {
      found.push(o.videoRenderer);
      return;
    }
    for (const k in o) walk(o[k]);
  })(data);
  return found.map((v) => ({
    id: v.videoId,
    title: text(v.title),
    channel: text(v.ownerText),
    seconds: seconds(v.lengthText?.simpleText),
  }));
}

/**
 * The JSON endpoint YouTube's own page uses for search: the same results as the results page in
 * about a quarter of the download (~350 KB instead of ~1.2 MB).
 */
async function searchApi(query) {
  const res = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST',
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'en', gl: 'US' } },
      query,
      params: 'EgIQAQ%3D%3D', // videos only
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (res.status === 429) throw tooMany(res);
  if (!res.ok) throw new Error(`YouTube returned ${res.status}`);
  return videosIn((await res.json())?.contents);
}

/** A video's length in seconds (0 if YouTube doesn't say), from the small player-data endpoint. */
export async function youtubeLength(id) {
  await whenReady('youtube'); // (YouTube asked to wait: not asked again meanwhile)
  const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
    method: 'POST',
    headers: { ...HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00', hl: 'en' } }, videoId: id }),
    signal: AbortSignal.timeout(12_000),
  });
  if (res.status === 429) throw tooMany(res);
  if (!res.ok) throw Object.assign(new Error(`YouTube returned ${res.status}`), { status: res.status });
  return Number((await res.json())?.videoDetails?.lengthSeconds) || 0;
}

/**
 * Whether a video plays outside YouTube (in the page): 'ok', 'NOT_EMBEDDABLE' (its owner turned
 * that off, or it's private) or 'NOT_FOUND' (removed). From YouTube's oEmbed endpoint, which answers
 * "401 Unauthorized" for videos that can't be embedded; a tiny request. null when it can't tell.
 */
export async function youtubeEmbeddable(id) {
  if (!id) return null;
  await whenReady('youtube');
  let res;
  try {
    res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl(id))}`, {
      headers: HEADERS,
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return null;
  }
  if (res.status === 429) throw tooMany(res);
  if (res.ok) return 'ok';
  if (res.status === 401 || res.status === 403) return 'NOT_EMBEDDABLE';
  if (res.status === 404 || res.status === 400) return 'NOT_FOUND';
  return null;
}

/** The results page (the fallback): its data sits in a script tag. */
async function scrape(query) {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&sp=EgIQAQ%253D%253D`;
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(12_000) });
  if (res.status === 429) throw tooMany(res);
  if (!res.ok) throw new Error(`YouTube returned ${res.status}`);
  const m = /var ytInitialData\s*=\s*(\{.+?\});\s*<\/script>/s.exec(await res.text());
  if (!m) throw new Error('Unexpected response from YouTube');
  return videosIn(JSON.parse(m[1]));
}

let ytDlp; // undefined = unknown, then true/false
async function viaYtDlp(query) {
  if (ytDlp === false) return null;
  try {
    const { stdout } = await run(
      'yt-dlp',
      ['--flat-playlist', '--no-warnings', '--print', '%(id)s\t%(title)s\t%(channel)s\t%(duration)s', `ytsearch10:${query}`],
      { timeout: 45_000 },
    );
    ytDlp = true;
    return stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [id, title, channel, dur] = line.split('\t');
        return { id, title, channel: channel === 'NA' ? '' : channel, seconds: Number(dur) || 0 };
      });
  } catch (err) {
    if (err.code === 'ENOENT') ytDlp = false;
    return null;
  }
}

export async function searchYouTube(query, { maxWait = 0 } = {}) {
  // Told to slow down: wait and try again (a search you're waiting on waits up to `maxWait`;
  // background work gets the 429 at once and pauses on its own).
  for (let attempt = 0; ; attempt++) {
    await whenReady('youtube', maxWait);
    try {
      return await searchOnce(query);
    } catch (err) {
      if (err.status !== 429 || attempt >= 2) throw err;
    }
  }
}

async function searchOnce(query) {
  let error;
  for (const attempt of [searchApi, scrape]) {
    try {
      const results = await attempt(query);
      if (results.length) return results;
    } catch (err) {
      if (err.status === 429) throw err; // the fallbacks ask YouTube too: wait instead
      error = err;
    }
  }
  const fallback = await viaYtDlp(query);
  if (fallback) return fallback;
  if (error) throw error;
  return [];
}

const SKIP = /\b(live|cover|karaoke|reaction|remix|instrumental|sped up|slowed|nightcore|8d|tutorial|lesson|acoustic|demo|unplugged|extended)\b/g;
/** The version words in a (normalized) title, as whole words: "Alive" has none, "Alive (Live)" has "live". */
const versionWords = (s) => new Set([...s.matchAll(SKIP)].map((m) => m[1]));
const NOISE = new Set(['official', 'video', 'audio', 'music', 'mv', 'hd', 'hq', 'lyrics', 'lyric', '4k', 'remastered', 'remaster', 'feat', 'ft']);

/**
 * Scores search results against a track; results whose title lacks the track's title words are
 * dropped. Best first. Each entry: { r, score, credited, official, variant }.
 */
export function rankVideos(results, track) {
  const want = norm(coreTitle(track.title)).split(' ').filter(Boolean);
  const artist = norm(track.artist).split(' ').filter(Boolean);
  const wantSet = new Set(norm(track.title).split(' '));
  const artistSet = new Set(artist);
  const own = norm(track.title);
  const out = [];
  results.slice(0, 10).forEach((r, i) => {
    const title = norm(r.title);
    const titleWords = new Set(title.split(' '));
    if (!want.length || !want.every((w) => titleWords.has(w))) return;
    const channel = norm(r.channel);
    const channelWords = new Set(channel.split(' '));
    let s = -0.4 * i;
    // Any word order: YouTube often has "Utada Hikaru" where Spotify says "Hikaru Utada".
    const credited = artist.length > 0 && artist.every((w) => titleWords.has(w) || channelWords.has(w));
    if (artist.length) s += credited ? 3 : -2;
    const topic = channel.endsWith(' topic'); // "Artist - Topic" = the album version
    // The artist's own channel ("Artist", "ArtistVEVO", "Artist Official") counts like a Topic one.
    const ownChannel = artist.length > 0 && channel.replace(/ (vevo|official|music|topic)$/, '') === artist.join(' ');
    if (topic || ownChannel) s += 1;
    // "Artist - Title …" is how proper uploads are named; fan uploads pile on extra words.
    const words = title.split(' ');
    const lead =
      artist.length > 0 && words.slice(0, artist.length).every((w) => artistSet.has(w)) && want.every((w, k) => words[artist.length + k] === w);
    if (lead) s += 1.5;
    let extra = 0;
    for (const w of titleWords) if (!wantSet.has(w) && !artistSet.has(w) && !NOISE.has(w) && !/^\d+$/.test(w)) extra++;
    s -= 0.15 * Math.min(extra, 10);
    // A live/remix/cover video for a studio track, or a studio video for a live/remix track.
    const theirs = versionWords(title);
    const mine = versionWords(own);
    const variant = [...theirs].some((w) => !mine.has(w)) || [...mine].some((w) => !theirs.has(w));
    if (variant) s -= 2.5; // outweighs "Artist - Title" naming: the right version comes first
    // The length is a strong hint when we know it (a different length is usually a different version).
    const len = Number(track.duration) || 0;
    const sameLen = sameLength(len, r.seconds);
    if (len && r.seconds) {
      const d = Math.abs(r.seconds - len);
      s += sameLen ? 1.5 : d <= 20 ? 0.5 : d > 90 ? -1 : 0;
    }
    // "Very close": the title's words in order, the artist (nearly) right, and the same length.
    const titleOrder = inOrder(want, title.split(' '));
    const lead2 = String(r.title).split(/\s[-–—]\s/)[0];
    const artistName = artist.join(' ');
    const artistClose =
      credited ||
      (artistName.length > 0 &&
        (similar(channel.replace(/ (vevo|official|music|topic)$/, ''), artistName) >= 0.85 || similar(lead2, artistName) >= 0.85));
    out.push({ r, score: s, credited, official: topic || lead || ownChannel, variant, sameLen, titleOrder, artistClose });
  });
  return out.sort((a, b) => b.score - a.score);
}

/** The result that's most likely the track itself, or null if none of them really fits. */
export function pickVideo(results, track) {
  const [best] = rankVideos(results, track);
  return best && best.score > -1 ? best.r : null;
}

/**
 * For YouTube auto-link: "clear" = credited to the artist, an official-looking upload (Topic
 * channel, "Artist - Title", or the artist's own channel), not a live/cover/remix, and about the
 * right length when the length is known. "close" = credited but not clearly official; "weak" =
 * only the title matches.
 */
export function judgeVideos(results, track) {
  const ranked = rankVideos(results, track).filter((x) => x.score > -3);
  if (!ranked.length) return { kind: 'none', candidates: [] };
  const [best] = ranked;
  const len = Number(track.duration) || 0;
  const lengthOk = !len || !best.r.seconds || Math.abs(best.r.seconds - len) <= Math.max(15, len * 0.1);
  let kind;
  let list = ranked;
  if (best.credited && best.official && !best.variant && lengthOk) kind = 'clear';
  else {
    const veryClose = ranked.find((x) => !x.variant && x.sameLen && x.titleOrder >= 0.75 && x.artistClose);
    if (veryClose) {
      kind = 'veryclose';
      list = [veryClose, ...ranked.filter((x) => x !== veryClose)];
    } else kind = best.credited ? 'close' : 'weak';
  }
  const why = (x) =>
    [
      x.credited ? 'artist' : x.artistClose ? 'artist (nearly)' : 'title only',
      x.official && 'official',
      x.sameLen && 'same length',
      x.variant && 'different version',
    ].filter(Boolean);
  return {
    kind,
    candidates: list.slice(0, 4).map((x) => ({ id: x.r.id, title: x.r.title, channel: x.r.channel, seconds: x.r.seconds, by: why(x) })),
  };
}

const JUNK =
  /\s*[([](?:official(?:\s+(?:music|lyrics?|hd|4k))?\s+(?:video|audio|visuali[sz]er)|(?:music|lyrics?)\s+video|lyrics?|audio|hd|hq|4k|visuali[sz]er|explicit|official|remaster(?:ed)?(?:\s+\d{4})?)[)\]]/gi;

/** "Daft Punk - Digital Love (Official Video)" by "Daft Punk" → { artist, title } */
export function splitVideoTitle(title, channel) {
  let t = String(title ?? '').replace(JUNK, '').replace(/\s+/g, ' ').trim();
  const ch = String(channel ?? '').trim();
  let artist = '';
  if (/ - Topic$/i.test(ch)) artist = ch.replace(/ - Topic$/i, '');
  else {
    const m = /^(.+?)\s+[-–—|]\s+(.+)$/.exec(t);
    if (m) [artist, t] = [m[1], m[2]];
    else artist = ch.replace(/\s*(?:VEVO|Official|Music)$/i, '') || ch;
  }
  return { title: t.replace(/^["“]|["”]$/g, '').trim(), artist: artist.trim() };
}

/** Suggested details for a YouTube link (via oEmbed — no key needed). */
export async function youtubeDetails(value) {
  const id = videoId(value);
  if (!id) throw new HttpError(400, 'That doesn’t look like a YouTube link');
  const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl(id))}`;
  let res;
  try {
    res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new HttpError(502, 'Couldn’t reach YouTube');
  }
  if ([400, 401, 403, 404].includes(res.status)) throw new HttpError(404, 'Couldn’t find that video. It may be private or removed.');
  if (!res.ok) throw new HttpError(502, `YouTube returned ${res.status}`);
  const data = await res.json();
  return { id, youtube: watchUrl(id), album: '', duration: '', ...splitVideoTitle(data.title, data.author_name) };
}
