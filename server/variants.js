/**
 * Other versions of a song: live performances, acoustic versions, demos, alternate takes, remixes
 * and remasters (and the original, for a track that's itself one of those). Search results from any
 * source are kept when they're the same song (the same title once the words that mark a version
 * are set aside, by the same artist) and a different version from the track's own, and sorted
 * into kinds by those words (in the title, or else the album's: "Live at Leeds", "Demos").
 *
 * Pure functions: library.js does the searching.
 */
import { norm } from './spotify.js';
import { coreTitle } from './files.js';

/** The kinds, in the order the window shows them. */
export const KINDS = ['original', 'live', 'acoustic', 'demo', 'alternate', 'remix', 'remaster', 'edit', 'other'];

/** Words that make a version, by kind (first match wins), tried on the normalized words after the title. */
const RULES = [
  ['acoustic', /\b(acoustic|unplugged|stripped|piano version|orchestral|symphonic|string version)\b/],
  ['live', /\b(live|concert|in session|sessions?|tiny desk|kexp|bbc|audiotree|from the basement|mtv|rehearsal|bootleg|soundcheck)\b/],
  ['demo', /\b(demos?|rough mix|work tape|home recording|4 track|four track|early version|sketch|work in progress)\b/],
  ['alternate', /\b(alternate|alternative|alt|outtake|take \d+|first take|early take|version \d+|session take|unreleased)\b/],
  ['remaster', /\b(remaster|remastered|anniversary|deluxe|mono|stereo|\d{4} mix|expanded)\b/],
  ['remix', /\b(remix|remixes|rmx|rework|re edit|reedit|club mix|dub|vip|flip|remixed|mix)\b/],
  ['edit', /\b(radio edit|single version|single edit|extended|edit|short version|long version)\b/],
  ['other', /\b(instrumental|a cappella|acapella|version)\b/],
];
/** Words that don't make a version ("Official Audio", "Album Version", a year…), left out of the descriptor. */
const NOISE = new Set(
  'official video audio music lyric lyrics visualiser visualizer hd hq 4k mv explicit clean album original version from the soundtrack ost full song'
    .split(' '),
);
/** Not a version of the song: covers, lessons, fan edits, loops. */
const SKIP = /\b(karaoke|cover|covered|tribute|reaction|reacts|tutorial|lesson|how to play|tabs|nightcore|sped up|slowed|reverb|8d|bass boosted|hour|hours|loop|mashup|ringtone|backing track|parody)\b/;
/** "(feat. X)" / "feat. X": who's featured isn't a version. */
const FEAT = /\s*[([]?\b(?:feat|ft|featuring|with)\.?\s[^)\]]*[)\]]?/gi;

const words = (s) => norm(s).split(' ').filter(Boolean);
const startsWith = (a, b) => b.length > 0 && b.length <= a.length && b.every((w, i) => a[i] === w);
/** "Fleetwood Mac, Lindsey Buckingham" / "A feat. B" → "fleetwood mac" */
export const mainArtist = (a) => norm(String(a ?? '').split(/,|;|&|\s(?:feat|ft|featuring|with|x)\.?\s/i)[0]);

/**
 * A title (and album) as a version: { core: the song's words, descriptor: what marks the version
 * ("live at wembley 1986"), kind }. The album says it when the title doesn't (a live album's tracks).
 * `song`: the song's words when known ("Dreams Live" is "Dreams", live, next to "Dreams").
 */
export function versionOf(title, album = '', song = null) {
  const clean = String(title ?? '').replace(FEAT, ' ').replace(/\s+/g, ' ').trim();
  const all = words(clean);
  const core = song && startsWith(all, song) ? song : words(coreTitle(clean));
  // What's beyond the song's words: "Song - Live at X" / "Song (Acoustic)" / "Song Live".
  const rest = startsWith(all, core) ? all.slice(core.length) : all.filter((w) => !core.includes(w));
  const descriptor = rest
    .join(' ')
    .replace(/\boriginal mix\b/g, '') // (electronic music's name for the original)
    .split(' ')
    .filter((w) => w && (!NOISE.has(w) || w === 'version'))
    .join(' ')
    .replace(/^version$/, '');
  let kind = 'original';
  for (const [k, re] of RULES) {
    if (re.test(descriptor)) {
      kind = k;
      break;
    }
  }
  if (descriptor && kind === 'original') kind = /^\d{4}$/.test(descriptor) ? 'remaster' : 'other';
  if (kind === 'original') {
    // A live (or demo, acoustic) album's tracks are titled plainly.
    const a = norm(album);
    for (const k of ['live', 'acoustic', 'demo']) {
      if (RULES.find(([x]) => x === k)[1].test(a)) return { core, descriptor: a, kind: k };
    }
  }
  return { core, descriptor, kind };
}

/** Whether `title` is the song `core` (its words first, then only words that mark a version). */
export function sameSong(core, title) {
  const v = versionOf(title);
  if (v.core.join(' ') === core.join(' ')) return true;
  const all = words(String(title ?? '').replace(FEAT, ' '));
  if (!startsWith(all, core)) return false;
  // (Straight after the song's words: "One Live" is One live, "One Tree Hill - Live" another song.)
  const extra = all.slice(core.length).join(' ').replace(/^(?:\d+\s+)+/, '');
  return RULES.some(([, re]) => extra.search(re) === 0);
}

/** Whether a result's artists are the track's (the main one, either way round: "Fleetwood Mac" in "Fleetwood Mac - Topic"). */
export function sameArtist(want, ...names) {
  if (!want) return false;
  return names.some((n) => {
    const a = norm(n);
    if (!a) return false;
    if (a === want) return true;
    const [short, long] = a.length < want.length ? [a, want] : [want, a];
    return short.length >= 3 && ` ${long} `.includes(` ${short} `);
  });
}

/**
 * Keeps the results that are other versions of `track`, each with its kind and descriptor.
 * results: [{ source, id, link, title, artist, artists?, channel?, album, seconds, ... }]
 * own: link keys of the track's own links (`${source}:${id}`), never listed.
 */
export function classify(track, results, own = new Set()) {
  const mine = versionOf(track.title, track.album);
  const want = mainArtist(track.artist);
  const seen = new Set();
  const out = [];
  for (const r of results) {
    if (own.has(`${r.source}:${r.id}`)) continue;
    const hay = norm(`${r.title} ${r.album ?? ''}`);
    if (SKIP.test(hay) && !SKIP.test(norm(`${track.title} ${track.album ?? ''}`))) continue;
    if (!sameSong(mine.core, r.title)) continue;
    if (!sameArtist(want, ...(r.artists ?? []), r.artist, r.channel)) continue;
    const v = versionOf(r.title, r.album, mine.core);
    // The same version as the track's: the original elsewhere, the same remaster or live recording.
    if (v.kind === mine.kind && v.descriptor === mine.descriptor) continue;
    // (One of each per source: the same performance uploaded twice, a remaster on three compilations.)
    const key = `${r.source}|${v.kind}|${v.descriptor}|${Math.round((r.seconds || 0) / 5)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...r, kind: v.kind, descriptor: v.descriptor });
  }
  return out;
}
