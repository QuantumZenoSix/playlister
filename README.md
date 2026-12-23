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

Then set your **local music folder** (⚙ Settings), the folder holding your `Artist/Album/` folders.

## Using it

### Selecting and organizing

- **Hide the sidebar** with the button at the top left (or Ctrl/⌘+B) to give the list the whole
  width; it's remembered, and comes back at the width you gave it. (On a phone the same button
  opens it.)
- **Find tracks** with the search box next to *Add track* (`/` from anywhere): it's fuzzy, so each word you type can be part of the
  title, artist, album or a playlist name as typed ("love"), the starts of words ("rhcp" → Red Hot
  Chili Peppers), its letters in order ("dglv" → Digital Love) or a typo in a longer word
  ("nicholsa lens"). Case and accents don't count. The best matches come first (unless a column is
  sorted), the matched letters are highlighted, and the search box says how many match of the
  tracks here ("5/123").
- **Select tracks** like in a file manager: click, Shift-click for a range, Ctrl/⌘-click to add or
  remove, Ctrl/⌘+A for everything shown. A bar appears with how many are selected of those shown
  ("5/123 selected"), *Add to playlist*, *Remove* and more.
- **Right-click** anything for its options: tracks (one or a selection), playlists and folders in
  the sidebar, the sidebar's empty space, or the playlist header.
