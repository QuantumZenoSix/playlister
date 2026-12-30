const SIDEBAR_HIDDEN = 'playlister:sidebar-hidden';
const SIDEBAR_SORT = 'playlister:sidebar-sort';
/** How the sidebar orders playlists (a view: the custom order you arrange stays as it is). */
export const SIDEBAR_SORTS = {
  custom: 'Custom order (drag to arrange)',
  name: 'Name (A–Z)',
  'name-desc': 'Name (Z–A)',
  added: 'Recently added',
  played: 'Recently played',
  tracks: 'Most tracks',
};
function stored(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Transient UI state: open dialogs, the context menu, the mobile sidebar. */
const TIME_LEFT = 'playlister:time-left';
const savedTimeLeft = () => {
  try {
    return localStorage.getItem(TIME_LEFT) === '1';
  } catch {
    return false;
  }
};

/** The player's time on the right: the track's length, or (clicked) the time left: -0:42. */
export function toggleTimeLeft() {
  ui.timeLeft = !ui.timeLeft;
  try {
    localStorage.setItem(TIME_LEFT, ui.timeLeft ? '1' : '0');
  } catch {}
}

export const ui = $state({
  timeLeft: savedTimeLeft(), // (toggleTimeLeft)
  sidebarHidden: stored(SIDEBAR_HIDDEN) === '1', // the sidebar is put away (wide screens; remembered)
  sidebarSort: SIDEBAR_SORTS[stored(SIDEBAR_SORT)] ? stored(SIDEBAR_SORT) : 'custom', // see SIDEBAR_SORTS
  renaming: null, // { kind: 'playlist' | 'folder', id, where: 'sidebar' | 'hero' }: a name being edited in place
  nowPlaying: false, // the now-playing panel (above the player)
  coverView: null, // { src, small, title, track }: a cover shown large (CoverView)
  track: null, // TrackDialog: { mode: 'edit', track } | { mode: 'new', draft, playlistId, note }
  settings: false,
  startOver: false,
  autoLink: null, // { trackIds, title }
  batch: null, // BatchAddDialog: { title, playlistId, items?, paths?, origin }
  picker: null, // { mode, scope, show, start, selected, title, subtitle, track, multiple, confirm, resolve }
  linkSearch: null, // YouTube / Bandcamp search window: { source, query, track: { title, artist, album }, resolve }
  versions: null, // other versions of a track (VersionsDialog): { trackId, playlistId }
  share: null, // sharing a playlist as a web page (ShareDialog): { playlistId }
  syncSetup: null, // Spotify Sync from Settings (SyncSetupDialog): { mode: 'enable' | 'again' | 'add' }
  restore: null, // restoring a backup (RestoreDialog): { file, resolve } → { mode, sameMachine } or null
  review: false, // auto-link (YouTube / Spotify) review
  spotifyConnect: null, // { then } — asks for a Spotify API key, then runs then()
  prompt: null, // { title, message, link: { href, label }, value, placeholder, confirm, danger, resolve }
  menu: null, // { anchor: HTMLElement | { x, y }, items, search? }
  sidebarOpen: false,
  queueOpen: false, // the queue panel
  importer: null, // { file, fileName, preview }: importing a newer Spotify export
  history: false, // adding your Spotify listening history to Stats (SpotifyHistoryDialog)
  shortcuts: false, // the keyboard shortcuts (ShortcutsDialog; ? from anywhere)
  copies: false, // what's being copied to this computer, and what's next (CopiesDialog)
  fullPlayer: false, // the full-screen player (phones: FullPlayer; openFullPlayer / closeFullPlayer)
  inbox: false, // the inbox window: tracks from your Spotify playlist named "Playlister" (InboxDialog)
  coverPicker: null, // { trackId }: choosing a track's (or its album's) cover
  reorder: null, // the playlist being reordered (startReorder): ≡ handles to drag, taps pick several (TrackList, SelectionBar)
});

export function setSidebarSort(mode) {
  ui.sidebarSort = mode;
  try {
    localStorage.setItem(SIDEBAR_SORT, mode);
  } catch {}
}

/** Hides or shows the sidebar (on a phone: opens or closes it). */
export function toggleSidebar() {
  if (matchMedia('(max-width: 760px)').matches) {
    ui.sidebarOpen = !ui.sidebarOpen;
    return;
  }
  ui.sidebarHidden = !ui.sidebarHidden;
  try {
    localStorage.setItem(SIDEBAR_HIDDEN, ui.sidebarHidden ? '1' : '');
  } catch {}
}

/** Opens the prompt dialog. Resolves to the entered text (if `value` is given), `true`, or `null` if cancelled. */
/**
 * A yes/no question (or a prompt for text with `value`). With `alt: 'Label'` there's a second
 * choice: resolves to true (confirm), 'alt', or null (cancelled).
 */
export function ask(options) {
  return new Promise((resolve) => {
    ui.prompt?.resolve(null);
    ui.prompt = { ...options, resolve };
  });
}

/**
 * Opens the file/folder picker. Resolves to the chosen path, or null if cancelled.
 *
 * - mode "file" | "dir"
 * - scope "music": browse inside the music folder; paths are relative to it
 *   scope "fs": browse anywhere; paths are absolute
 * - show "audio" | "json" | "export" (.zip and .json) | "dirs": which files to list
 * - multiple: pick several files (resolves to an array); confirm: its button's verb ("Add")
 */
export function pickPath(options) {
  return new Promise((resolve) => {
    ui.picker?.resolve(null);
    ui.picker = { ...options, resolve };
  });
}

/** Opens a menu at an element (toggles if it's already open there) or at a point (right-click). */
/** Opens the YouTube search window. Resolves to the chosen result ({ id, url, title, … }) or null. */
/** The in-page search window for `source` ('youtube' | 'bandcamp'). → the chosen result, or null. */
export function searchLinks(source, options) {
  return new Promise((resolve) => {
    ui.linkSearch?.resolve(null);
    ui.linkSearch = { ...options, source, resolve };
  });
}
export const searchOnYouTube = (options) => searchLinks('youtube', options);
export const searchOnBandcamp = (options) => searchLinks('bandcamp', options);

/**
 * Opens a menu below `anchor` (an element, or a point). `head`, for the sheet a menu becomes on a
 * phone: { track } or { label }, what it's about.
 */
export function openMenu(anchor, items, { search = false, head = null } = {}) {
  ui.menu = anchor instanceof Element && ui.menu?.anchor === anchor ? null : { anchor, items, search, head };
}

/** Right-click helper: opens `items()` at the pointer. */
export function contextMenu(e, items) {
  e.preventDefault();
  e.stopPropagation();
  ui.menu = { anchor: { x: e.clientX, y: e.clientY }, items: typeof items === 'function' ? items() : items };
}

// ── The full-screen player (phones) ──────────────────────────────────────
// Opening it adds a step to the browser's history, so the phone's Back button closes it (instead
// of leaving the page).
export function openFullPlayer() {
  if (ui.fullPlayer) return;
  ui.fullPlayer = true;
  try {
    history.pushState({ ...(history.state ?? {}), fullPlayer: true }, '');
  } catch {}
}

/** Closes it; `leaving`: you're going elsewhere (to a playlist), so its step is just dropped. */
export function closeFullPlayer({ leaving = false } = {}) {
  if (!ui.fullPlayer) return;
  ui.fullPlayer = false;
  try {
    if (!history.state?.fullPlayer) return;
    if (leaving) history.replaceState({ ...history.state, fullPlayer: false }, '');
    else history.back();
  } catch {}
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (ui.fullPlayer && !history.state?.fullPlayer) ui.fullPlayer = false; // (Back)
  });
}

export function closeMenu() {
  if (ui.menu) ui.menu = null;
}

export const anyDialogOpen = () =>
  Boolean(ui.track || ui.settings || ui.startOver || ui.autoLink || ui.batch || ui.picker || ui.prompt || ui.linkSearch || ui.versions || ui.share || ui.syncSetup || ui.restore || ui.review || ui.spotifyConnect || ui.importer || ui.history || ui.inbox || ui.shortcuts || ui.copies || ui.coverPicker || ui.coverView);
