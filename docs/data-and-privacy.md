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

Everything lives in `data/` (or wherever `DATA_DIR` points), organized by what it is: at the top,
what you've made (all of it in a [backup](#backups)); in `backups/`, automatic backups; in
`local-copies/` and `.cache/`, what Playlister makes again by itself.

| File | What's in it | In a backup? |
| --- | --- | --- |
| `tracks.csv` | Every track and its links | Yes |
| `playlists.csv` | Playlists | Yes |
| `playlist_tracks.csv` | Which tracks are in which playlist; row order is playlist order | Yes |
| `folders.csv` | Sidebar folders | Yes |
| `removed.csv` | Tracks you took out of playlists and playlists you deleted (a newer Spotify import asks before bringing them back) | Yes |
| `inbox.csv` | Each track seen in your Spotify playlist named *Playlister* (by Spotify ID, with its title, artist and album) and what became of it: put into a playlist (which), already in one, left out, or still to do. See [the inbox](user-guide.md#home-and-the-inbox) | Yes |
| `spotify-sync.json` | [Spotify Sync](spotify-sync.md): whether it's on (all playlists or chosen ones, and what happens to ones deleted on Spotify), the Spotify account it syncs with (its id), the playlists it syncs, each with its Spotify playlist and the tracks as last synced (what tells a track removed on one side from one added on the other), new Spotify playlists offered, the names of your Spotify playlists (so none is made twice), and a pause and its reason | Yes |
| `shares.json` | The playlists you [shared](sharing.md) as web pages: where each page is, when it was shared and last updated, whether it follows its playlist, and the covers put next to it | Yes |
| `link-health.csv` | Links that stopped working (see [Links that stop working](sources-and-playback.md#links-that-stop-working)): the track, the source, the link, what was wrong, when it was found and last checked, and what replaced it (and how), or when you took it off Home's list | Yes |
| `plays.csv` | What you've listened to in Playlister, for [Stats](user-guide.md#stats): one row per play (when, for how long, from which source, the track's title, artist and album, and the playlist it played from). Also your Spotify listening history, if you [added it](user-guide.md#adding-your-spotify-listening-history): only when, for how long, and the title, artist and album; Spotify's file also has IP addresses, countries and devices, which are never read into it. Kept through *Start over*; delete the file to clear your history | Yes |
| `settings.json` | Local music folder, how the library was set up, copies on this computer, the order sources play in (if you changed it), whether tracks get backup YouTube links, the playlists the inbox never suggests, where [shared playlists](sharing.md) go; the credentials: the Spotify API key, your Spotify account's sign-in and the key to that storage; a password set in Settings | Yes (the credentials if you tick *Include credentials*; never the password) |
| `backups/` | Automatic backups (zip), made before any import, restore or start over | No: they're backups |
| `local-copies/` | Copies of the audio files your tracks use, when the music folder is on a network share (see [Sources and playback](sources-and-playback.md#local-files)) | No: copied again |
| `.cache/autolink-review.json` | Auto-link matches waiting for review | Yes |
| `.cache/autolink-memory.json` | Remembered search results (30 days) | Yes |
| `.cache/music-index.json` | The list of audio files in your local music folder, for the last few folders used (so switching between running in Docker, with the music at `/music`, and without, doesn't rescan); rebuilt in the background | Yes (saves rescanning a big or network folder, at the same path) |
| `.cache/fill-tried.json` | Length and cover lookups that found nothing (not retried) | Yes |
| `.cache/link-checks.json` | When each link was last checked, and whether it played (so it isn't checked again too soon), and replacements still to be looked for | Yes |
| `.cache/backup-links.json` | Backup YouTube links: which tracks were looked at (and what came of it), the links it added (so *Remove the ones it added* knows them), and the ones you took off (not added again) | Yes |
| `.cache/limits.json` | Waits a service asked for that outlast a restart | Yes, taken back only when you restore on the computer the backup was made on |
| `.cache/art/` | Local files' covers, one per album folder | Yes, with artists' pictures, up to 100 MB together (more: read again from your files) |
| `.cache/spotify-inbox.json` | Where the inbox playlist is on Spotify and when it was last read | No: found again |
| `.cache/artist-genres.json` | Artists' genres from Deezer, for the inbox's suggestions (asked again after four months) | Yes |
| `.cache/artist-art/` | Artists' pictures (`artist.jpg`, or downloaded from Spotify or Deezer), and which artists have none (asked again after 30 days) | Yes, with local covers, up to 100 MB together (more: fetched again) |
| `.cache/spotify-pages.json` | Spotify artist/album pages looked up for the clickable names | Yes |
| `.cache/session-key` | The secret this install signs sign-in cookies with (made when it first runs; a new one signs everyone out) | No: each install has its own |

Two things aren't in `data/` at all: **your music files** (your music folder; `data/` keeps paths
relative to it), and **the server's own setup**, `.env` next to `compose.yaml`: its password
(`PLAYLISTER_PASSWORD`), the names it answers to (`ALLOWED_HOSTS`), where Docker finds your music
(`DOCKER_MUSIC_DIR`). See [A home lab with Tailscale](docker.md#a-home-lab-with-tailscale) for an example.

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
| `tracks.csv` | `id, title, artist, album, duration, origin, spotify, spotify_status, local, youtube, youtube_status, bandcamp, bandcamp_status, soundcloud, soundcloud_status, art, chosen_cover, unlinked, added_at` |
| `link-health.csv` | `id, track_id, source, link, problem, found_at, checked_at, replacement, replaced_at, how, cleared_at` |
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
- `bandcamp_status` is the same for the Bandcamp link: blank, `ok`, `NOT_FOUND` (the page is gone)
  or `NO_STREAM` (the artist no longer lets it stream).
- `soundcloud` is a SoundCloud track's page (`https://soundcloud.com/artist/track`), and
  `soundcloud_status` the same as `youtube_status`, for it. (Before SoundCloud was a source, a
  `soundcloud` column you added by hand was a link only; its links now play.)
- `art` is the cover image found for the track (Spotify, Bandcamp or SoundCloud); `chosen_cover` is one you
  picked with *Choose cover…*, which is shown instead.
- `unlinked` lists links you removed (`youtube:<id> local:<path> …`), which auto-link and quiet
  linking won't suggest again.
- Extra columns are kept. An `apple_music`, `tidal`, `deezer` or `youtube_music` column gives that
  platform its own icon and field.

In `link-health.csv`, `how` says how a link that stopped working was put right: `copy` (another
copy of the song had one), `search` (found searching that service), `folder` (the file, elsewhere in
the music folder), `you` (you linked another, or removed it) or `back` (it plays again); blank while
it hasn't been. `problem` is the service's reason, as in the `…_status` columns (`MISSING` for a
file).

In `playlists.csv`, `export_name` is the playlist's name in the Spotify export (so a newer import
still finds it after you rename it). Folders and playlists that share a parent are ordered together
by `position`.

## Backups

**Settings → Download backup** saves a `.zip` of everything you've set up, so restoring it puts you
right back where you were, on this computer or on a fresh install (once its server is set up: see
[Running Playlister in Docker](docker.md)):

- the library: `tracks.csv`, `playlists.csv`, `playlist_tracks.csv`, `folders.csv`, `removed.csv`;
- your play history, `plays.csv` (restoring a backup adds its plays to yours: none are lost);
- the inbox's record, `inbox.csv` (which tracks from your Spotify *Playlister* playlist were handled, and how);
- the links that stopped working, `link-health.csv` (Home's *Broken links*), and what's being done
  about them (a replacement still to be looked for is looked for again after a restore);
- the backup YouTube links' record, `backup-links.json`: the links Playlister added (so *Remove the
  ones it added* still knows them after a restore) and the tracks you took them off (not added
  again);
- `settings.json`, every setting: the local music folder, the order sources play in, copies on this
  computer, the playlists the inbox skips, where shared playlists go; and, if **Include
  credentials** is on (it is at first), the Spotify API key, your Spotify account's sign-in and
  the key to where shared playlists go. Turn it off before sharing a backup with anyone. (Never the
  password: who may sign in belongs to the install where it's set);
- the playlists you [shared](sharing.md) (`shares.json`), so a restored library keeps their pages
  up to date;
- [Spotify Sync](spotify-sync.md)'s state (`spotify-sync.json`), so a restored library carries on
  syncing the same playlists (a big difference from what Spotify has now waits for your OK);
- unreviewed auto-link matches, remembered search results and the music-folder scan;
- what took fetching, so a restored library needn't fetch it all again: artists' genres, Spotify's
  pages behind the clickable names, when each link was last checked, lookups that found nothing,
  and local files' covers with artists' pictures (left out past 100 MB together, then fetched
  again);
- the waits services had asked for (`limits.json`): when Spotify, YouTube or Bandcamp tell Playlister
  to slow down, it holds off a while, and asking again too soon earns a longer wait. They belong to
  the computer's internet connection, so a restore takes them back only when you say it's the
  computer the backup was made on;
- what the browser you download it in keeps for itself (above): its layout, volume, which players
  show and the other preferences, what was playing, and the waveforms it measured.

**Restoring** (the welcome screen's *Restore a backup*, or **Settings → Restore from backup…**)
asks what to restore:

- **Everything** (below);
- **Only settings and what Playlister had fetched**: no tracks or playlists (the library here stays
  as it is, or, on a fresh install, still to be set up). Your settings and this browser's
  preferences, as below, with the covers, artists' pictures, genres, lookups, remembered searches
  and the music-folder scan: then setting up from a Spotify export or Spotify Sync asks the
  services far less. Not the plays, the inbox, broken links, shared pages, Spotify Sync or
  auto-link matches: they go with a library;

and whether it's **the computer the backup was made on** (then the waits services asked for come
back too). It saves what's there now to `backups/` first; then, restoring everything:

- the library, the inbox, the auto-link matches and the scan become the backup's;
- every setting becomes the backup's, including ones you changed since (a zip without
  `settings.json` leaves them as they are); except that the Spotify key and sign-in stay as they are
  when the backup has none (an older backup with only the sign-in keeps this install's key for it),
  so does the key to where shared playlists go, and the password: a restore never changes who may
  sign in;
- the shared playlists are the backup's, and those shared here since it was made stay listed (their
  pages are online: still yours to update or take down);
- the browser you restore in gets the backup's preferences;
- the music folder is the backup's. If it isn't on this computer: in Docker, your music
  (`DOCKER_MUSIC_DIR`) plays instead (the setting stays as it was); otherwise you're told, and can
  choose it in Settings. Local links are relative to the music folder, so they carry over.

Not in a backup: what Playlister makes again by itself (the table above), your music files, and
`.env`.

## What leaves your computer

Playlister sends nothing anywhere on its own: no analytics, no tracking, no account. It only talks
to a service when a feature needs it, and only sends what that feature needs. Some of that runs in
the background: filling in lengths and covers, and [checking links](sources-and-playback.md#links-that-stop-working)
(a few tracks every half hour, each link at most once a day), which asks the same services about
the same links, with the same small requests, as the rows below; and, if you turn them on,
[backup YouTube links](sources-and-playback.md#backup-youtube-links-if-you-turn-them-on) (one
YouTube search every half hour):

| Service | When | What's sent |
| --- | --- | --- |
| **Spotify** (open.spotify.com, and its image server) | Playing a Spotify track; checking whether Spotify plays a link (when it's added, when it doesn't play, and now and then: see [Links that stop working](sources-and-playback.md#links-that-stop-working)), its length and cover; filling in an album; opening an artist or album on Spotify (the *Spotify* link on their page in Playlister, or in *About this track*); an artist's picture (once per artist) | The Spotify track ID; the artist's Spotify ID |
| **Spotify's player** (sdk.scdn.co, and Spotify's streaming servers) | With your account connected with permission to play: the page is a Spotify player of its own, from when it opens (full tracks) | What Spotify's own players send: a short-lived access token for your account, the tracks played |
| **Spotify Web API** (api.spotify.com, accounts.spotify.com) | Only with your API key: searching Spotify, *Auto-link Spotify*, cover search, *Other versions*, a link for a shared playlist's track that isn't online; with your account connected: *Add what you're playing*, reading your playlist named *Playlister* (the inbox), starting each Spotify track on the page's player, and [Spotify Sync](spotify-sync.md) if it's on (your list of playlists every five minutes, and the synced ones' tracks, names and descriptions, read and changed) | Search words (artist, title, album); the Spotify track ID; your app's key; your account's sign-in; with Spotify Sync, the synced playlists' tracks (Spotify ids), names and descriptions |
| **YouTube** (youtube.com, youtube-nocookie.com) | Playing a YouTube track; searching YouTube (the Find window, quiet linking, *Auto-link YouTube*, a replacement for a video that stopped working, backup links if you turn them on, *Other versions*: four searches, a link for a shared playlist's track that isn't online); looking up a video's length or a pasted link; checking whether a linked video may play outside YouTube | Search words (artist and title); the video ID |
| **`yt-dlp`** (if installed) | When YouTube's search page doesn't answer | The same search words, to YouTube |
| **Bandcamp** | Playing a Bandcamp track; searching Bandcamp (including for a replacement for a link that stopped working, *Other versions*, and a link for a shared playlist's track that isn't online); reading a pasted link or a track's page, and checking it still plays | Search words; the Bandcamp link |
| **SoundCloud** (soundcloud.com's oEmbed, the page sites use to embed it) | Reading a pasted link; checking whether a linked track may play outside SoundCloud (in the background, and when it doesn't play), and its artwork; following a share link (`on.soundcloud.com`) to its track | The SoundCloud link |
| **SoundCloud's player** (w.soundcloud.com, and SoundCloud's servers) | Playing a SoundCloud track; reading a set's tracks when you add one | What SoundCloud's own embedded player sends: the track or set played (and SoundCloud's cookies in this browser, if you use SoundCloud here) |
| **Apple Music** (itunes.apple.com) | Only when you open *Choose cover…* | The artist and album name |
| **Deezer** (api.deezer.com, and its image server) | An artist's picture, once per artist, when they have no `artist.jpg` and no Spotify picture; artists' genres, once per artist, when the inbox needs them to suggest a playlist | The artist's name and one of their track titles |
| **Your storage** (the bucket you set up for [sharing playlists](sharing.md)) | Sharing a playlist, updating its page (sent only when what it shows changed, once your library has been still for a minute), stopping sharing it; saving or checking the storage settings (a small test file, put, opened and deleted) | The page: the playlist's name and description, and each track's title, artist, album, length and working links; the covers of local files' albums. Each request is signed with your key |
| **Cover images** | Showing covers | Your browser loads them from Spotify's, Bandcamp's, SoundCloud's, YouTube's or Apple's image servers, or from a link you pasted. (Artist pictures are downloaded by Playlister once and shown from this computer.) |

The page's own files, its font (Inter) included, come from Playlister itself, not from a font
service or other site.

Your music files, your local file paths, your playlists as a whole (except as the pages of those
you share, to your own storage, and the Spotify tracks, names and descriptions of those you sync,
to your own Spotify account) and the CSV files are never sent anywhere. TuneMyMusic only gets a file if you upload one yourself.

The embedded Spotify, YouTube and SoundCloud players are those services' own players, so they follow
those services' own privacy policies (YouTube's is loaded in its privacy-enhanced "nocookie" mode).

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
  removing the password signs every other device out (a restart doesn't, `PLAYLISTER_PASSWORD`
  included). Wrong passwords are checked one at a time and slowed down, and after 10 in 15 minutes
  from one address, refused for a while. A sign-in reads at most 4 KB, and more than 20 waiting
  at once are turned away. The server answers pages from its own address only: no other website,
  nor another app on this computer, can use its API from a browser. Forgot it? Remove `password`
  from `settings.json` (or change `PLAYLISTER_PASSWORD`) and restart. Backups never hold the
  password, and restoring one never changes it.
- **Pages from links** (a Bandcamp link on an artist's own domain, say) are only read from the
  public internet: never this computer, your network, your tailnet or a cloud's metadata address,
  redirects included, and a few MB at most. Covers read from them must be https.
- **Headers:** no other website may show Playlister in a frame, files are served as the type they
  are, and other websites can't embed the API's answers (to learn which files you have).
- **Files with your keys** (`settings.json`, and the backups Playlister makes itself) can only be
  read by the user Playlister runs as. A restored backup can't unpack to more than 500 MB, and its
  shared pages' file names must be ones Playlister makes.
- **On the internet,** put it behind HTTPS (a reverse proxy such as Caddy), or keep it on a private
  network like Tailscale: a password sent over plain HTTP can be read along the way.
- API requests need a custom header that other websites can't send. Names other than IP
  addresses that you open it by go in `ALLOWED_HOSTS` (Vite refuses names it doesn't know, which
  stops other websites from reaching it through DNS tricks).
- The dev server (`npm run dev`) never serves the data folder or `.env` files.
- Audio streaming only serves files your tracks point to, and only audio/video types; and, to
  preview another version of a song found in your music folder, audio files inside the music folder
  (nothing outside it).
- The Spotify client secret and account sign-in stay on the server: they're never sent to the page.
  To play full tracks through your account, the page gets short-lived access tokens (an hour at
  most) for Spotify's player, and only after you've signed in to Playlister.

## Configuration

Every setting has one home:

- **Settings, in the app** (saved in `data/settings.json`, so backups carry it): the local music
  folder, copies on this computer, the Spotify API key and your Spotify account, the play order,
  the players, the playlists the inbox skips, and the rest.
- **`.env`** (copy `.env.example`), the server's own setup: what Playlister needs before it starts,
  and what belongs to this machine. Nothing in it can be set in Settings too, except the password:
  set in `.env`, Settings → Password only shows that it is (and can't change it); without one there,
  Settings → Password can set it.

```sh
PLAYLISTER_PASSWORD=…        # everyone signs in with it
HOST=0.0.0.0                 # listen on the network too (default: this computer only; Docker sets it)
ALLOWED_HOSTS=nas.tail1234.ts.net,nas   # names you'll open it by, besides IP addresses (one line)
DOCKER_MUSIC_DIR=/mnt/media/music       # Docker only: your music, which the container mounts (as /music)
DATA_DIR=data                # where the library lives (Docker: data/, as /data)
PLAYLISTER_OPEN=1            # no password, every address may use it (a network you trust)
```

Playlister serves on port 4173 however it runs (`npm run dev`, `npm start`, Docker): Vite's default
for serving the built app. Its music folder, until you choose one in Settings, is `~/Music`, or in
Docker the `DOCKER_MUSIC_DIR` folder; there, a music folder the container can't see (a backup from
another computer) means that one too, so the same setting works with and without Docker. In Docker,
paths show as they are on your computer, not as the container sees them (`/music`, `/data`): see
[Folders](docker.md#folders).

To run it on a server (Docker, or as a service), see [Running Playlister in Docker](docker.md).