- **Drag and drop:**
  - tracks onto a playlist in the sidebar to add them (or onto the empty space below the list to
    make a new playlist with them)
  - tracks up and down to reorder a playlist (when it isn't sorted or filtered)
  - playlists and folders in the sidebar to reorder them or move them into folders; hovering a
    closed folder opens it
  - audio files from your file manager (they must be inside your local music folder) or a Spotify /
    YouTube / Bandcamp link from another tab, anywhere on the page
- **Folders:** the folder button next to **+** in the sidebar makes one; folders can hold
  playlists and other folders. Ctrl/⌘- or Shift-click several playlists, then right-click → *New
  folder with these…* to group them in one go. *Sort A–Z* tidies a folder.
- **Which playlists is a track in?** Right-click it → *In N playlists*: click one to go there, or
  its **✕** to take the track out of that playlist (10 s to undo from the toast).
- **Undo:** removing, reordering and adding tracks to a playlist can be undone from the toast or
  with Ctrl/⌘+Z.
- **Keys:** `/` search · `Esc` clear selection/search · `Delete` remove the selection from the
  playlist (or from the library in *All tracks*) · `Enter` play the selection · `Space`
  play/pause · double-click a row to play (or to choose its file).
- **Sidebar width:** drag its right edge (up to about twice its old maximum, 840 px); double-click
  the edge to reset.

### Adding tracks

*Add track* on a playlist (or *All tracks*) offers:

- **Search YouTube:** search without leaving the page (title, channel, length, a preview player)
  and add the video you pick; its details are filled in for you to check, then **Save**.
- **Local files:** pick one or several files (Shift for a range, *Select all* for a whole album).
  Title, artist, album and length are filled in from each file's tags (or its folders and name);
  change anything, then **Save**.
- **Search YouTube / Spotify / Bandcamp:** search without leaving the page and add what you pick
  (Spotify needs the [Spotify API](#spotify-api) key).
- **What you're playing on Spotify** (first, once your Spotify account is connected): *Add “Song”
  to this playlist* adds the song playing on Spotify right now, or the last one you played. It only
  shows when that song isn't in the playlist yet. See [Your Spotify account](#your-spotify-account).
- **Spotify / YouTube / Bandcamp link:** paste a link and the details are filled in from the page
  (a Spotify track's album too). Spotify albums and playlists and Bandcamp albums add every
  track, in a review table where you can edit rows or set the artist/album for all of them.
  Albums a Spotify playlist didn't name are filled in later, in the background.
- **Type in the details** for anything else.

If a file or link is already in your library, you're offered that track instead of a duplicate.

### Sources

- **Spotify imports are locked:** their title/artist/album can't be edited, but all their links
  can: add a local file or YouTube/Bandcamp links, and change or remove the Spotify link too.
  Tracks you add yourself are fully editable.
- **Artist and album names** open their page on Spotify in a new tab (for tracks without a
  Spotify link, a Spotify search for them).
- **Link local files:**
  - *Auto-link local files…* (playlist ⋯ or the All tracks ⋯) proposes a file for every track
    with one clear match: the title is in the file name (files whose name *ends* with the title, or
    at least with its last word, win ties), the artist or album is in its folder or name, and no
    other file fits as well. Remixes, live and cover versions are never auto-linked. You review the
    list before anything is saved.
  - Its **Unsure** tab lists the rest that have candidates, with the likeliest file preselected
    and the others in a dropdown, so they can be batch-linked too. *Folder match* ones (a file in
    the artist's or album's folder) start ticked; *title only* ones don't.
  - For the rest, click a track's faded drive icon. The picker opens in the best-matching
    `Artist/Album` folder with likely files on top; its search box covers the whole local music folder.
- **Search YouTube or Bandcamp in the page:** the *Find* button next to a track's YouTube or
  Bandcamp link, a track's faded YouTube/Bandcamp icon, or ⋯ → *Find on YouTube…* / *Find on
  Bandcamp…* opens a search window: each result's title, channel or artist/album, length (YouTube)
  and cover, a preview player, and the best match for the track preselected (Bandcamp results are
  sorted best-first). *Use this video* / *Use this track* links it. *Add track → Search YouTube…*
  / *Search Bandcamp…* adds a new track the same way.
- **Tracks with nothing to play are linked on their own:** opening a playlist searches YouTube in
  the background for its tracks that have no source to play from (including ones whose only link is
  a Spotify one that Spotify won't play here), and links the **clear** matches straight away: no
  prompts, nothing to review, just a one-line note under the source pills while it runs. Each track
  is only searched once; its unsure matches wait for *Auto-link YouTube…* (which reuses them).
  Before searching, it looks for **the same song elsewhere in your library** (another playlist has
  the album version, or a copy added from YouTube, Bandcamp or a file) and uses that copy's links.
  "The same song" is strict: the same title, lengths that agree (or the same album when a length is
  missing), not a live album unless both are from it, and the same artist, or a different credit
  (the band vs the composer) on the same album with the same length. Only empty sources are filled;
  a Spotify link is only swapped when Spotify won't play it here and the other copy's does, and a
  link you removed from a track isn't brought back.
- **Copies of the same track share their links:** tracks with an identical link (the same Spotify
  track, YouTube video, Bandcamp track or file) and titles that agree are the same track, so each
  fills the other's empty sources (and length, album, cover) in the background, whether or not it
  plays already. (Titles have to agree so one full-album video linked to several songs doesn't
  make them "the same".)
- **Auto-link Spotify / YouTube:** playlist ⋯ (or a selection's menu, or the All tracks ⋯) →
  *Auto-link Spotify…* / *Auto-link YouTube…* searches the platform in the background for every
  track without that link (Spotify: and every track whose link Spotify won't play). When it's
  done, *Review* shows **Clear** matches and **Unsure** ones (with alternatives to choose from),
  each with a cover/thumbnail you can preview. **Very close** ones (the title's words in the same
  order, the artist nearly the same, allowing for spelling and word order, and the same length
  within a few seconds) come first among the unsure ones, ticked. In both review windows (and the
  local-files one) click a row to tick it, **Shift-click** to tick or untick everything since the
  last row you clicked, use *Invert* or *Only …* to pick by kind, or Ctrl/⌘+A for all. A track
  whose other copy in your library (identical link, or the same song as above) already has the
  link gets that as a clear match, "another copy in your library", without searching. Nothing is
  saved until you link it, and unreviewed matches survive a restart
  (`data/.cache/autolink-review.json`). One search runs at a time.
  - **When a service says "too many requests"** (Spotify, YouTube and Bandcamp all do, now and
    then), everything that talks to it waits until it's allowed again instead of asking over and
    over. Auto-link, quiet linking and the length fill pause and carry on by themselves (the
    progress chip says "YouTube asked to slow down · resumes in 20 s"); a search you're waiting on
    waits up to 30 s, longer waits say how long. Anything you're waiting on that takes more than a
    few seconds shows a "Still working…" note with the reason.
  - **Spotify can ask for a wait of up to a day** when an app has asked too often. Playlister
    spaces its Spotify searches (about 150 a minute at most, fewer for a while after a "slow
    down") to stay clear of that. If it happens anyway, auto-link doesn't sit there: it uses
    results remembered from earlier searches, leaves the rest ("6 not searched yet") and says when
    to auto-link again. The wait is remembered across restarts (`.cache/limits.json`), so
    Playlister doesn't ask Spotify again early. Playback isn't affected, only searching.
  - **Searches are remembered** (for 30 days, per platform and per track, until the track's
    title/artist/album change). Auto-linking the same tracks again asks first: if matches are
    still waiting for review, *Review them* or *Search again*; if they were searched before, *Use
    previous results* (instant) or *Search again*. Closing the progress chip (✕) only hides it:
    the matches stay (*Review … matches* in the ⋯ menu); *Discard* in the review window drops them.
  - **Spotify:** clear = same title and artist, the same version (not a live/remix/cover one) and,
    when the length is known (e.g. for the local files in your Spotify export), the same length.
    Proposed versions are checked to actually play here. Needs a free Spotify API key: the first
    time, Playlister asks for it and walks you through getting one (see [Spotify API](#spotify-api)).
    About 0.1 s per track.
  - **YouTube:** clear = credited to the artist, an official upload (an "Artist - Topic" channel,
    "Artist - Title" or the artist's own channel), not a live/cover/remix version, and (when known)
    the same length. A matching length also lifts a video in the ranking; a very different one
    sinks it. No key needed;
    it uses YouTube's public search page, falling back to `yt-dlp` if that's installed. About a
    second per track.
- **Source icons on each row:** colored = available, faded = missing (click to add), red dashed =
  the linked file wasn't found, **struck through** = Spotify has the track but won't play it here
  (pulled for licensing, not available in your country, removed; hover for the reason). Click a
  struck-through Spotify icon to find a version that does play, paste a link, or open it on Spotify. Clicking a colored icon **plays from that source**; Ctrl/⌘-click
  opens it on the platform instead. The source a track is playing from pulses in its color. The
  source pills under the title filter to *has it* → *missing it* → *all*.

- **Removing a link:** right-click a source icon → *Remove … link* (or *Unlink local file*), or
  right-click tracks → *Remove link ▸* for several at once (with Undo). Removed links are
  remembered: auto-link never suggests them again, and once you've removed a track's YouTube link,
  quiet linking leaves that track alone. Adding the same link back yourself forgets that. This
  includes the Spotify link of a track imported from Spotify.

### Covers

- Each track shows its album cover: Spotify's (fetched along with its length and playability),
  the Bandcamp page's, the local file's (a cover/folder image in its folder, or the art embedded in
  the file), or else the YouTube thumbnail. The player shows it too.
- A playlist's icon (sidebar and header) is a 2×2 grid of the first 4 different album covers in
  it, in playlist order; with fewer, its first cover; with none yet, a generated gradient.
- **Choose cover…** (right-click a track) shows the covers its own links have (Spotify, Bandcamp,
  its music folder, the YouTube video), the ones other tracks of its album or other copies of it
  show, and album covers found on Apple Music, Spotify (with your API key) and Bandcamp (change the
  search words if they're off), or paste an image link. Use it for that track or for every track of
  its album; *Automatic* goes back to the cover Playlister finds by itself, and Undo works. A cover
  you chose is kept in `tracks.csv` (`chosen_cover`) and is never replaced automatically; tracks
  of that album added later get it too.
- A cover already found for another track of the same album (same main artist and album name) is
  used before fetching anything: no Spotify or Bandcamp page just for the cover, no slow read from
  the music share. YouTube-only tracks get their album's cover this way instead of the video
  thumbnail.
- Local covers are read once per album folder (seconds each on a network share), in the background
  or when first shown, and kept in `data/.cache/art/`. That cache isn't in backups: it's rebuilt
  from your files when needed.

### Lengths

- Every track list has a sortable **Length** column, and the playlist header shows the total.
- Missing lengths are filled in once, in the background: from Spotify for tracks with a Spotify
  link (the same small lookup also tells whether Spotify plays it here), and for the rest from the
  local file's tags, the Bandcamp page or YouTube. New links bring their length with them.
  Settings → Library shows the progress.
- Spotify lookups are paced at about 2 a second; if Spotify still says "too many requests", they
  pause (1 minute, doubling up to 30) and the fill carries on afterwards. Lookups that found
  nothing aren't repeated (`data/.cache/fill-tried.json`).

### Queue

Like Spotify's: right-click tracks (or a playlist's ⋯) → **Add to queue**, or **Play next** to
put them right after what's playing; tracks dragged onto the queue panel are queued too. Queued
tracks play first, then the list you started from carries on.

- The **queue button** in the player (with how many are queued) opens the panel: *Now playing*,
  *Next in queue* (drag to reorder, ✕ to remove, *Clear queue*) and *Next from: <playlist>*. Click
  any track there to play it now. Esc closes it.
- **Previous** goes back through what actually played (a queued track you go back from is queued
  again); after a few seconds into a track it restarts it instead.
- Starting a new list keeps your queue; closing the player clears it.

### Playback

- Tracks play from Spotify, YouTube, Bandcamp or a local file, whichever they have, preferring that
  order (the order of the Sources column). Pressing play again on a paused track resumes from the
  source it was using. If a source fails, the next one is tried. *Play from ▸* in a track's menu
  picks one explicitly.
- **Spotify playability** is checked once per link, for the rows you look at (and just before
  playing an unchecked one), and saved in `tracks.csv` (`spotify_status`). Tracks Spotify won't play
  skip it and play from their other sources; the original export link is kept, but you can link
  another version (it stays editable while the original won't play).
- **Spotify** plays in Spotify's embedded player: full tracks if you're logged in to Spotify
  (Premium) in the same browser and it shares that login with the embedded player, short
  previews otherwise (browsers that block third-party cookies, like Brave by default, get
  previews: allow cross-site cookies for `localhost` in Brave's Shields). Use Playlister at
  `localhost`, where that setting lives: opening `127.0.0.1` sends you there (127.0.0.1 is only
  where Spotify's sign-in returns). It has no volume control here.
- **Only previews from Spotify?** (No Premium, or not logged in here.) Spotify's player doesn't say,
  but the length it reports does (half a minute or less for a track that's minutes long), so
  Playlister notices: the track carries on from its YouTube, Bandcamp or local version if it has
  one, those come before Spotify from then on, and opening a playlist looks for YouTube versions of
  tracks that only have Spotify. A track only Spotify has still plays its preview and then moves
  on. Remembered per browser; a Spotify track playing in full switches it back. *Settings →
  Spotify playback* shows which it is and lets you set it yourself.
- **YouTube and Spotify** play in their own small player, bottom right. **Click the cover in the
  player bar** to show or hide it (it keeps playing either way); Spotify's starts hidden, YouTube's
  (a video) starts shown, and your choice is remembered for each.
- **Bandcamp** track links stream directly (only tracks the artist allows to be streamed; album
  links open on Bandcamp instead).
- **Local files**: mp3, m4a/aac, flac, wav, ogg/opus, webm, mp4. Next/previous play through the list
  you started from; media keys work.

## Importing a newer Spotify export

**Settings → Library → Import a newer Spotify export…** (or the All tracks ⋯) reads a fresh
`Playlist1.json` and only **adds**; nothing in Playlister is removed or changed:

- playlists that aren't in Playlister yet are added, with their tracks;
- playlists you have get the tracks they're missing, at the end. Playlists match by the name they
  had in the export, so renaming one in Playlister doesn't break that;
- tracks you **removed** from a playlist (or deleted from your library), and playlists you
  **deleted**, are listed in a separate step, unticked: tick the ones you want back. Playlister
  keeps track of what you removed in `removed.csv`.

A backup is saved before anything changes. (*Start over* is the other way: it replaces everything.)

## Backups and starting over

- To move playlists to Spotify, Apple Music, YouTube Music and others, see
  [Moving playlists to another service](#moving-playlists-to-another-service-tunemymusic).
- **Settings → Download backup** saves a `.zip` of everything, so a backup restored on a fresh
  install (the welcome screen's *Restore a backup*) puts you exactly where you were:
  - the library: `tracks.csv` (with Spotify playability), `playlists.csv`, `playlist_tracks.csv`,
    `folders.csv`
  - `settings.json`: local music folder, how the library was set up, and the Spotify API key
    (untick *Include the Spotify API key* before sharing a backup with someone)
  - unreviewed auto-link matches and remembered search results, the music-folder scan (no rescan
    needed), and this page's own
    layout (sidebar width, open/closed folders, volume)
- **Restore from backup…** loads one. If the backup's local music folder doesn't exist on this
  computer, you're told so; choose it in Settings and your local links work again.
- **Settings → Start over…** erases the library and sets it up again from a new Spotify export
  or empty. You can download a backup first, and can choose to keep local-file and YouTube links
  for tracks that are also in the new export.
- Before any restore or start over, the current library is saved automatically to
  `data/backups/`.

## Moving playlists to another service (TuneMyMusic)

[TuneMyMusic](https://www.tunemymusic.com/) can read a file of playlists and recreate them on
Spotify, Apple Music, YouTube Music, Tidal, Deezer and others.

- **Export:** a playlist's or folder's ⋯ → *Export for TuneMyMusic*, several selected in the
  sidebar → right-click → *Export for TuneMyMusic*, or everything: All tracks ⋯ / Settings →
  *Export for TuneMyMusic*.
- **Import there:** choose **Upload file** as the source, pick the `.csv`, select the playlists you
  want, then the destination service.
- The file is a CSV in the layout of TuneMyMusic's own CSV export, one row per track:
  `Track name, Artist name, Album, Playlist name, Type, ISRC` (ISRC is left empty; TuneMyMusic
  matches by title, artist and album). One file can hold many playlists; two playlists with the same
  name get their folder path added so they stay separate. UTF-8, no byte-order mark.
- TuneMyMusic doesn't document its upload format, so try one small playlist first.

## Where things are stored

Everything lives in `data/` (or `DATA_DIR`). The CSVs are plain files, so hand edits are fine.
The page picks them up when you switch back to the tab.

| File                       | What's in it                                                                      |
| -------------------------- | --------------------------------------------------------------------------------- |
| `tracks.csv`               | `id,title,artist,album,duration,origin,spotify,spotify_status,local,youtube,bandcamp,art,unlinked,added_at` |
| `playlists.csv`            | `id,name,description,folder_id,position,created_at,export_name` (its name in the Spotify export) |
| `playlist_tracks.csv`      | `playlist_id,track_id,added_at`; row order is playlist order                      |
| `folders.csv`              | `id,name,parent_id,position,created_at`                                           |
| `removed.csv`              | `kind,playlist_id,track_id,name,removed_at`: tracks you took out of playlists and playlists you deleted (an import asks before bringing them back) |
| `settings.json`            | Local music folder, how the library was set up, Spotify API key and account sign-in (if added) |
| `backups/`                 | Automatic backups (zip)                                                           |
| `.cache/music-index.json`  | The list of audio files in the local music folder (rebuilt in the background)      |
| `.cache/autolink-review.json`, `.cache/autolink-memory.json` | Auto-link matches waiting for review; remembered search results |
| `.cache/fill-tried.json`   | Length lookups that found nothing (not retried)                                    |
| `.cache/art/`              | Local files' covers, one per album folder                                        |
| `.cache/spotify-pages.json` | Spotify artist/album pages looked up for the clickable names                     |

- `unlinked` lists links you removed (`youtube:<id> local:<path> …`), which auto-link won't suggest
  again.
- `spotify_status` is blank (not checked yet), `ok`, or why Spotify won't play the link here
  (`COUNTRY_RESTRICTED`, `NOT_FOUND`, …). `art` is a cover image URL from Spotify or Bandcamp.
- `origin` is how a track got here: `spotify` (the export; details locked), `local`, `youtube`,
  `bandcamp`, `spotify_link` or `manual`.
- Folders and playlists that share a parent are ordered together by `position`.
- `local` is relative to the local music folder (`Artist/Album/01 - Song.flac`), so you can move the
  folder and just update the setting. Absolute, `~/…` and `file://` paths work too.
- Adding a `soundcloud`, `apple_music`, `tidal`, `deezer` or `youtube_music` column to `tracks.csv`
  gives that platform its own icon and field.

**Network music folders:** scanning a big folder on a network share takes a while (about 40 s
for 21k files over SMB). The scan runs in the background and is saved: a restart within 10
minutes of the last scan reuses it, "is this file there?" checks are answered from it, and it reads
only 3 folders at a time. (Node does file work on 4 threads; more parallel reads barely speed up a
network scan but leave everything else, like loading the library, waiting behind them.) Reading a
local file's tags over a share takes seconds, so lengths come from Spotify where possible.

## Spotify API

**Optional.** Spotify playback, imports, covers, lengths and "won't play here" checks work without
it. A free Spotify developer app (its *Client ID* and *Client secret*) adds:

- **Search Spotify** without leaving the page (*Add track → Search Spotify…*, a track's *Find on
  Spotify…*, or the *Find* button next to its Spotify link), with a preview player;
- **Auto-link Spotify** for a whole playlist or your library at once (you review the matches);
- **Add what you're playing** on Spotify, once you also connect your account (below).

The welcome screen offers it (*Set up Spotify…*), it's in **Settings → Spotify API**, and
Playlister asks the first time you use one of these, with these steps:

1. Open the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) and log in with
   your Spotify account (free accounts work). Accept the developer terms the first time.
2. **Create app**: any name and description; **Redirect URI** `http://127.0.0.1:5173/` (press
   *Add*; it's where Spotify sends you back if you connect your account, below); tick **Web API**;
   agree and **Save**.
3. In the app's **Settings**, copy the **Client ID**, then **View client secret** and copy the
   **Client secret**.
4. Paste both into Playlister and press **Connect**. They're checked with Spotify right away.

They're only used for catalog search (client-credentials flow, no access to your account), are
stored in `data/settings.json` on this computer, never sent to the page, and included in backups
unless you untick that.
You can put them in `.env` instead (`SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`).

### Your Spotify account

To have *Add track* offer the song you're playing on Spotify, connect your account too: right after
you save the key, or *Add track → Add what you're playing on Spotify…*, or **Settings → Spotify API
→ Connect your Spotify account**. (The key alone isn't enough: it can't see your account.) Spotify's own page asks you to allow it (Playlister
asks only to see what you're playing and played recently), then sends you back to
`http://127.0.0.1:<port>/`, which must be a Redirect URI in your Spotify app (step 2). The sign-in
is kept in `data/settings.json` (left out of backups along with the API key when you untick that);
*Disconnect* removes it. While your Spotify app is in development mode, Spotify only lets accounts
listed under its *User Management* sign in; your own usually is.

## Configuration

Optional defaults in `.env` (copy `.env.example`); the local music folder set in the app wins.

```sh
MUSIC_DIR=/mnt/media/music   # folder with your Artist/Album folders
DATA_DIR=data                # where the library lives
SPOTIFY_CLIENT_ID=…          # optional, for Spotify auto-link (or set it in Settings)
SPOTIFY_CLIENT_SECRET=…
```

## Project layout

```
server/            Node side
  db.js            the CSV tables (atomic, serialized writes)
  library.js       setup/import, tracks, playlists, folders, backups, auto-link, YouTube job
  spotify.js       reads Playlist1.json
  links.js         details from Spotify / Bandcamp / YouTube links, Bandcamp streams, Spotify playability
  spotifyapi.js    Spotify Web API search + match scoring (Spotify auto-link)
  spotifyuser.js   your Spotify account (sign-in, what you're playing / played last)
  files.js         music folder: browse, index, tags, suggestions, auto-link, dropped files
  youtube.js       search, best-match picking, link details
  bandcamp.js      Bandcamp search + best-match picking (the in-page Find on Bandcamp window)
  art.js           local files' cover art (folder image or embedded), cached per album folder;
                   served at /api/art/<folder key>, one URL per album
  api.js           /api/* routes + range-request audio streaming
  plugin.js        mounts the API in `vite` and `vite preview`
src/               Svelte app
  lib/             state (store, selection, drag, undo, player, jobs, quiet linking, Spotify checks, ui),
                   API client, actions
  components/      Welcome, Sidebar, Hero, TrackList/TrackRow, SelectionBar, Player, dialogs,
                   file picker, menus
```

## Security

The server listens on localhost only and has no authentication. The folder picker can list any
folder your user can read, so don't expose it on a network (`--host`) unless you trust that
network. API requests need a custom header that other websites can't send, and audio streaming
only serves files your tracks point to (audio/video types only). *Auto-link Spotify* sends artists
and titles to the Spotify Web API with your app's credentials. *Auto-link YouTube* and the
YouTube search window send artists and titles to YouTube; pasted links are looked up on Spotify,
YouTube or Bandcamp; *Choose cover…* sends the artist and album to Apple Music's search (iTunes),
Spotify and Bandcamp, only when you open it; playing from Spotify/YouTube loads their embedded
players, and Bandcamp streams come straight from Bandcamp.
