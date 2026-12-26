/**
 * Artist and album pages: All tracks narrowed to one artist (#/all?artist=…) or one album
 * (#/all?album=…&artist=…: the artist tells apart albums of the same name, such as five artists'
 * "Greatest Hits"). Every artist and album name in the page links to one, and every playlist name
 * to its playlist.
 *
 * A track's artist field can name several artists: "A, B", "A feat. B", "A & B". "feat." (ft.,
 * featuring) always separates them; a comma, semicolon or "&" only when one of the names it
 * separates is, on some other track, an artist by themselves. So "Infidel?, Castro!" and "Zeal &
 * Ardor" stay one band, while "John Zorn, TRIGGER" is two artists (there are John Zorn tracks).
 */

const FEAT = /(\s+(?:feat\.?|ft\.?|featuring)\s+)/i;
const JOINS = /(\s*[,;]\s*|\s+&\s+)/;

const keys = new Map(); // (an artist or album page compares every track's: remembered)
/** A name compared without case, accents or spacing: "Sigur Rós" and "sigur ros" are the same artist. */
export function nameKey(s) {
  const str = String(s ?? '');
  let k = keys.get(str);
  if (k === undefined) {
    k = str
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
    if (keys.size > 50_000) keys.clear();
    keys.set(str, k);
  }
  return k;
}

export const artistHref = (name) => `#/all?artist=${encodeURIComponent(String(name).trim())}`;
/** An album's page; `artist` (one of its artists) tells albums of the same name apart. Without one: every album of that name. */
export const albumHref = (album, artist = '') =>
  `#/all?album=${encodeURIComponent(String(album).trim())}${artist ? `&artist=${encodeURIComponent(String(artist).trim())}` : ''}`;

/** Spotify's search, for a name with no track of theirs linked to Spotify here. kind: 'artists' | 'albums'. */
export const spotifySearch = (q, kind) => `https://open.spotify.com/search/${encodeURIComponent(q.trim())}/${kind}`;

/**
 * The artists of a library's tracks: which names stand alone (see above), and each artist field
 * split into its artists (remembered: rows ask on every update).
 */
export class ArtistNames {
  #known = new Set();
  #parts = new Map();
  #keys = new Map(); // field → Set of its artists' keys

  /** @param {{ artist?: string }[]} tracks */
  constructor(tracks = []) {
    for (const t of tracks) if (t.artist) this.#known.add(nameKey(t.artist));
  }

  /**
   * The field in runs, separators included (joined back, they're the field as it was):
   * [{ text, start, name }] where `name` is set on the runs that are an artist.
   */
  parts(field) {
    const s = String(field ?? '');
    let out = this.#parts.get(s);
    if (out) return out;
    out = [];
    let at = 0;
    const push = (text, name) => {
      if (text) out.push({ text, start: at, name: name ? text : null });
      at += text.length;
    };
    s.split(FEAT).forEach((chunk, i) => {
      if (i % 2) return push(chunk, false); // " feat. "
      const bits = chunk.split(JOINS);
      const names = bits.filter((_, j) => j % 2 === 0 && bits[j].trim());
      const split = names.length > 1 && names.some((n) => this.#known.has(nameKey(n)));
      if (!split) return push(chunk, chunk.trim() !== '');
      bits.forEach((b, j) => push(b, j % 2 === 0 && b.trim() !== ''));
    });
    if (this.#parts.size > 20_000) this.#parts.clear();
    this.#parts.set(s, out);
    return out;
  }

  /** The artists a field names: [name] (as written; each once). */
  names(field) {
    const seen = new Set();
    return this.parts(field)
      .filter((p) => p.name && !seen.has(nameKey(p.name)) && seen.add(nameKey(p.name)))
      .map((p) => p.name);
  }

  /** The first artist a field names ('' if none). */
  first(field) {
    return this.parts(field).find((p) => p.name)?.name ?? '';
  }

  /** Whether a track's artist field names every artist in `who` (one artist, or a field like "A, B"). */
  has(field, who) {
    return this.matcher(who)(field);
  }

  /** has(·, who) for many fields: (field) → boolean. */
  matcher(who) {
    const want = this.names(who).map(nameKey);
    if (!want.length) return () => false;
    return (field) => {
      const s = String(field ?? '');
      let mine = this.#keys.get(s);
      if (!mine) {
        mine = new Set(this.names(s).map(nameKey));
        if (this.#keys.size > 20_000) this.#keys.clear();
        this.#keys.set(s, mine);
      }
      return want.every((k) => mine.has(k));
    };
  }
}
