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
| `settings.json` | Local music folder, how the library was set up, the Spotify API key and account sign-in (if added), the playlists the inbox never suggests, the order sources play in (if you changed it) |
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

A few things live in the browser instead, each browser its own: the sidebar's width and whether
it's hidden, open folders, volume, which embedded players are shown, whether Spotify gives full
tracks or previews there (and whether Spotify plays through your account there), the length or time
left by the seek bar, what was playing (the track,
how far in, the list it played from and the queue), so a reload brings the player back, and the
waveforms of local files you've played (measured in the browser, for the seek bar). A backup
downloaded in a browser takes that browser's along (see [Backups](#backups)).

## The CSV files

They're plain CSV, so **hand edits are fine**: the page picks them up when you switch back to its
tab. Make a backup first if you're doing something big.

| File | Columns |
| --- | --- |
| `tracks.csv` | `id, title, artist, album, duration, origin, spotify, spotify_status, local, youtube, youtube_status, bandcamp, soundcloud, soundcloud_status, art, chosen_cover, unlinked, added_at` |
| `playlists.csv` | `id, name, description, folder_id, position, created_at, export_name` |
| `playlist_tracks.csv` | `playlist_id, track_id, added_at` |
| `folders.csv` | `id, name, parent_id, position, created_at` |
| `removed.csv` | `kind, playlist_id, track_id, name, removed_at` |

About `tracks.csv`:

- `origin` is how a track got here: `spotify` (the export; title/artist/album locked), `local`,
  `youtube`, `bandcamp`, `soundcloud`, `spotify_link` or `manual`.
- `duration` is in seconds.
- `local` is relative to your local music folder (`Artist/Album/01 - Song.flac`), so you can move
  the folder and just update the setting. Absolute, `~/…` and `file://` paths work too.
- `spotify_status` is blank (not checked yet), `ok`, or why Spotify won't play the link here
  (`COUNTRY_RESTRICTED`, `NOT_FOUND`, …).
- `youtube_status` is the same for the YouTube link: blank, `ok`, `NOT_EMBEDDABLE` (its owner
  doesn't allow playing it on other sites) or `NOT_FOUND` (removed or private).
- `soundcloud` is a SoundCloud track's page (`https://soundcloud.com/artist/track`), and
  `soundcloud_status` the same as `youtube_status`, for it. (Before SoundCloud was a source, a
  `soundcloud` column you added by hand was a link only; its links now play.)
- `art` is the cover image found for the track (Spotify, Bandcamp or SoundCloud); `chosen_cover` is one you
  picked with *Choose cover…*, which is shown instead.
- `unlinked` lists links you removed (`youtube:<id> local:<path> …`), which auto-link and quiet
  linking won't suggest again.
- Extra columns are kept. An `apple_music`, `tidal`, `deezer` or `youtube_music` column gives that
  platform its own icon and field.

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
- what the browser you download it in keeps for itself (above): its layout, volume and other
  preferences, what was playing, and the waveforms it measured. Restoring the backup in a browser
  puts them back there.

The cover cache isn't included: it's rebuilt from your files when needed. Restoring a backup (on the
welcome screen, or **Settings → Restore from backup…**) saves the current library to `backups/`
first.

## What leaves your computer

Playlister sends nothing anywhere on its own: no analytics, no tracking, no account. It only talks
to a service when a feature needs it, and only sends what that feature needs:

| Service | When | What's sent |
| --- | --- | --- |
| **Spotify** (open.spotify.com, and its image server) | Playing a Spotify track; checking whether Spotify plays a link, its length and cover; filling in an album; opening an artist or album name; an artist's picture (once per artist) | The Spotify track ID; the artist's Spotify ID |
| **Spotify's player** (sdk.scdn.co, and Spotify's streaming servers) | With your account connected with permission to play: the page is a Spotify player of its own, from when it opens (full tracks) | What Spotify's own players send: a short-lived access token for your account, the tracks played |
| **Spotify Web API** (api.spotify.com, accounts.spotify.com) | Only with your API key: searching Spotify, *Auto-link Spotify*, cover search; with your account connected: *Add what you're playing*, reading your playlist named *Playlister* (the inbox), and starting each Spotify track on the page's player | Search words (artist, title, album); the Spotify track ID; your app's key; your account's sign-in |
| **YouTube** (youtube.com, youtube-nocookie.com) | Playing a YouTube track; searching YouTube (the Find window, quiet linking, *Auto-link YouTube*); looking up a video's length or a pasted link; checking whether a linked video may play outside YouTube | Search words (artist and title); the video ID |
| **`yt-dlp`** (if installed) | When YouTube's search page doesn't answer | The same search words, to YouTube |
| **Bandcamp** | Playing a Bandcamp track; searching Bandcamp; reading a pasted link or a track's page | Search words; the Bandcamp link |
| **SoundCloud** (soundcloud.com's oEmbed, the page sites use to embed it) | Reading a pasted link; checking whether a linked track may play outside SoundCloud (once, in the background), and its artwork; following a share link (`on.soundcloud.com`) to its track | The SoundCloud link |
| **SoundCloud's player** (w.soundcloud.com, and SoundCloud's servers) | Playing a SoundCloud track; reading a set's tracks when you add one | What SoundCloud's own embedded player sends: the track or set played (and SoundCloud's cookies in this browser, if you use SoundCloud here) |
| **Apple Music** (itunes.apple.com) | Only when you open *Choose cover…* | The artist and album name |
| **Deezer** (api.deezer.com, and its image server) | An artist's picture, once per artist, when they have no `artist.jpg` and no Spotify picture; artists' genres, once per artist, when the inbox needs them to suggest a playlist | The artist's name and one of their track titles |
| **Cover images** | Showing covers | Your browser loads them from Spotify's, Bandcamp's, SoundCloud's, YouTube's or Apple's image servers, or from a link you pasted. (Artist pictures are downloaded by Playlister once and shown from this computer.) |

Your music files, your local file paths, your playlists as a whole and the CSV files are never
sent anywhere. TuneMyMusic only gets a file if you upload one yourself.

The embedded Spotify and YouTube players are those services' own players, so they follow those
services' own privacy policies (YouTube's is loaded in its privacy-enhanced "nocookie" mode).

