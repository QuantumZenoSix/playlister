# Your data and privacy

Playlister has no account and no server of its own: your library is a handful of files on your
computer, and the app runs on your computer. This page says where everything is, what it looks
like, and exactly what Playlister sends to other services.

- [Where everything is stored](#where-everything-is-stored)
- [The CSV files](#the-csv-files)
- [Backups](#backups)
- [What leaves your computer](#what-leaves-your-computer)
- [Security](#security)
- [Configuration](#configuration)

## Where everything is stored

Everything lives in `data/` (or wherever `DATA_DIR` points).

| File | What's in it |
| --- | --- |
| `tracks.csv` | Every track and its links |
| `playlists.csv` | Playlists |
| `playlist_tracks.csv` | Which tracks are in which playlist; row order is playlist order |
| `folders.csv` | Sidebar folders |
| `removed.csv` | Tracks you took out of playlists and playlists you deleted (a newer Spotify import asks before bringing them back) |
| `inbox.csv` | Each track seen in your Spotify playlist named *Playlister* (by Spotify ID, with its title, artist and album) and what became of it: put into a playlist (which), already in one, left out, or still to do. See [the inbox](user-guide.md#home-and-the-inbox) |
| `plays.csv` | What you've listened to in Playlister, for [Stats](user-guide.md#stats): one row per play (when, for how long, from which source, the track's title, artist and album, and the playlist it played from). Also your Spotify listening history, if you [added it](user-guide.md#adding-your-spotify-listening-history): only when, for how long, and the title, artist and album; Spotify's file also has IP addresses, countries and devices, which are never read into it. Kept through *Start over*; delete the file to clear your history |
| `settings.json` | Local music folder, how the library was set up, the Spotify API key and account sign-in (if added), the playlists the inbox never suggests |
| `backups/` | Automatic backups (zip), made before any import, restore or start over |
| `local-copies/` | Copies of the files your tracks use, when the music folder is on a network share (see [Sources and playback](sources-and-playback.md#local-files)); not in backups, they're made again |
| `.cache/music-index.json` | The list of audio files in your local music folder (rebuilt in the background) |
| `.cache/autolink-review.json` | Auto-link matches waiting for review |
| `.cache/autolink-memory.json` | Remembered search results (30 days) |
| `.cache/fill-tried.json` | Length and cover lookups that found nothing (not retried) |
| `.cache/limits.json` | Waits a service asked for that outlast a restart |
| `.cache/art/` | Local files' covers, one per album folder |
| `.cache/spotify-inbox.json` | Where the inbox playlist is on Spotify and when it was last read |
| `.cache/artist-genres.json` | Artists' genres from Deezer, for the inbox's suggestions (asked again after four months) |
| `.cache/artist-art/` | Artists' pictures (`artist.jpg`, or downloaded from Spotify or Deezer), and which artists have none (asked again after 30 days) |
| `.cache/spotify-pages.json` | Spotify artist/album pages looked up for the clickable names |

A few things live in the browser instead (per browser, not in backups unless noted): the sidebar's
width and whether it's hidden, open folders, volume, which embedded players are shown, and whether
Spotify gives full tracks or previews there.

## The CSV files

They're plain CSV, so **hand edits are fine**: the page picks them up when you switch back to its
tab. Make a backup first if you're doing something big.

| File | Columns |
| --- | --- |
| `tracks.csv` | `id, title, artist, album, duration, origin, spotify, spotify_status, local, youtube, youtube_status, bandcamp, art, chosen_cover, unlinked, added_at` |
| `playlists.csv` | `id, name, description, folder_id, position, created_at, export_name` |
| `playlist_tracks.csv` | `playlist_id, track_id, added_at` |
| `folders.csv` | `id, name, parent_id, position, created_at` |
| `removed.csv` | `kind, playlist_id, track_id, name, removed_at` |

About `tracks.csv`:

- `origin` is how a track got here: `spotify` (the export; title/artist/album locked), `local`,
  `youtube`, `bandcamp`, `spotify_link` or `manual`.
- `duration` is in seconds.
- `local` is relative to your local music folder (`Artist/Album/01 - Song.flac`), so you can move
  the folder and just update the setting. Absolute, `~/…` and `file://` paths work too.
- `spotify_status` is blank (not checked yet), `ok`, or why Spotify won't play the link here
  (`COUNTRY_RESTRICTED`, `NOT_FOUND`, …).
- `youtube_status` is the same for the YouTube link: blank, `ok`, `NOT_EMBEDDABLE` (its owner
  doesn't allow playing it on other sites) or `NOT_FOUND` (removed or private).
- `art` is the cover image found for the track (Spotify or Bandcamp); `chosen_cover` is one you
  picked with *Choose cover…*, which is shown instead.
- `unlinked` lists links you removed (`youtube:<id> local:<path> …`), which auto-link and quiet
  linking won't suggest again.
- Extra columns are kept. A `soundcloud`, `apple_music`, `tidal`, `deezer` or `youtube_music`
  column gives that platform its own icon and field.

In `playlists.csv`, `export_name` is the playlist's name in the Spotify export (so a newer import
still finds it after you rename it). Folders and playlists that share a parent are ordered together
by `position`.

## Backups

**Settings → Download backup** saves a `.zip` with:

- the library: `tracks.csv`, `playlists.csv`, `playlist_tracks.csv`, `folders.csv`, `removed.csv`;
- your play history, `plays.csv` (restoring a backup adds its plays to yours: none are lost);
- the inbox's record, `inbox.csv` (which tracks from your Spotify *Playlister* playlist were handled, and how);
- `settings.json`: the local music folder, how the library was set up, and the Spotify API key and
  account sign-in (untick *Include the Spotify API key* before sharing a backup with anyone);
- unreviewed auto-link matches, remembered search results and the music-folder scan;
- the page's own layout (sidebar width, open folders, volume).

The cover cache isn't included: it's rebuilt from your files when needed. Restoring a backup (on the
welcome screen, or **Settings → Restore from backup…**) saves the current library to `backups/`
first.

## What leaves your computer

Playlister sends nothing anywhere on its own: no analytics, no tracking, no account. It only talks
to a service when a feature needs it, and only sends what that feature needs:

| Service | When | What's sent |
| --- | --- | --- |
| **Spotify** (open.spotify.com, and its image server) | Playing a Spotify track; checking whether Spotify plays a link, its length and cover; filling in an album; opening an artist or album name; an artist's picture (once per artist) | The Spotify track ID; the artist's Spotify ID |
| **Spotify Web API** (api.spotify.com, accounts.spotify.com) | Only with your API key: searching Spotify, *Auto-link Spotify*, cover search; with your account connected: *Add what you're playing*, and reading your playlist named *Playlister* (the inbox) | Search words (artist, title, album); your app's key; your account's sign-in |
| **YouTube** (youtube.com, youtube-nocookie.com) | Playing a YouTube track; searching YouTube (the Find window, quiet linking, *Auto-link YouTube*); looking up a video's length or a pasted link; checking whether a linked video may play outside YouTube | Search words (artist and title); the video ID |
| **`yt-dlp`** (if installed) | When YouTube's search page doesn't answer | The same search words, to YouTube |
| **Bandcamp** | Playing a Bandcamp track; searching Bandcamp; reading a pasted link or a track's page | Search words; the Bandcamp link |
| **Apple Music** (itunes.apple.com) | Only when you open *Choose cover…* | The artist and album name |
| **Deezer** (api.deezer.com, and its image server) | An artist's picture, once per artist, when they have no `artist.jpg` and no Spotify picture; artists' genres, once per artist, when the inbox needs them to suggest a playlist | The artist's name and one of their track titles |
| **Cover images** | Showing covers | Your browser loads them from Spotify's, Bandcamp's, YouTube's or Apple's image servers, or from a link you pasted. (Artist pictures are downloaded by Playlister once and shown from this computer.) |

Your music files, your local file paths, your playlists as a whole and the CSV files are never
sent anywhere. TuneMyMusic only gets a file if you upload one yourself.

The embedded Spotify and YouTube players are those services' own players, so they follow those
services' own privacy policies (YouTube's is loaded in its privacy-enhanced "nocookie" mode).

## Security

- The server listens on this computer only (`127.0.0.1`) and has **no authentication**. The folder
  picker can list any folder your user can read, so don't expose it on a network (`--host`) unless
  you trust that network.
- API requests need a custom header that other websites can't send.
- Audio streaming only serves files your tracks point to, and only audio/video types.
- The Spotify client secret and account sign-in stay on the server: they're never sent to the page.

## Configuration

Optional defaults go in `.env` (copy `.env.example`). The local music folder set in the app wins
over `MUSIC_DIR`.

```sh
MUSIC_DIR=/mnt/media/music   # folder with your Artist/Album folders
DATA_DIR=data                # where the library lives
SPOTIFY_CLIENT_ID=…          # optional, for searching Spotify (or set it in Settings)
SPOTIFY_CLIENT_SECRET=…
```
