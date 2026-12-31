# User guide

Everyday use of Playlister: finding and organizing tracks, adding them, covers, lengths, the queue,
and keeping your library (imports, backups, moving playlists elsewhere). How tracks get their
sources and how playback works is in [Sources and playback](sources-and-playback.md).

- [Home and the inbox](#home-and-the-inbox)
- [Finding and selecting tracks](#finding-and-selecting-tracks)
- [Organizing](#organizing)
- [Adding tracks](#adding-tracks)
- [Covers](#covers)
- [Lengths](#lengths)
- [The player](#the-player)
- [Other versions of a song](#other-versions-of-a-song)
- [The queue](#the-queue)
- [On a phone](#on-a-phone)
- [Stats](#stats)
- [Importing a newer Spotify export](#importing-a-newer-spotify-export)
- [Backups and starting over](#backups-and-starting-over)
- [Moving playlists to another service (TuneMyMusic)](#moving-playlists-to-another-service-tunemymusic)
- [Spotify Sync](#spotify-sync)
- [Sharing a playlist](#sharing-a-playlist)
- [Keyboard shortcuts](#keyboard-shortcuts)

## Home and the inbox

Playlister opens on **Home** (also at the top of the sidebar; *All tracks* is just below it):

- **This week:** listening time (compared with the week before), plays, your most played artist,
  and days in a row with something played. *More stats* opens [Stats](#stats).
- **Played lately:** the playlists you played from most recently, newest first. Click one to
  open it, or its ▶ to play it. Until you've played from a playlist, your first playlists show.
- **Broken links**, when there are any: links that stopped working (a video taken down, a file
  renamed…), what replaced them, and the ones with no replacement yet, with a way to find one.
  Links are checked when they don't play, when a track plays, now and then in the background, and
  when you ask (a playlist's ⋯ → **Check links**). See
  [Links that stop working](sources-and-playback.md#links-that-stop-working).
- **From Spotify** (the inbox): tracks to put into playlists, when there are any (then this
  comes first).

### The inbox: adding tracks from anywhere with Spotify

Make a playlist named **Playlister** on Spotify (yours, public) and add tracks to it from
anywhere: the Spotify app on your phone, a friend's link, the radio. With your
[Spotify account connected](spotify.md#your-spotify-account), Playlister reads it a little after
it starts, every half hour, and each time you open Home (or reload it): a track you just added
on your phone shows up a moment later. Opening Home (and *Check now*) reads the playlist's tracks
every time; the half-hourly check in the background reads them when Spotify says the playlist
changed (Spotify can be slow to say so).

Each track is looked at **once**:

- already in one of your playlists (the same Spotify track, or the same title and artist):
  nothing to do;
- otherwise it's a task on Home: *N tracks to put into playlists*.

**Put them into playlists…** opens a window listing them, each with a playlist already chosen
for it, and why:

1. the playlist with the **most tracks by that artist** (✦ "39 tracks by Igorrr"). When several
   have as many, the one whose genres fit the artist best;
2. no playlist has that artist yet: the playlist whose **genres** fit the artist best. Genres come
   from Deezer, per artist (Spotify no longer gives them); Playlister learns your playlists'
   genres in the background the first time, a few minutes for a big library, and suggestions
   fill in as it goes;
3. still nothing clear (a tie, or an artist nobody knows): **you choose**.

**Several at once:** tick tracks (the box above the list ticks them all, or none; Shift-click a box
to tick a run of them), then **Put these into…** gives all the ticked ones the same playlist: the
ones suggested for them come first, with how many of them each fits. **Leave them out** does that
for all the ticked ones. **Add** then adds every ticked track that has a playlist.

**Never suggested:** a playlist that holds a bit of everything (a catch-all like *Listening now*)
would win the artist count too often. Keep it out of suggestions with the **✕** beside it among the
suggested playlists, or *Never suggested → Choose playlists…* at the top of the window; ✕ on its
chip there brings it back. It's still a playlist: tracks in it count as being in one, and you can
still pick it yourself.

Change any with its playlist button (it has a search box; suggested playlists are at the top).
Ticked tracks are added together: a track that isn't in your library yet is added to it, with its
Spotify link; one that is (in no playlist) is just put into the playlist. **✕** leaves a track
out: it won't come back (*Left out* at the bottom brings it back). Tasks you do yourself, by
adding the track to a playlist some other way, count as done too.

It only goes one way: what's in your Spotify playlist ends up in Playlister, and taking tracks
out of it on Spotify changes nothing here. What became of each track is kept in
`data/inbox.csv`, so none is handled twice. Playlister never changes anything on Spotify.

## Finding and selecting tracks

- **Find tracks** with the search box next to *Add track* (`/` from anywhere). It's fuzzy: each
  word you type can be part of the title, artist, album or a playlist name
  - as typed ("love"),
  - the starts of words ("rhcp" → Red Hot Chili Peppers),
  - its letters in order ("dglv" → Digital Love),
  - or with a typo in a longer word ("nicholsa lens").

  Case and accents don't count. The best matches come first (unless a column is sorted), the
  matched letters are highlighted, and the box says how many match of the tracks here ("5/123").
  The search belongs to the list you're looking at: opening another playlist (or *All tracks*, or
  going back) starts with an empty box.
  Esc clears it.
- **Select tracks** like in a file manager: click, Shift-click for a range, Ctrl/⌘-click to add or
  remove, Ctrl/⌘+A for everything shown. A bar appears with how many are selected of those shown
  ("5/123 selected"), *Add to playlist*, *Remove* and more.
- **Right-click** anything for its options: tracks (one or a selection), playlists and folders in
  the sidebar, the sidebar's empty space, or the playlist header. On a touch screen, **press and
  hold** a track, a playlist or folder, or a source icon instead; the header's options are on its
  ⋯, the sidebar's on its buttons (see [On a phone](#on-a-phone)).
- **Filter by source:** the pills under a playlist's title (Spotify, YouTube, Bandcamp, SoundCloud,
  Local, each with how many tracks have it) are all on at first. Click one to switch it off: every
  track that has that source is hidden, even if it has others too (switch Spotify off to see what
  isn't on Spotify). Click it again to bring them back. With only one left on, every track that has
  that source shows, whatever else it has (keep only YouTube on to see everything on YouTube); with
  all of them off, the tracks with no source at all.
- **Sort** by clicking a column header; click again to reverse, a third time to go back to the
  playlist's own order.

### Artists and albums

**Artist, album and playlist names are links** wherever they appear: the track list, the player,
the queue, *About this track*, the cover shown large, Stats, Home, and the message after adding
tracks to a playlist. A playlist name opens the playlist; an artist or album opens its page, which
is *All tracks* narrowed to them:

- **An artist's page** has every track in your library that names them, with their picture, how
  many tracks and how long, and a link to them on Spotify. A track with several artists counts for
  each, and each artist's name in it is its own link. "feat." always separates artists; a comma,
  semicolon or "&" only does when one of the names is an artist on their own somewhere in your
  library. So "Earth, Wind & Fire" and "Zeal & Ardor" stay one band, and "John Zorn, TRIGGER" is two
  artists (if you have other John Zorn tracks).
- **An album's page** has the tracks on that album by that artist: albums with the same name by
  different artists (several *Greatest Hits*) stay apart. When others share the name, *N more by
  other artists* shows every track on an album of that name, which is what you want for a
  soundtrack or a compilation.
- Search, the source pills and sorting work as on any page. *Library ›* above the name (or Back)
  returns to *All tracks*. ▶ plays the page, and the player's title then brings you back to it.
- Right-click a track for *More by …* (the artist's page) and *Go to album*.
- An artist or album with nothing in your library (one from the inbox, say) shows an empty page with
  a link to search Spotify.

## Organizing

- **Drag and drop** (with a mouse; on a touch screen, a press and hold gives much the same in its
  menu: *Add to playlist*, *Move to playlist*, *Move to top* / *bottom*, *Move to folder*, and
  [*Reorder tracks*](#reordering-a-playlist)):
  - tracks onto a playlist in the sidebar to add them (or onto the empty space below the list to
    make a new playlist with them);
  - tracks up and down to reorder a playlist (when it isn't sorted or filtered);
  - playlists and folders in the sidebar to reorder them or move them into folders (hovering a
    closed folder opens it);
  - audio files from your file manager (they must be inside your local music folder) or a Spotify,
    YouTube, Bandcamp or SoundCloud link from another tab, anywhere on the page.
- **Reorder a playlist** by hand, with a finger as well as a mouse: see
  [Reordering a playlist](#reordering-a-playlist).
- **Rename in place:** click a playlist's title in its header, or double-click a playlist or folder
  in the sidebar (or select it and press F2), type, then Enter (Esc cancels).
- **Sort the sidebar:** the sort button next to *Playlists* orders it by name (A–Z or Z–A), recently
  added, recently played or most tracks; folders stay on top. It's only a view: *Custom order* brings
  back your own arrangement, which is where dragging to arrange works (in a sorted view you can still
  drag things into folders). Remembered per browser.
- **Folders:** the folder button next to **+** in the sidebar makes one; folders can hold playlists
  and other folders. Ctrl/⌘- or Shift-click several playlists, then right-click → *New folder with
  these…* to group them in one go. *Sort A–Z* tidies a folder.
- **Which playlists is a track in?** Right-click it → *In N playlists*: click one to go there, or
  its **✕** to take the track out of that playlist.
- **Move tracks to another playlist:** right-click a track (or several selected ones) in a playlist →
  *Move to playlist*, and pick one or make a new one. They go to its end and leave the playlist
  you're in; any that are already there aren't added twice.
- **Undo:** adding, moving, removing and reordering tracks in playlists, removing links and changing covers
  can be undone from the notification or with Ctrl/⌘+Z.
- **The sidebar:** dragging something near the top or bottom of the playlists scrolls them, faster the
  closer to the edge. Drag its right edge to resize it (double-click the edge to reset). Hide it with
  the button at the top left, or Ctrl/⌘+B, to give the list the whole width; it's remembered, and
  comes back at the width you gave it. On a phone the same button slides it out.

### Reordering a playlist

**Reorder tracks** puts a playlist in its own order (any sort, search or source filter is cleared)
and gives every track a **≡** handle. Open it from a track's menu (press and hold it on a phone, or
right-click it), or from the playlist's **⋯**. Then:

- **Drag a track by its ≡** to where it should go: a line shows where it will land, and the list
  scrolls by itself while you hold it near the top or bottom of the screen.
- **Tap tracks** (or click them) to pick several: a check marks each. Drag any one of them by its ≡
  and they all move together, in their order; or use **↑ Move to top** / **↓ Move to bottom** in the
  bar at the bottom. A track that isn't picked, dragged on its own, leaves the picked ones picked.
- **Press and hold a track** (or right-click it) for *Move to top* / *Move to bottom*.
- With a keyboard: Tab to a track's ≡, then ↑ / ↓ move it one place.
- **Done**, the phone's Back button, or Esc ends it. Every move is saved at once, and can be
  undone (Ctrl/⌘+Z, or from the notification).

## Adding tracks

*Add track* on a playlist (or on *All tracks*) offers:

- **What you're playing on Spotify** (first, once your [Spotify account is
  connected](spotify.md#your-spotify-account)): *Add "Song" to this playlist* adds the song playing
  on Spotify right now, or the last one you played. It only shows when that song isn't in the
  playlist yet.
- **Search YouTube / Spotify / Bandcamp** without leaving the page, with a preview player, and add
  what you pick; its details are filled in for you to check, then **Save**. (Spotify needs the
  [Spotify API key](spotify.md#the-spotify-api-key).)
- **Local files:** pick one or several files (Shift for a range, *Select all* for a whole album).
  Title, artist, album and length are filled in from each file's tags (or its folders and name);
  change anything, then **Save**.
- **A Spotify / YouTube / Bandcamp / SoundCloud link:** paste it and the details are filled in from
  the page (a Spotify track's album too). Spotify albums and playlists, Bandcamp albums and
  SoundCloud sets add every track, in a review table where you can edit rows or set the
  artist/album for all of them. Albums a Spotify playlist didn't name are filled in later, in the
  background. (SoundCloud can't be searched from here: [why](sources-and-playback.md#soundcloud).)
- **Type in the details** for anything else, and link sources to it afterwards.

If a file or link is already in your library, you're offered that track instead of a duplicate.

Tracks imported from Spotify are **locked**: their title, artist and album stay as Spotify has them,
but all their links can be changed (add a local file or YouTube/Bandcamp/SoundCloud links; change or remove the
Spotify link too). Tracks you add yourself are fully editable (right-click → *Edit details…*).

**Artist and album names** open their page in your library ([Artists and albums](#artists-and-albums)).
Their page has a link to them on Spotify, and so does *About this track*.

## Covers

- Each track shows its album cover: Spotify's (found along with its length and playability), the
  Bandcamp page's, the local file's (a cover/folder image in its folder, or the art embedded in the
  file), the SoundCloud track's artwork, or else the YouTube thumbnail. The player shows it too.
- A cover already found for another track of the same album (same main artist and album name) is
  used before fetching anything, so tracks of one album look alike; YouTube-only tracks get their
  album's cover this way instead of the video thumbnail.
- **Choose cover…** (right-click a track) shows:
  - the covers its own links have (Spotify, Bandcamp, SoundCloud, its music folder, the YouTube video);
  - the ones other tracks of its album, or other copies of it, show;
  - album covers found on Apple Music, Spotify (with the API key) and Bandcamp (change the search
    words if they're off);
  - and a box to paste any image link.

  Use it for that track or every track of its album. *Automatic* goes back to the cover Playlister
  finds by itself, and Undo works. A cover you chose is never replaced automatically, and tracks of
  that album added later get it too.
- A playlist's icon (in the sidebar, the header, the *Add to playlist* and *In N playlists* menus,
  and the playlist tags on tracks) is a 2×2 grid of the covers of the first 4 different albums
  in it, in playlist order; with fewer than 4 different images, its first cover; with none yet, a
  generated gradient. In the playlist header, **click a cover to play that album**: its first track
  in the playlist (or its first that can play), and the playlist carries on from there.

## Lengths

- Every track list has a sortable **Length** column, and the playlist header shows the total.
- Missing lengths are filled in once, in the background: from Spotify for tracks with a Spotify link
  (the same small lookup also tells whether Spotify plays it here), and for the rest from the local
  file's tags, the Bandcamp page or YouTube. New links bring their length with them (a SoundCloud
  track's comes from its player, the first time it plays). Settings → Library shows the progress.

## The player

- **Which source plays:** a track with several (Spotify, YouTube, Bandcamp, SoundCloud, a local file) plays from
  the first it has in **Settings → Playback**, where you can drag them into any order (or use the
  arrows), say local files first. [More](sources-and-playback.md#how-a-source-is-chosen). Tracks
  that play from one source only can get a YouTube link as a backup, slowly in the background, if
  you turn that on there ([Backup YouTube links](sources-and-playback.md#backup-youtube-links-if-you-turn-them-on)).
- **The title** takes you back to where the track is playing from: the playlist, or the artist's
  or album's page, *All tracks* or Stats.
- **The artist and album** open their pages ([Artists and albums](#artists-and-albums)).
- **Versions**, in a column of its own beside them: other versions of the song, live, acoustic,
  demos, remixes and more ([Other versions of a song](#other-versions-of-a-song)).
- **"via …"** opens a panel about the track: its details; every source it has
  (the one playing, the others with *Play from here*, and any that won't play here, with the
  reason); links to it on each service; for a local file, its path and whether it plays from a copy
  on this computer; where it's playing from and the playlists it's in; and *More by the artist* (their
  page), the artist and album on Spotify, *Choose cover…* and *Details…*. Its artist and album are
  links too.
  A click outside or Esc closes it.
- **The cover** shows it large. Esc or a click closes it.
- **The seek bar** takes each track's colour, glows softly where it's at, and shows how much of the
  track has loaded ahead (local files, Bandcamp, YouTube, SoundCloud). **Point at it** and it opens into the
  track's waveform (the full-screen player on a phone always shows it). For a local file it's the
  real thing: how loud each part of the file is, measured once in your browser and kept there (for
  a music folder on a network share, from its copy on this computer: one not copied yet is copied
  first, and has a stylised wave until then).
  Spotify, YouTube, SoundCloud and Bandcamp play in their own players, whose sound Playlister can't read, so
  their tracks get a stylised wave (always the same for a track), not their actual sound. It shows the
  time under the pointer; drag it (with a finger, in the full-screen player on a phone) and it
  shows where you'll land. Focused (Tab), ← and → skip 5 seconds, Page Up / Page Down 30, Home
  and End go to the start or the end. **Click the length** on its right to see the time left
  instead (and back); it's remembered.
- **The small player button** (only for Spotify, YouTube and SoundCloud) shows or hides that service's own
  player, bottom right; it keeps playing either way. They all start tucked away; turning off *Hide
  YouTube's and SoundCloud's players by default* (Settings → Playback) has those two show from the
  start, in that browser.
- **Windows** (Settings, choosing a file, and the rest) keep clear of the player, and it stays
  usable while one is open: play, pause, skip, seek, volume, the queue and the panel about the
  track. Esc closes a panel opened from the player before the window. (The YouTube or Spotify
  player window, bottom right, waits until the window closes.) Notes like *Still working on it…*
  show above an open window, at the top of the screen.
- **After a reload**, or the next time you open Playlister in the same browser, the player comes
  back paused where you left off: the track ("Where you left off"), the list it was playing from,
  and your queue. Play carries on from that point (drag the bar first to start elsewhere). ✕ closes
  the player and forgets it. Each browser remembers its own.
- **Share** (right side) copies the track's public link, to paste anywhere. With several sources
  (Spotify, YouTube, Bandcamp…) it asks which, the one playing first, or copies them all, one per
  line under the track's name. A local file has no public link, so a track with only a file has
  nothing to share. If the browser won't let Playlister copy (when you open it by its network
  address), the link is shown for you to copy. On a phone, the mute button makes room for it:
  phones have their own volume buttons.

**Artist pictures** (in Stats and the panel about the playing track) come from, in order: an
`artist.jpg` (or `.png`, `.webp`) in the artist's folder of your music folder (the folder that holds
their album folders), so you can choose one yourself; the artist's picture on Spotify, for artists
with Spotify tracks; or Deezer, matched by one of their tracks so a shared name doesn't bring the
wrong face. Each is downloaded once and kept on this computer. Until there's one (or if there's
none), the artist's initials show.

## Other versions of a song

Live performances, acoustic versions, demos, alternate takes, remixes and remasters: **Versions** in
the player (its own column, beside the track's title), or right-click a track (on a phone, its ⋯,
or the full-screen player's ⋯) → **Other versions…**, looks for them on every source at once:

- **your music folder** (a live album you have, a demo on a deluxe edition);
- **Spotify**, which has most remasters, demos and alternate takes (it needs the
  [Spotify API key](spotify.md#the-spotify-api-key));
- **Bandcamp**;
- **YouTube** (live performances, sessions and remixes, mostly). SoundCloud can't be searched
  ([why](sources-and-playback.md#soundcloud)).

![The Other versions window for "Midnight Overpass": what each source found, a tab for each kind, the versions grouped into boxes, and a live recording playing in the preview](images/versions.webp)

Each source says what it found as it comes. They're grouped by kind, each kind in a box of its own
and with a tab of its own: first *The original* (for a track that's itself a version), *Acoustic*,
*Demos*, *Alternate takes*, *Remixes*, *Remasters* and *Edits*, then *Live*, and anything else last. A version is the same song (its title, once words like "Live" or
"2011 Remaster" are set aside) by the same artist, and not the one you have: covers, karaoke,
lessons, sped-up edits and other songs with the same words are left out. It goes by how versions
are named, so a live recording titled plainly is only found when its album says it's live.

- **Click one** to hear it in the window (the player pauses): YouTube's and Spotify's players,
  Bandcamp's stream, or the file.
- **+** adds it to the playlist it was opened from (the one playing, or the one you're looking at)
  as a **track of its own, right after the song**, with Undo. **Add to…** picks another playlist (or
  a new one). One that's already in your library (*In your library*) adds that track; a file brings
  its own tags.
- Opened where there's no playlist (*All tracks*, an artist's page), **+** asks which playlist.

What's found is kept for an hour: opening it again for the same track shows it straight away, on
the tab you left it on, without searching again (a source that failed is asked again). *Search
again*, at the bottom, looks afresh everywhere.

## The queue

Like Spotify's: right-click tracks (or a playlist's ⋯) → **Add to queue**, or **Play next** to put
them right after what's playing; tracks dragged onto the queue panel are queued too. Queued tracks
play first, then the list you started from carries on, whatever service each track plays from.

- The **queue button** in the player (with how many are queued) opens the panel: *Now playing*,
  *Next in queue* (drag to reorder, ✕ to remove, *Clear queue*) and *Next from: <playlist>*. Click
  any track there to play it now. Esc closes it.
- **Previous** goes back through what actually played (a queued track you go back from is queued
  again); a few seconds into a track, it restarts it instead.
- Starting a new list keeps your queue; closing the player clears it.

## On a phone

Playlister works on a phone (or a tablet) in its browser; touch works like a music app's:

<p align="center">
  <img src="images/phone.webp" width="780" alt="On a phone: a playlist with a track halfway through a swipe into the queue and the mini player's seek dot; the full-screen player; the Other versions window">
</p>

- **A playlist** opens with its cover large in the middle, its name and details under it, then one
  row: **+** (add a track), the search, **⋯** (the playlist's options) and **▶** (play). The source
  filters are under that.
- **Tap a track to play it.** Tapping the one playing carries on (it doesn't restart).
- **Swipe a track to the right to add it to the queue**, as on Spotify: it follows your finger,
  showing *+ Add to queue*, which turns solid (with a little buzz) once you've gone far enough; let
  go there (or flick it) and it's queued. Not far enough, and it slides back.
- **Swipe to the right for the sidebar**, from anywhere on the page (it follows your finger; past a
  third of the way, or with a flick, it opens), and **swipe it back to the left** (on it, or on the
  dimmed page) to put it away. On a track, a swipe to the right queues it instead (above), unless it
  starts near the left edge; what scrolls sideways (the source filters) just scrolls; and in the
  full-screen player, swiping the artwork still changes track. (At the very edge, a phone's own
  back gesture may take the swipe: start a little in.)
- **Press and hold a track** (or tap its ⋯) for its options, in a sheet from the bottom of the screen:
  add to the queue or a playlist, edit, and the rest. *Select tracks* there starts picking several:
  each tap then adds or removes one (a check marks them), and the bar at the bottom plays them,
  adds them to a playlist, removes them, or (⋯) does anything else; ✕ ends it. *Reorder tracks*
  there lets you drag tracks into a new order, or move them to the top or bottom
  ([Reordering a playlist](#reordering-a-playlist)).
- **Press and hold a playlist or a folder** in the sidebar (☰) for its options: the same as a
  right-click with a mouse (play it, rename it, move it, and the rest).
- **A tap outside a menu or panel just closes it**: it doesn't also play or open what's under it.
  (The same goes for a click with a mouse.) A sheet also closes with a swipe down from its top.
  A swipe is never a tap as well: what you started it on isn't played or opened.
- **The phone's Back button closes what's open** (a menu, the sidebar, the queue, the panel about
  the track, a cover shown large, a window), one at a time, before it goes back a page.
- **The mini player** (what's playing, at the bottom): **swipe it to the left for the next track,
  to the right for the one before**, or **up** for the full-screen player (a tap opens that too).
  **To seek without opening it, drag the small dot** that leads the thin bar along its top: the time
  you'd go to shows above it, and the track goes on from there when you let go. It moves from where
  it is (taking it doesn't make it jump), so you can take it a little to its side. Only the dot
  takes your finger: a tap anywhere else on the mini player still opens the full-screen player.
- **The player**: full screen, with big artwork (or the YouTube video), seek, previous / play /
  next, share, **other versions** (the stacked layers: live, acoustic, demos, remixes…; closing
  that window brings you back here), the queue, and ⋯ for the track (add to a playlist, play from
  another source, go to its playlist, edit). A tap on the
  title shows more about the track. **Swipe the artwork (or the title) to the left for the next
  track, to the right for the previous one**: the next one's artwork slides in as you go; let go
  before it's a third of the way (and without a flick) and it stays put. Swiping back always goes to
  the track before, however far into this one you are (the ⏮ button restarts a track after its
  first few seconds). Swipe it down, tap ⌄, or use the phone's Back button to close it.
- **The queue** (it comes in from the right) **goes with a swipe to the right**; **the panel about
  the track** with a swipe down from its top; **a cover shown large** with a swipe up or down.
- **Spotify on a phone** plays full tracks through your Spotify account (connected in Settings,
  with Premium): Spotify's embedded player only gives previews on phones. The phone must open
  Playlister with `https://` (browsers only allow Spotify's copy protection there): over Tailscale,
  [`tailscale serve`](docker.md#a-home-lab-with-tailscale) does it. See
  [Full tracks or previews](spotify.md#full-tracks-or-previews). If a track waits rather than
  starting, press ▶ (browsers want a tap before a page makes sound).
- **Smaller layout**: each track shows small icons for the sources it has by the artist (the one
  playing is lit; a missing local file is red), and the source filters scroll sideways. In the
  track list, a track's artist and album aren't links on a phone (they'd be too easy to tap by
  mistake: a tap plays the track). Its sheet (⋯, or press and hold) has them as links at the top,
  with *More by …* and *Go to album*, and in the full-screen player they're links.

## Stats

**Stats** (in the sidebar, under *All tracks*) has three parts.

- **Listening**, for the past week, month or year, or all time:
  - how long you listened, how many plays, how many different tracks and artists (each compared
    with the period before), and how many days in a row you've played something;
  - listening time per day (or month, or year);
  - your top tracks, artists, albums and playlists;
  - where you listened (Spotify, YouTube, Bandcamp, SoundCloud or local files) and when (weekday and hour);
  - what you played recently.

  Click a top track to play it, a playlist to open it, or an artist or album to find it in your
  library. Artists show their picture (see below).
- **Your library:** tracks, playlists, artists, albums and their total length; how many tracks can
  play from each source (and how many have nothing to play from); tracks added over time; the
  artists with the most tracks; and your biggest playlists.
- **Files and storage:** tracks with a local file, files in your music folder, what's copied to
  this computer, free space, and what Playlister's data folder holds.

Charts show their numbers when you point at them (or move to them with Tab and the arrow keys), and
**Table** shows them as a table.

Each tile and chart says what it counts: **Playlister only** (what you played here, or your library
here), **Playlister + Spotify** (also what you played on Spotify, once you've [added your Spotify
history](#adding-your-spotify-listening-history)), or **This computer** (disk space and files).
Point at the label for more. *Top playlists* stays Playlister only: Spotify's history doesn't say
which playlist a track played from.

**What counts as a play:** a track you heard for 30 seconds (or half of a shorter track), from any
source, in Playlister. Only time actually heard counts: skipping ahead or pausing doesn't. Listening
in the Spotify app itself isn't counted (but see below). Counting starts the first time you play
something after updating. Plays are saved in `data/plays.csv` (see
[Your data](data-and-privacy.md#where-everything-is-stored)). A play in progress is kept in the
browser too, so closing the tab or a crash doesn't lose it.

### Adding your Spotify listening history

Optional: Stats can include what you've played **on Spotify**, back to when you joined. Press
**Add your Spotify history** at the top of Stats (or *All tracks* ⋯ → *Add your Spotify listening
history…*).

1. Sign in at [spotify.com → Account → Privacy settings](https://www.spotify.com/account/privacy/).
2. Under **Download your data**, tick **Extended streaming history** for everything since you
   joined (this can take up to 30 days), or **Account data** for the past year (usually ready
   within a few days). Press **Request data** and confirm the email Spotify sends you.
3. When it's ready, Spotify emails you a link. Download the file (`my_spotify_data.zip`) to the
   computer Playlister runs on.
4. Press **Choose files** and pick that zip in the file picker. There's no need to unzip it. If
   you already have, pick `StreamingHistory_music_0.json` (in *Spotify Account Data*) or any
   `Streaming_History_Audio_….json` (in *Spotify Extended Streaming History*): the other history
   files in the same folder are read too. Have both downloads? Pick both.

Before anything is added, you see how many plays the files hold, over which dates, how many are
tracks in your library, and what's left out. Then **Add** them.

- The same rule applies as for plays here: 30 seconds heard, or a short track played to its end.
  Podcasts, audiobooks, videos and private-session plays are left out.
- Nothing is counted twice: not when you pick the same file again, not a play that's in both
  downloads, and not one you played here through Spotify (Spotify counts those too). So you can add
  a newer download whenever you like.
- Plays of tracks in your library count as those tracks (so you can play them from *Top tracks*);
  the others count by title and artist.
- Only Stats changes: your library and playlists stay as they are. To undo it, open the same
  window and press **Take out…**: the plays from Spotify go, the ones from Playlister stay.

## Importing a newer Spotify export

Kept adding to your playlists on Spotify? **Settings → Library → Import a newer Spotify export…**
(or the *All tracks* ⋯) reads a fresh export (the `my_spotify_data.zip` download as it is, or the
`Playlist1.json` in it) and only **adds**; nothing in Playlister is removed or changed:

- playlists that aren't in Playlister yet are added, with their tracks;
- playlists you have get the tracks they're missing, at the end. Playlists match by the name they
  had in the export, so renaming one in Playlister doesn't break that;
- tracks you **removed** from a playlist (or deleted from your library), and playlists you
  **deleted**, are listed in a separate step, unticked: tick the ones you want back.

A backup is saved before anything changes.

## Backups and starting over

- **Settings → Download backup** saves a `.zip` of everything you've set up, so a backup restored on
  a fresh install (the welcome screen's *Restore a backup*) puts you exactly where you were: the
  library, your play history, the inbox and the list of broken links, every setting (local music folder, play order, copies,
  and your credentials unless you turn off *Include credentials*), unreviewed auto-link matches and
  remembered searches, the music-folder scan, and what this browser keeps for itself (layout,
  volume, which players show, what was playing, the waveforms it measured). Details in
  [Your data and privacy](data-and-privacy.md#backups).
- **Restore from backup…** loads one: everything (the library, every setting and this browser's
  preferences go back to the backup's), or **only the settings and what Playlister had fetched**
  (covers, artists' pictures, genres, lookups: no tracks or playlists), say to set up afresh from a
  Spotify export without fetching it all again. On the computer the backup was made on, tick that
  it is: the waits services asked for come back too. (What's there now is saved to `data/backups/`
  first.) If the backup's local
  music folder isn't on this computer: in Docker, your music (`DOCKER_MUSIC_DIR`) plays instead;
  otherwise you're told, and can choose it in Settings.
- **Settings → Start over…** erases the library and sets it up again, in steps: what to start with
  (Spotify Sync, a Spotify export, or nothing), setting that up, then what goes and what stays.
  Nothing is erased before the last step, where you type *start over*. You can download a backup first, and choose to keep local-file and YouTube links for
  tracks that are also in the new export. If your music folder is on a network share, you can also
  keep the local files already copied to this computer: when you then auto-link local files, those
  are used first (marked *On this computer*) and play straight away, without being copied again.
  Settings → Local music folder shows how many are still waiting to be linked, and can remove them.
- Before any restore, import or start over, the current library is saved automatically to
  `data/backups/`.

## Moving playlists to another service (TuneMyMusic)

[TuneMyMusic](https://www.tunemymusic.com/) can read a file of playlists and recreate them on
Spotify, Apple Music, YouTube Music, Tidal, Deezer and others, so your playlists, including tracks
you added in Playlister, aren't stuck here.

- **Export:** a playlist's or folder's ⋯ → *Export for TuneMyMusic*; several selected in the sidebar
  → right-click → *Export for TuneMyMusic*; or everything: *All tracks* ⋯ / Settings → *Export for
  TuneMyMusic*.
- **Import there:** choose **Upload file** as the source, pick the `.csv`, select the playlists you
  want, then the destination service.
- The file is a CSV in the layout of TuneMyMusic's own CSV export, one row per track:
  `Track name, Artist name, Album, Playlist name, Type, ISRC` (ISRC is left empty; TuneMyMusic
  matches by title, artist and album). One file can hold many playlists; two playlists with the
  same name get their folder path added so they stay separate. UTF-8, no byte-order mark.
- TuneMyMusic doesn't document its upload format, so try one small playlist first. Tracks the
  destination doesn't have (often the reason they were in Playlister) won't be found there.

## Spotify Sync

Your playlists the same here and on Spotify, both ways: add or remove a track on either side and the
other follows (the order too); tracks Spotify doesn't have stay here. Choose it when you first open
Playlister, or when you start over, or turn it on later in **Settings → Spotify Sync** (pairing your
playlists with Spotify's, choosing which side wins where they differ, and seeing what that changes
first). A synced playlist says **Synced with Spotify** in its header; Home shows what needs you
(a lot removed at once, new playlists on Spotify, ones deleted there, a pause and why). A synced
playlist you delete on Spotify moves to a **Deleted in Spotify** folder here, is deleted here too, or
stays, as you choose. It needs Spotify Premium and a
Spotify app of your own. Tracks Spotify greys out (removed from Spotify) can't come in by syncing:
import a Spotify export with **Then sync these playlists with Spotify** ticked to have them too.
Everything about it: [Spotify Sync](spotify-sync.md).

## Sharing a playlist

A playlist's **Share** button (beside ⋯; on a phone, ⋯ → *Share…*) makes it a web page anyone can
open, no Playlister needed: the tracks play right in it, one after another (from YouTube,
SoundCloud or Spotify), and each links to where it's online; a track that's only a file on your
computer is listed as **Not online**. The page goes to a storage bucket of yours (Amazon S3,
Cloudflare R2, Backblaze B2, MinIO…, set up once in the Share window or **Settings → Sharing
playlists**), keeps its address, and follows the playlist as you change it (unless you turn that
off: its links are kept working either way). Once it's shared, its links are checked, and tracks
with no working link online get one looked for (another copy's, or a clear match on YouTube,
Spotify or Bandcamp), linked in your library and on the page. **Stop sharing** deletes it. Or **Download** the page as one file, to send or put anywhere.
Everything about it, the storage setup included: [Sharing a playlist](sharing.md).

## Keyboard shortcuts

| Key | What it does |
| --- | --- |
| `/` | Find in this playlist (from anywhere) |
| `Esc` | Clear the search, the selection, or close a panel |
| `Space` | Play / pause |
| `Enter` | Play the selected tracks |
| `Delete` | Remove the selection from the playlist (from the library in *All tracks*) |
| Ctrl/⌘+A | Select everything shown (also in the review windows) |
| Ctrl/⌘+Z | Undo the last change |
| Ctrl/⌘+B | Hide or show the sidebar |
| F2 | Rename the selected playlist or folder in the sidebar |
| Double-click a row | Play it (or choose its file, if it has nothing to play) |
| Shift-click | Select a range (in review windows, and the inbox's: tick or untick everything since the last one) |
| `←` `→` on the seek bar | Back or forward 5 seconds (`Page Up` / `Page Down`: 30; `Home` / `End`: the start or the end). Tab to the bar first, or click it |
| `?` | Show these shortcuts (also in Settings) |

Media keys (play/pause, next, previous) work too. On a touch screen, a tap on a track plays it and
a long press opens its menu: see [On a phone](#on-a-phone).