## Security

- **Who can use it.** Out of the box, the server listens on this computer only (`127.0.0.1`), and
  even when it listens further (`HOST=0.0.0.0`, a container), it answers only this computer, and
  nothing passed on by a proxy (even one on this computer, such as `tailscale serve`: it's told
  apart by the headers it adds, or the name it was asked for), until it has a **password**. With one, everyone signs in: on this
  computer too. Set it in **Settings → Password**, or with `PLAYLISTER_PASSWORD` (which then can't
  be changed in Settings). `PLAYLISTER_OPEN=1` lets every address in without a password: only for
  a network you fully trust, since the folder picker can list any folder the server can read.
- **The password** is kept in `settings.json` as a scrypt hash, never as itself. Signing in sets a
  session cookie (HttpOnly, 30 days), signed with a key in `.cache/session-key`; changing or
  removing the password signs every other device out. Wrong passwords are slowed down, and after
  10 in 15 minutes from one address, refused for a while. Forgot it? Remove `password` from
  `settings.json` (or change `PLAYLISTER_PASSWORD`) and restart. A backup without the Spotify key
  leaves the password out too, and restoring a backup never changes the password.
- **On the internet,** put it behind HTTPS (a reverse proxy such as Caddy), or keep it on a private
  network like Tailscale: a password sent over plain HTTP can be read along the way.
- API requests need a custom header that other websites can't send. Names other than IP
  addresses that you open it by go in `ALLOWED_HOSTS` (Vite refuses names it doesn't know, which
  stops other websites from reaching it through DNS tricks).
- The dev server (`npm run dev`) never serves the data folder or `.env` files.
- Audio streaming only serves files your tracks point to, and only audio/video types.
- The Spotify client secret and account sign-in stay on the server: they're never sent to the page.
  To play full tracks through your account, the page gets short-lived access tokens (an hour at
  most) for Spotify's player, and only after you've signed in to Playlister.

## Configuration

Optional defaults go in `.env` (copy `.env.example`). The local music folder set in the app wins
over `MUSIC_DIR`, and a Spotify key saved in Settings over `SPOTIFY_CLIENT_ID` / `_SECRET`.
Playlister serves on port 4173 however it runs (`npm run dev`, `npm start`, Docker): Vite's
default for serving the built app.

```sh
MUSIC_DIR=/mnt/media/music   # folder with your Artist/Album folders
DATA_DIR=data                # where the library lives
SPOTIFY_CLIENT_ID=…          # optional, for searching Spotify (or set it in Settings)
SPOTIFY_CLIENT_SECRET=…
PLAYLISTER_PASSWORD=…        # everyone signs in with it (or set one in Settings → Password)
HOST=0.0.0.0                 # listen on the network too (default: this computer only)
ALLOWED_HOSTS=nas.tail1234.ts.net,nas   # names you'll open it by, besides IP addresses (one line)
PLAYLISTER_OPEN=1            # no password, every address may use it (a network you trust)
```

To run it on a server (Docker, or as a service), see [Running Playlister in Docker](docker.md).
