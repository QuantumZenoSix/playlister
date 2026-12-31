import { api, apiIfChanged } from './api.js';
import { hue, playlistHref } from './util.js';
import { playlistCovers } from './covers.js';
import { fuzzyMatch, terms } from './fuzzy.js';
import { later } from './later.js';
import { ArtistNames, albumHref, artistHref, nameKey } from './names.js';

/**
 * #/ (or nothing): Home; #/all: All tracks; #/stats; #/p/<id>: a playlist. All tracks can be
 * narrowed to an artist or an album (see names.js): #/all?artist=…, #/all?album=…&artist=….
 */
export function parseRoute(hash = location.hash) {
  const h = hash.replace(/^#\/?/, '');
  if (h === 'all') return { kind: 'all' };
  if (h.startsWith('all?')) {
    const q = new URLSearchParams(h.slice(4));
    const artist = (q.get('artist') ?? '').trim();
    const album = (q.get('album') ?? '').trim();
    return artist || album ? { kind: 'all', artist, album } : { kind: 'all' };
  }
  if (h === 'stats') return { kind: 'stats' };
  if (h.startsWith('p/')) {
    try {
      const id = decodeURIComponent(h.slice(2));
      if (id) return { kind: 'playlist', id };
    } catch {}
  }
  return { kind: 'home' };
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const enc = encodeURIComponent;

function sortRows(rows, { key, dir }) {
  const sign = dir === 'asc' ? 1 : -1;
  const numeric = key === 'duration';
  const ks = rows.map((r) => {
    const s = String(r.t[key] ?? '').trim();
    return { r, s, n: numeric ? Number(s) : 0 };
  });
  ks.sort((a, b) => {
    if (!a.s !== !b.s) return a.s ? -1 : 1; // blanks always sink to the bottom
    const c = numeric && !Number.isNaN(a.n) && !Number.isNaN(b.n) ? a.n - b.n : collator.compare(a.s, b.s);
    return c * sign || a.r.pos - b.r.pos;
  });
  return ks.map((k) => k.r);
}

const EMPTY_INFO = { initialized: true, musicDir: '', musicDirFound: true, dataDir: '', library: null };

/**
 * Sidebar tree from flat folders + playlists. Nodes: { kind, id, name, parentId, children?, count }.
 * Folders that can't be reached from the top (a cycle from hand edits) are shown at the top.
 */
function buildTree(folders, lists) {
  const kids = new Map();
  const add = (parent, node) => {
    if (!kids.has(parent)) kids.set(parent, []);
    kids.get(parent).push(node);
  };
  for (const f of folders) add(f.parentId || '', { kind: 'folder', id: f.id, name: f.name, parentId: f.parentId || '', position: f.position, createdAt: f.createdAt });
  for (const l of lists) {
    add(l.folderId || '', { kind: 'playlist', id: l.id, name: l.name, parentId: l.folderId || '', position: l.position, count: l.ids.length, createdAt: l.createdAt });
  }
  const seen = new Set();
  const build = (parent) =>
    (kids.get(parent) ?? [])
      .sort((a, b) => a.position - b.position || collator.compare(a.name, b.name))
      .filter((n) => !seen.has(n.id) && seen.add(n.id))
      .map((n) => (n.kind === 'folder' ? { ...n, children: build(n.id) } : n));
  const roots = build('');
  for (const f of folders) if (!seen.has(f.id)) roots.push({ kind: 'folder', id: f.id, name: f.name, parentId: '', children: build(f.id) });
  const count = (n) => (n.kind === 'folder' ? (n.count = n.children.reduce((s, c) => s + (c.kind === 'folder' ? count(c) : 1), 0)) : 1);
  roots.forEach(count);
  return roots;
}

class Store {
  // Data from the server (replaced wholesale on refresh, never mutated)
  tracks = $state.raw([]);
  lists = $state.raw([]); // [{ id, name, description, folderId, position, ids }] — ids in playlist order, may repeat
  folders = $state.raw([]); // [{ id, name, parentId, position }]
  sources = $state.raw([]);
  info = $state.raw(EMPTY_INFO);
  loaded = $state(false);
  error = $state('');
  lastRefresh = 0;
  fill = $state.raw(null); // background length fill: { total, done, status }
  #etag = ''; // the library's fingerprint, as last fetched (see apiIfChanged)
  #cursor = '';
  #changesTimer = null; // cancel() for the next poll (see later.js)

  // View state
  view = $state(parseRoute());
  query = $state('');
  sort = $state(null); // { key, dir }
  filters = $state({}); // { [source]: 'off' }: sources switched off (the pills under a playlist's title); their tracks are hidden

  byId = $derived(new Map(this.tracks.map((t) => [t.id, t])));
  /** The library's artists: each track's artist field split into artists (see names.js). */
  artists = $derived(new ArtistNames(this.tracks));
  listById = $derived(new Map(this.lists.map((l) => [l.id, l])));

  folderById = $derived(new Map(this.folders.map((f) => [f.id, f])));
  /** Each playlist's mosaic covers: one per album first, in playlist order (with spares). */
  listCovers = $derived(new Map(this.lists.map((l) => [l.id, playlistCovers(l.ids, this.byId)])));
  tree = $derived(buildTree(this.folders, this.lists));
  /** Every playlist in sidebar order, with its folder path. */
  playlists = $derived.by(() => {
    const out = [];
    const walk = (nodes, path) => {
      for (const n of nodes) {
        if (n.kind === 'folder') walk(n.children, [...path, n.name]);
        else out.push({ id: n.id, name: n.name, count: n.count, path: path.join(' / ') });
      }
    };
    walk(this.tree, []);
    return out;
  });

  currentList = $derived(this.view.kind === 'playlist' ? (this.listById.get(this.view.id) ?? null) : null);

  /** An artist's or album's page (All tracks narrowed to it), or null. */
  named = $derived(this.view.kind === 'all' && (this.view.artist || this.view.album) ? { artist: this.view.artist, album: this.view.album } : null);

  /**
   * Whether a track is on the album named `album`, and (when `artist` is given) by that artist: an
   * album is told apart from others of the same name by its artist.
   */
  onAlbum = (t, album, artist = '') => nameKey(t.album) === nameKey(album) && (!artist || this.artists.has(t.artist, artist));
  /** onAlbum for many tracks: (t) → boolean. */
  albumMatcher(album, artist = '') {
    const key = nameKey(album);
    const by = artist ? this.artists.matcher(artist) : () => true;
    return (t) => nameKey(t.album) === key && by(t.artist);
  }
  /** A track's album page, the album told apart by the track's (first) artist ('' with no album). */
  albumHrefOf = (t) => (String(t?.album ?? '').trim() ? albumHref(t.album, this.artists.first(t.artist)) : '');

  baseTracks = $derived.by(() => {
    if (this.view.kind === 'stats' || this.view.kind === 'home') return []; // (no track list there)
    const named = this.named;
    if (named?.album) return this.tracks.filter(this.albumMatcher(named.album, named.artist));
    if (named) {
      const by = this.artists.matcher(named.artist);
      return this.tracks.filter((t) => by(t.artist));
    }
    if (this.view.kind !== 'playlist') return this.tracks;
    return (this.currentList?.ids ?? []).map((id) => this.byId.get(id)).filter(Boolean);
  });

  /**
   * Rows for the current view after search, source filters and sorting. `pos` is the position in
   * the playlist. Searching is fuzzy (see fuzzy.js): the best matches come first (unless a column
   * is sorted), with `hits` saying which letters matched, for highlighting.
   */
  visible = $derived.by(() => {
    let rows = this.baseTracks.map((t, i) => ({ t, pos: i + 1 }));
    const words = terms(this.query);
    if (words.length) {
      const found = [];
      for (const r of rows) {
        const m = fuzzyMatch(words, r.t);
        if (m) found.push({ ...r, score: m.score, hits: m.hits });
      }
      rows = found;
    }
    // A source switched off hides every track that has it, whatever else it has; but with only
    // one left on, every track that has that one shows. (All off: the tracks with no source.)
    const off = Object.keys(this.filters);
    if (off.length) {
      const on = this.sources.filter((s) => !this.filters[s]);
      rows = on.length === 1 ? rows.filter(({ t }) => Boolean(t[on[0]])) : rows.filter(({ t }) => off.every((s) => !t[s]));
    }
    if (this.sort) return sortRows(rows, this.sort);
    // Best first, in steps (matches about as good keep the playlist's order).
    if (words.length) rows.sort((a, b) => Math.round(b.score / 10) - Math.round(a.score / 10) || a.pos - b.pos);
    return rows;
  });

  viewTitle = $derived(
    this.view.kind === 'playlist'
      ? (this.currentList?.name ?? 'Playlist')
      : this.named
        ? // (An album's name as its tracks spell it: the link may differ in case.)
          this.named.album
          ? (this.baseTracks[0]?.album ?? this.named.album)
          : this.named.artist
        : ({ stats: 'Stats', home: 'Home' }[this.view.kind] ?? 'All tracks'),
  );
  viewHue = $derived(
    this.view.kind === 'playlist' && this.currentList ? hue(this.currentList.name) : this.named ? hue(this.named.album || this.named.artist) : 258, // (the accent until it's known)
  );
  /** Where this view is (for "Playing from …" links back to it). */
  viewHref = $derived(
    this.view.kind === 'playlist'
      ? playlistHref(this.view.id)
      : this.named
        ? this.named.album
          ? albumHref(this.named.album, this.named.artist)
          : artistHref(this.named.artist)
        : { all: '#/all', stats: '#/stats' }[this.view.kind] ?? '#/',
  );
  hasFilters = $derived(this.query.trim() !== '' || Object.keys(this.filters).length > 0);
  /** Drag-and-drop reordering only makes sense on an unsorted, unfiltered playlist. */
  canReorder = $derived(this.view.kind === 'playlist' && !this.sort && !this.hasFilters);
  /** Editable link columns (YouTube, …). */
  linkSources = $derived(this.sources.filter((s) => s !== 'spotify' && s !== 'local'));

  playlistName = (id) => this.listById.get(id)?.name ?? '';

  async refresh() {
    try {
      const got = await apiIfChanged('/library', this.#etag);
      if (!got.unchanged) {
        const data = JSON.parse(got.text);
        const names = new Map(data.playlists.map((p) => [p.id, p.name]));
        // (Not sent, to keep the response small: which playlists each track is in, and `locked`.)
        const byId = new Map(data.tracks.map((t) => [t.id, t]));
        for (const t of data.tracks) {
          t.playlists = [];
          t.locked = t.origin === 'spotify';
        }
        for (const p of data.playlists) for (const id of new Set(p.ids)) byId.get(id)?.playlists.push(p.id);
        for (const t of data.tracks) {
          t.listNames = t.playlists.map((id) => names.get(id)).join(' · ');
        }
        this.tracks = data.tracks;
        this.lists = data.playlists;
        this.folders = data.folders ?? [];
        this.sources = data.sources;
        this.info = data.info;
        this.#etag = got.etag;
        this.#cursor = data.info.cursor ?? '';
        this.fill = data.info.fill ?? null;
        if (data.info.busy) this.followChanges();
        else if (this.fill?.status === 'waiting') this.followChanges(30_000);
        else if (data.info.spotifySync?.on) this.followChanges(60_000);
      }
      this.error = '';
    } catch (err) {
      this.error = err.message;
    }
    this.loaded = true;
    this.lastRefresh = Date.now();
  }

  /**
   * Picks up what the server does on its own (lengths filled in, quiet YouTube links, Spotify
   * checks) as small patches, polling only while it's busy.
   */
  followChanges(ms = 2500) {
    this.#changesTimer?.();
    this.#changesTimer = later(() => this.#pollChanges(), ms);
  }

  async #pollChanges() {
    try {
      const r = await api(`/changes?since=${encodeURIComponent(this.#cursor)}`, { background: true });
      if (r.reset) return void (await this.refresh());
      this.patchTracks(r.changes);
      this.#cursor = r.cursor;
      this.fill = r.fill;
      if (r.busy) this.followChanges();
      else if (r.fill?.status === 'waiting') this.followChanges(30_000); // resumes after Spotify's pause
      else if (this.info.spotifySync?.on) this.followChanges(60_000); // (what Spotify Sync brings in)
    } catch {
      this.followChanges(8000);
    }
  }

  /** Applies changes the server already saved ({ [trackId]: { field: value } }) without a full refresh. */
  patchTracks(changes) {
    if (!changes || !Object.keys(changes).length) return;
    this.tracks = this.tracks.map((t) => {
      if (!Object.hasOwn(changes, t.id)) return t;
      return { ...t, ...changes[t.id] };
    });
  }

  /** Applies Spotify playability results ({ [trackId]: 'ok' | reason }). */
  patchSpotify(statuses) {
    if (!statuses) return;
    const byId = this.byId;
    this.patchTracks(
      Object.fromEntries(
        Object.entries(statuses).map(([id, s]) => [id, { spotify_status: s }]),
      ),
    );
  }

  #queryAfterRoute = null;

  /** Another view: its own sort, filters and search (empty, unless searchEverywhere asked for one). */
  setRoute() {
    this.view = parseRoute();
    this.sort = null;
    this.filters = {};
    this.query = this.#queryAfterRoute ?? '';
    this.#queryAfterRoute = null;
  }

  /** Shows All tracks searched for `q` (from wherever you are). */
  searchEverywhere(q) {
    if (location.hash !== '#/all') {
      this.#queryAfterRoute = q; // (set by setRoute, once the route has changed)
      location.hash = '#/all';
    } else this.query = q;
  }

  cycleSort(key) {
    const s = this.sort;
    this.sort = s?.key !== key ? { key, dir: 'asc' } : s.dir === 'asc' ? { key, dir: 'desc' } : null;
  }

  /** Switches a source off (its tracks are hidden: every track that has it) or back on. See `visible`. */
  toggleSource(source) {
    const next = { ...this.filters };
    if (next[source]) delete next[source];
    else next[source] = 'off';
    this.filters = next;
  }

  clearFilters() {
    this.query = '';
    this.filters = {};
  }

  // ── Writes (each one re-syncs from the server afterwards) ──────────────
  async #write(path, method, body, opts) {
    try {
      return await api(path, { method, body, ...opts });
    } finally {
      await this.refresh();
    }
  }

  setup = (body) => this.#write('/setup', 'POST', body);
  importApply = (body) => this.#write('/import/apply', 'POST', body);
  restore = (file, { mode = 'all', sameMachine = false } = {}) =>
    this.#write(`/backup/restore?mode=${mode === 'settings' ? 'settings' : 'all'}${sameMachine ? '&sameMachine=1' : ''}`, 'POST', file, { raw: true });
  saveSettings = (body) => this.#write('/settings', 'PUT', body);

  createTrack = (fields) => this.#write('/tracks', 'POST', fields);
  createTracks = (body) => this.#write('/tracks/batch', 'POST', body);
  updateTrack = (id, fields) => this.#write(`/tracks/${enc(id)}`, 'PATCH', fields);
  /** Sets or removes links on many tracks: [{ id, source, value }] ('' removes). → { changed, before } */
  setLinks = (changes) => this.#write('/tracks/links', 'POST', { changes });
  /** Sets the cover you chose for tracks ('' = back to the automatic one): [{ id, url }]. → { changed, before } */
  setCover = (changes) => this.#write('/tracks/cover', 'POST', { changes });
  deleteTracks = (ids) => this.#write('/tracks/delete', 'POST', { ids });
  /** Another version of a track as a track of its own (after it, in a playlist): { trackId, playlistId, variant } → { id, created, added } */
  addVariant = (body) => this.#write('/variants/add', 'POST', body);

  createPlaylist = (fields) => this.#write('/playlists', 'POST', fields);
  updatePlaylist = (id, fields) => this.#write(`/playlists/${enc(id)}`, 'PATCH', fields);
  deletePlaylists = (ids) => this.#write('/playlists/delete', 'POST', { ids });
  duplicatePlaylist = (id) => this.#write(`/playlists/${enc(id)}/duplicate`, 'POST');
  addToPlaylist = (id, trackIds) => this.#write(`/playlists/${enc(id)}/add`, 'POST', { trackIds });
  /** Moves the entries at 0-based `positions` (in the order `from`) to the end of another playlist. → { moved, added } */
  moveToPlaylist = (id, to, positions, from) => this.#write(`/playlists/${enc(id)}/move`, 'POST', { to, positions, from });

  /**
   * Replaces a playlist's track order (reorder / remove / undo). The list updates right away;
   * `from` makes the server refuse if the playlist changed in the meantime.
   */
  setEntries(id, trackIds, from = this.listById.get(id)?.ids) {
    this.lists = this.lists.map((l) => (l.id === id ? { ...l, ids: [...trackIds] } : l));
    return this.#write(`/playlists/${enc(id)}/tracks`, 'PUT', { trackIds, from });
  }

  createFolder = (fields) => this.#write('/folders', 'POST', fields);
  renameFolder = (id, name) => this.#write(`/folders/${enc(id)}`, 'PATCH', { name });
  deleteFolder = (id) => this.#write(`/folders/${enc(id)}`, 'DELETE');
  /** items: [{ kind, id }], parentId ('' = top level), index (omit = end) */
  moveItems = (items, parentId, index) => this.#write('/tree/move', 'POST', { items, parentId, index });
  sortFolder = (parentId) => this.#write('/tree/sort', 'POST', { parentId });

  autoLinkApply = (links) => this.#write('/auto-link/apply', 'POST', { links });
}

export const store = new Store();
