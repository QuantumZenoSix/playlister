# Playlister

A sleek, dark playlist manager for music that lives in different places. Every track can link to
Spotify, YouTube, Bandcamp **and** a local audio file, so one playlist can mix them all. Local
files play right in the page.

Built with Svelte 5 + Vite. The small API that stores your library and streams local audio runs
inside the Vite server, so there's only one thing to start.

## Quick start

```sh
npm install
npm run dev        # http://localhost:5173
```

Or build once and serve the optimized version: `npm start` (http://localhost:4173).

The first time, you choose how to begin:

- **Import from Spotify:** pick `Playlist1.json` from your Spotify data download. Get it at
  [spotify.com → Account → Privacy settings](https://www.spotify.com/account/privacy/) → *Download
  your data* → tick **Account data** → *Request data*. Spotify emails a link (usually within a few
  days); unzip `my_spotify_data.zip` and open the **Spotify Account Data** folder. It's read once;
  after that your playlists live in Playlister. If the export was split into `Playlist2.json`, …
  they're read too.
- **Start from scratch:** an empty library you fill yourself.
- **Restore a backup** made by Playlister.

Then set your **music folder** (⚙ Settings), the folder holding your `Artist/Album/` folders.

## Using it

### Selecting and organizing

- **Select tracks** like in a file manager: click, Shift-click for a range, Ctrl/⌘-click to add or
  remove, Ctrl/⌘+A for everything shown. A bar appears with *Add to playlist*, *Remove* and more.
- **Right-click** anything for its options: tracks (one or a selection), playlists and folders in
  the sidebar, the sidebar's empty space, or the playlist header.
- **Drag and drop:**
  - tracks onto a playlist in the sidebar to add them (or onto the empty space below the list to
    make a new playlist with them)
  - tracks up and down to reorder a playlist (when it isn't sorted or filtered)
  - playlists and folders in the sidebar to reorder them or move them into folders; hovering a
    closed folder opens it
  - audio files from your file manager (they must be inside your music folder) or a Spotify /
    YouTube / Bandcamp link from another tab, anywhere on the page
- **Folders:** the folder button next to **+** in the sidebar makes one; folders can hold
  playlists and other folders. Ctrl/⌘- or Shift-click several playlists, then right-click → *New
  folder with these…* to group them in one go. *Sort A–Z* tidies a folder.
- **Undo:** removing, reordering and adding tracks to a playlist can be undone from the toast or
  with Ctrl/⌘+Z.
- **Keys:** `/` search · `Esc` clear selection/search · `Delete` remove the selection from the
  playlist (or from the library in *All tracks*) · `Enter` play the selection · `Space`
  play/pause · double-click a row to play (or to choose its file).
- **Sidebar width:** drag its right edge; double-click the edge to reset.

### Adding tracks

*Add track* on a playlist (or *All tracks*) offers:

- **Local files:** pick one or several files (Shift for a range, *Select all* for a whole album).
  Title, artist, album and length are filled in from each file's tags (or its folders and name);
  change anything, then **Save**.
- **Spotify / YouTube / Bandcamp link:** paste a link and the details are filled in from the page.
  Spotify albums and playlists and Bandcamp albums add every track, in a review table where you
  can edit rows or set the artist/album for all of them.
- **Type in the details** for anything else.

If a file or link is already in your library, you're offered that track instead of a duplicate.

### Sources

- **Spotify imports are locked:** their title/artist/album can't be edited, but you can link a
  local file and YouTube/Bandcamp links. Tracks you add yourself are fully editable.
- **Link local files:**
  - *Auto-link local files…* (playlist ⋯ or the All tracks ⋯) proposes a file for every track
    with one clear match: the title is in the file name, the artist or album is in its folder, and
    no other file fits as well. Remixes, live and cover versions are never auto-linked. You review
    the list before anything is saved.
  - For the rest, click a track's faded drive icon. The picker opens in the best-matching
    `Artist/Album` folder with likely files on top; its search box covers the whole music folder.
- **Find YouTube links:** playlist ⋯ → *Find YouTube links* searches YouTube for every track in
  the playlist that has no link yet and saves the best match. It runs in the background (about a
  second per track) and never overwrites links you set. No API key needed; it uses YouTube's
  public search page, falling back to `yt-dlp` if that's installed.
- **Source icons on each row:** colored = available (click to open / play), faded = missing
  (click to add), red dashed = the linked file wasn't found. The source pills under the title
  filter to *has it* → *missing it* → *all*.

## Backups and starting over

- **Settings → Download backup** saves a `.zip` of your library (playlists, tracks, links,
  settings). **Restore from backup…** loads one.
- **Settings → Start over…** erases the library and sets it up again from a new Spotify export
  or empty. You can download a backup first, and can choose to keep local-file and YouTube links
  for tracks that are also in the new export.
- Before any restore or start over, the current library is saved automatically to
  `data/backups/`.

## Where things are stored

Everything lives in `data/` (or `DATA_DIR`). The CSVs are plain files, so hand edits are fine.
The page picks them up when you switch back to the tab.

| File                       | What's in it                                                                      |
| -------------------------- | --------------------------------------------------------------------------------- |
| `tracks.csv`               | `id,title,artist,album,duration,origin,spotify,local,youtube,bandcamp,added_at`    |
| `playlists.csv`            | `id,name,description,folder_id,position,created_at`                               |
| `playlist_tracks.csv`      | `playlist_id,track_id,added_at`; row order is playlist order                      |
| `folders.csv`              | `id,name,parent_id,position,created_at`                                           |
| `settings.json`            | Music folder and how the library was set up                                       |
| `backups/`                 | Automatic backups (zip)                                                           |
| `.cache/music-index.json`  | The list of audio files in the music folder (rebuilt in the background)            |

- `origin` is how a track got here: `spotify` (the export; details locked), `local`, `youtube`,
  `bandcamp`, `spotify_link` or `manual`.
- Folders and playlists that share a parent are ordered together by `position`.
- `local` is relative to the music folder (`Artist/Album/01 - Song.flac`), so you can move the
  folder and just update the setting. Absolute, `~/…` and `file://` paths work too.
- Adding a `soundcloud`, `apple_music`, `tidal`, `deezer` or `youtube_music` column to `tracks.csv`
  gives that platform its own icon and field.

**Network music folders:** scanning a big folder on a network share can take a while (about 30 s
for 16k files over SMB). The scan runs in the background at startup and is cached, so searches
and auto-link stay fast.

## Configuration

Optional defaults in `.env` (copy `.env.example`); the music folder set in the app wins.

```sh
MUSIC_DIR=/mnt/media/music   # folder with your Artist/Album folders
DATA_DIR=data                # where the library lives
```

## Project layout

```
server/            Node side
  db.js            the CSV tables (atomic, serialized writes)
  library.js       setup/import, tracks, playlists, folders, backups, auto-link, YouTube job
  spotify.js       reads Playlist1.json
  links.js         details from Spotify / Bandcamp / YouTube links
  files.js         music folder: browse, index, tags, suggestions, auto-link, dropped files
  youtube.js       search, best-match picking, link details
  api.js           /api/* routes + range-request audio streaming
  plugin.js        mounts the API in `vite` and `vite preview`
src/               Svelte app
  lib/             state (store, selection, drag, undo, player, jobs, ui), API client, actions
  components/      Welcome, Sidebar, Hero, TrackList/TrackRow, SelectionBar, Player, dialogs,
                   file picker, menus
```

## Security

The server listens on localhost only and has no authentication. The folder picker can list any
folder your user can read, so don't expose it on a network (`--host`) unless you trust that
network. API requests need a custom header that other websites can't send, and audio streaming
only serves files your tracks point to (audio/video types only). *Find YouTube links* sends each
track's artist and title to YouTube; pasted links are looked up on Spotify, YouTube or Bandcamp.
