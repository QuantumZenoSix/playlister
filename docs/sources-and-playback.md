# Sources and playback

The idea at the heart of Playlister: **a track is the song, not a link.** Each track can have up to
five *sources* (places it can be played from), and you decide, or let Playlister decide, which one
plays. That's what lets one playlist hold a Spotify track, a YouTube-only live recording, a
Bandcamp release, a SoundCloud mix and a file from your own collection, and play them one after another.

- [The five sources](#the-five-sources)
- [How a source is chosen](#how-a-source-is-chosen)
- [Each service, and its limits](#each-service-and-its-limits)
- [Giving tracks more sources](#giving-tracks-more-sources)
- [Auto-link Spotify / YouTube / Bandcamp](#auto-link-spotify--youtube--bandcamp)
- [Links that stop working](#links-that-stop-working)
- [Removing a link](#removing-a-link)
- [When a service says "too many requests"](#when-a-service-says-too-many-requests)

## The five sources

| Source | Plays in | Needs |
| --- | --- | --- |
| **Spotify** | This page, as a Spotify player of its own, through your connected Spotify account (any browser, phones too); else Spotify's embedded player | **Premium** for full tracks; for the embedded player, a Spotify login in this browser (otherwise short previews). See [Full tracks or previews](spotify.md#full-tracks-or-previews), and [where else Premium is needed](spotify.md#where-you-need-spotify-premium) |
| **YouTube** | YouTube's embedded player | The video's owner allowing it to play on other sites (most do); YouTube may show its ads |
| **Bandcamp** | The page itself, streamed from Bandcamp | The artist allowing the track to be streamed |
| **SoundCloud** | SoundCloud's embedded player | The track being public (or a private link with its secret part) and its owner allowing it to play on other sites (most do); tracks for SoundCloud Go+ listeners only play a 30-second preview |
| **Local file** | The page itself, streamed from your disk | The file being in your local music folder |

Each row shows its sources as icons in the **Sources** column:

- **colored**: available; click it to **play from that source** (Ctrl/⌘-click opens it on the
  platform instead). The source a track is playing from pulses in its color.
- **faded**: missing; click it to add one (it opens a search, or the file picker).
- **red dashed**: the linked file wasn't found.
- **struck through**: the link won't play here, so the track plays from its other sources instead
  (hover for the reason):
  - **Spotify** has the track but won't play it (pulled for licensing, not available in your
    country, removed). Click it to find a version that does play, paste a link, or open it on
    Spotify.
  - **YouTube**: the video's owner doesn't allow playing it on other sites, or it was removed or
    made private. Click it to find a playable video, paste a link, check again, or watch it on
    YouTube itself.
  - **Bandcamp**: the track's page is gone, or the artist no longer lets it stream. Click it to
    find another, paste a link, check again, or open it on Bandcamp.
  - **SoundCloud**: the track was removed or made private, or its owner keeps it on SoundCloud.
    Click it to link another, check again, or open it on SoundCloud.

You can add more platforms by hand: an `apple_music`, `tidal`, `deezer` or `youtube_music` column
in `tracks.csv` gets its own icon and field (links only; they open on that platform).

## How a source is chosen

- A track plays from the first source it has, in the order set in **Settings → Playback**: at first
  **Spotify, YouTube, Bandcamp, SoundCloud, local file** (the order of the Sources column). An order
  you set before SoundCloud was a source keeps yours, with SoundCloud after Bandcamp. Drag them into
  any order there (on a phone, by the grip at the left), or use the arrows, for every track at
  once, say local files first; it's kept with your library, so
  it's the same on every device, and *Back to the usual order* undoes it. Pressing play again on a
  paused track resumes from the source it was using.
- **Fallback:** if a source fails (a pulled Spotify track, a removed video, a SoundCloud track its
  player can't play, a missing file), the next one is tried, with a note saying why. Meanwhile the
  link that failed is checked, and if it's gone for good, a replacement is looked for
  ([Links that stop working](#links-that-stop-working)). A link that's known not to play here (struck through)
  is skipped altogether, so the next source *is* the track's source until you fix the link. A track
  none of its sources will play is skipped: the list carries on with the next track (after three
  such in a row, it stops, so a dropped connection doesn't race through a playlist).
- **Choosing yourself:** click a colored source icon, or right-click a track → *Play from ▸* (on a
  touch screen, press and hold the track; in the full-screen player, its ⋯).
- **Spotify only gives previews here?** (Spotify's embedded player, with no Premium, or not logged
  in to Spotify in this browser. Through your connected account, it's always full tracks: see
  [Full tracks or previews](spotify.md#full-tracks-or-previews).)
  Spotify's player doesn't say, but the length it reports does: half a minute or less for a track
  that's minutes long. Playlister notices, the track carries on from its YouTube, Bandcamp, SoundCloud or local
  version, and from then on Spotify goes **last** in that browser, whatever the order in Settings;
  opening a playlist also looks for YouTube versions of tracks that only have Spotify. A track only
  Spotify has still plays its preview, then the next track starts. A Spotify track that plays in
  full switches this back. It's remembered per browser, shown in **Settings → Playback**, and can be
  set there by hand. (Likewise YouTube goes last for a while when it won't start videos.)
- Playback carries on through the list you started from, and the [queue](user-guide.md#the-queue),
  whatever service each track plays from. Media keys work.

## Each service, and its limits

### Spotify

- Plays in Spotify's embedded player: **full tracks if you're logged in to Spotify with Premium**
  in the same browser and the player can see that login; short previews otherwise. See
  [Spotify](spotify.md#full-tracks-or-previews) for how to get full tracks (Brave, for instance,
  needs one setting).
- **Playability** is checked once per link, for the rows you look at (and just before playing an
  unchecked one), and saved. Tracks Spotify won't play skip it and play from their other sources;
  the original link is kept, but you can link another version (*Find a playable version on
  Spotify…*).
- Its player sits bottom right, hidden by default: the **small player button** next to the track in
  the player bar shows or hides it. It has no volume control here.

### YouTube

- Plays in YouTube's embedded player, bottom right, tucked away at first: the small player button in
  the player bar shows or hides it, and it keeps playing either way. Your choice is remembered.
  Turning off **Settings → Playback → Hide YouTube's and SoundCloud's players by default** has both
  show from the start in that browser, as YouTube's rules for sites that embed its player ask (shown,
  at least 200×200 px).
- YouTube decides whether to show ads, as it does on its own site.
- Any video works: official uploads, "Topic" channels, live recordings, fan uploads, full-album
  videos. That's what makes it useful for music YouTube Music doesn't carry.
- **Some owners don't allow their videos to play on other sites** (YouTube's player refuses them
  outside youtube.com). Playlister asks YouTube about each linked video in the background (a
  tiny request), again whenever it doesn't play, and now and then after that
  ([Links that stop working](#links-that-stop-working)): such a video's icon is struck
  through, the track plays from its other sources, and *Find a playable video…* finds another one
  (an official "Topic" upload usually plays). Videos found automatically are checked before
  they're linked.
- **A video that doesn't start** (YouTube's "Sign in to confirm you're not a bot", which it shows
  on many VPNs, reports no error: the video just never plays) is given about 10 seconds, then the
  track moves on to its next source, with a note saying why. After two in a row, Playlister plays
  other sources first for the rest of the session (YouTube only when a track has nothing else),
  until a YouTube video plays again. A track only YouTube has offers *Watch on YouTube* instead.

### Bandcamp

- **Track** links stream directly in the page (only tracks the artist allows to be streamed);
  **album** links open on Bandcamp instead.
- **A track that's gone from Bandcamp, or that the artist stopped streaming**, is noticed when it
  doesn't play (or when its links are [checked](#links-that-stop-working)): its icon is struck
  through and it plays from its other sources.

### SoundCloud

- Plays in SoundCloud's own embedded player, the one sites use to embed a track: no account or key
  needed. Its window (title and waveform, crediting the track's creator and SoundCloud, with links
  back to them) is tucked away bottom right at first, like YouTube's: the small player button in the
  player bar shows or hides it (it keeps playing either way), and your choice is remembered; turning
  off *Hide YouTube's and SoundCloud's players by default* (Settings → Playback) has both show from
  the start. Volume, seeking, pausing and the media keys work as for the other sources.
- **Track** links play (`soundcloud.com/artist/track`, a private one with its secret part, or a
  share link from the app, `on.soundcloud.com/…`, which Playlister follows to the track); a **set**
  (playlist or album) link adds its tracks (see below) but can't be one track's link.
- **What a link brings:** its title and artist (an upload titled "Artist - Title" is split; otherwise
  the uploader is the artist) and its artwork, as the cover of a track without a better one
  (Spotify's, Bandcamp's or its music folder's). SoundCloud's link details don't say how long a
  track is: its player does, so a track gets its length the first time it plays.
- **Some tracks won't play here.** Playlister asks SoundCloud about each linked track in the
  background (a tiny request), again whenever its player can't play one, and now and then after that
  ([Links that stop working](#links-that-stop-working)): a track that was removed
  or made private, or whose owner keeps it on SoundCloud, has its icon struck through and plays from
  its other sources.
- **Tracks for SoundCloud Go+ listeners** play only a 30-second preview outside SoundCloud. When
  SoundCloud's player says that's all it will play, the track carries on from another source it has
  (with a note), and for the rest of the session its other sources come first; a track only
  SoundCloud has plays the preview, then the next one starts.
- **There's no search or auto-link for SoundCloud.** That needs SoundCloud's API, whose keys only
  Artist Pro accounts can get, and whose terms rule out apps that mix SoundCloud with other services,
  as Playlister does. So Playlister doesn't use the API (no key, no client ID): it plays SoundCloud
  through the embedded player and reads links through oEmbed, as any site that embeds a track does,
  and SoundCloud links are pasted: *Link to SoundCloud…* (a
  track's ⋯ menu, or its faded SoundCloud icon) asks for the link, with a search on SoundCloud (in a
  new tab) to find it.

### Local files

- mp3, m4a/aac, flac, wav, ogg/opus, webm and mp4, streamed from your local music folder (set in
  Settings). Links are stored relative to that folder, so you can move it and just update the
  setting.
- **Network shares** work. Scanning a big folder over a share takes a while (about 40 s for 21k
  files over SMB); it runs in the background and is saved, and on a share it's used for 12 hours
  (on this computer, 10 minutes) before it's made again, also in the background. A search for a
  file that finds nothing rescans sooner, so a file you've just added turns up within a minute or
  so. Reading a file's tags over a share takes seconds, so lengths come from Spotify where possible.
- **Copies on this computer, for a music folder on a network share.** Playlister notices when the
  folder is on another machine (SMB/CIFS, NFS, sshfs, …), where reading is slow (a second before a
  track starts, sometimes only a few hundred KB/s), and copies every file your tracks link to into
  `data/local-copies/`, in the background: what's playing and coming up first, then the playlist on
  screen, then the rest; newly linked files as soon as they're linked. Tracks then play from the
  copy: they start and seek instantly, and play even when the share isn't there. While a track plays
  from the share, copying waits, and that track is saved as it streams; play it from another source
  instead (YouTube, say) and copying carries on, starting with its file. While you browse the music
  folder or choose a file in it (and for 20 seconds after), copying steps aside too, keeping what it
  has of the file under way, so the share answers you first. A copy is checked against
  the share now and then, and copied again if the file there changed. The sidebar shows the
  progress; **click it** to see the file being copied now (with its progress) and the ones up next,
  in the order they'll be copied, each with why it's early (*Playing*, *Coming up*, *Playlist you
  opened*, *Changed* on the share, or *Interrupted*), and what copying is waiting for, if it is (a
  track playing from the share, a pause, a folder scan). **Settings → Local music folder** (or
  *What's copying…* there) shows the details and lets you pause, remove the copies, or set copies to
  *Always* or *Off*. *Start over* can keep them for the new library (local auto-link
  then uses them first).

## Giving tracks more sources

### Local files

- **Auto-link local files…** (a playlist's ⋯ or the *All tracks* ⋯) proposes a file for every track
  with one clear match: the title is in the file name, the artist or album is in its folder or
  name, and no other file fits as well. Remixes, live and cover versions are never auto-linked. You
  review the list before anything is saved.
- Its **Unsure** tab lists the rest that have candidates, with the likeliest file preselected and
  the others in a dropdown, so they can be linked in one go too. *Folder match* ones (a file in the
  artist's or album's folder) start ticked; *title only* ones don't.
- For anything else, click a track's faded drive icon. The file picker opens in the best-matching
  `Artist/Album` folder with likely files on top; its search box covers the whole music folder.

### Find it on YouTube, Bandcamp or Spotify, in the page

The *Find* button next to a track's link, a track's faded YouTube/Bandcamp icon, or ⋯ → *Find on
YouTube…* / *Find on Bandcamp…* / *Find on Spotify…* opens a search window: each result's title,
channel or artist/album, length and cover, a preview player, and the best match for the track
preselected. *Use this video* / *Use this track* links it. (Spotify needs the [API
key](spotify.md#the-spotify-api-key).)

### SoundCloud: paste the link

SoundCloud has no search Playlister can use ([why](#soundcloud)), so a SoundCloud link is pasted:

- a track's faded SoundCloud icon, or ⋯ → *Link to SoundCloud…*, asks for the link, with *Search
  SoundCloud for "Artist Title"* to find it there (in a new tab): copy the track's address, or Share
  → Copy link, and paste it;
- or its field in the track's details (*Find* there searches SoundCloud in a new tab);
- or add new tracks: **+ → SoundCloud link…**, or drop a link from another tab. A track link fills in
  the title, artist and artwork; a **set** (playlist or album) adds every track, read from
  SoundCloud's own player (it takes a few seconds), with tracks already in your library marked.

### Quietly, when you open a playlist

Opening a playlist looks after its tracks with **nothing to play** (including ones whose only links
won't play here, like a Spotify track pulled in your country or a YouTube video its owner keeps on
YouTube, or, when Spotify only gives previews, any track only Spotify has):

1. **Another copy of the same song in your library** is checked first, and its links are used:
   another playlist may have the album version, or a copy you added from YouTube, Bandcamp or a file.
2. The rest are **searched on YouTube** in the background, and **clear** matches are linked straight
   away, once YouTube confirms the video may play here: no prompts, nothing to review, just a
   one-line note under the source pills.

Each track is only searched once; its unsure matches wait for *Auto-link YouTube…*, which reuses
them.

**"The same song" is strict**, so a studio link never lands on a live recording: the same title,
lengths that agree (or the same album when a length is missing), not a live album unless both are
from it, and the same artist, or a different credit (the band vs the composer) on the same album
with the same length. Only empty sources are filled; a Spotify link is only swapped when Spotify
won't play it here and the other copy's does; and a link you removed from a track isn't brought
back.

### Backup YouTube links (if you turn them on)

A track that plays from **one source only** (a Spotify-only track, one only a file plays) has
nothing to fall back on if that source stops. **Settings → Playback → Find a YouTube backup for
tracks that play from one source only** gives those tracks a YouTube link too. It's off at first,
and kept with your library.

- **Slowly, in the background:** one track every half hour (about 48 a day). That's deliberate:
  searching YouTube quickly for thousands of tracks is what gets "Sign in to confirm you're not a
  bot", which stops YouTube playing here too. Turning it on starts the first one in a few seconds.
- **The ones that need it most first:** tracks with nothing to play at all, then the ones you play
  most, then the rest of your playlists, then the rest of the library.
- **Clear matches only:** like [quiet linking](#quietly-when-you-open-a-playlist), a match is
  only linked once YouTube confirms it plays here. An unsure match isn't linked, but it's
  remembered, so *Auto-link YouTube…* on a playlist shows it for your review without searching
  again.
- **Each track is looked at once.** One with no clear match is tried again after 90 days, or
  sooner if you edit its title or artist. Tracks you removed a YouTube link from are left alone.
- Settings shows how many it has added, how many had no clear match, and how many are left (with
  roughly how long that takes). **Remove the ones it added…** takes those links off again (any you
  changed since stay), and they aren't looked for again.

### Copies of the same track share their links

Tracks with an **identical link** (the same Spotify track, YouTube video, Bandcamp or SoundCloud track, or file)
and titles that agree are the same track, so each fills the other's empty sources, length, album
and cover, in the background, whether or not it plays already. (The titles have to agree so that one
full-album video linked to several songs doesn't make them "the same".)

## Auto-link Spotify / YouTube / Bandcamp

A playlist's ⋯ (or a selection's menu, or the *All tracks* ⋯) → **Auto-link Spotify…** /
**Auto-link YouTube…** / **Auto-link Bandcamp…** searches that service in the background for every track without a link there,
and every track whose link won't play here (for those, the review says it replaces a link that
won't play). A chip shows the progress; you can
keep working. (Not SoundCloud: [it has no search Playlister can use](#soundcloud).)

When it's done, **Review** shows:

- **Clear** matches, ticked;
- **Very close** ones (the title's words in the same order, the artist nearly the same, allowing for
  spelling and word order, and the same length within a few seconds), ticked;
- **Unsure** ones, with alternatives to choose from, unticked;
- each with a cover or thumbnail you can preview.

Click a row to tick it, **Shift-click** to tick or untick everything since the last row you clicked,
use *Invert* or *Only …* to pick by kind, or Ctrl/⌘+A for all. **Nothing is saved until you link
it.** A track whose other copy in your library already has the link gets that as a clear match
("another copy in your library"), without searching. When none of a song's copies has a link yet (the
album version and a compilation's, say), it's searched once: every copy gets the same suggestions, next
to each other in the review and marked *Same song*, each with its own tick.

What counts as clear:

- **Spotify:** the same title and artist, the same version (not a live, remix or cover one) and,
  when the length is known, the same length. Proposed versions are checked to actually play here.
  Needs the [Spotify API key](spotify.md#the-spotify-api-key); Playlister asks for it the first
  time.
- **YouTube:** credited to the artist, an official upload (an "Artist - Topic" channel, "Artist -
  Title", or the artist's own channel), not a live, cover or remix version, and (when known) the
  same length. A matching length also lifts a video in the ranking; a very different one sinks it.
  No key needed: it uses YouTube's public search page, falling back to `yt-dlp` if that's
  installed. About a second per track.
- **Bandcamp:** the same title, credited to the same artist (not someone else's upload of it), not a
  live, remix, demo or cover version, and, when both lengths are known, the same length (Bandcamp's
  search doesn't give lengths, so the best result's page is read for it). No key needed: it uses the
  search Bandcamp's own search box uses. About two seconds per track. The review previews each
  match with Bandcamp's own stream.

Good to know:

- **Searches are remembered** for 30 days, per service and per track (until the track's
  title/artist/album change), and used for the song's other copies too, in any playlist. Auto-linking the same tracks again asks first: *Review them* if matches
  are still waiting, or *Use previous results* (instant) / *Search again* if they were searched
  before.
- **Closing the chip (✕) only hides it**: the matches stay (⋯ → *Review … matches*), and they
  survive a restart. *Discard* in the review window drops them.
- One search runs at a time.

## Links that stop working

Videos get taken down, Bandcamp pages move, Spotify loses a licence, a file gets renamed. Playlister
keeps an eye on your links, and when one stops working it looks for another and tells you on Home.

**When a link is checked** (the service is asked, with the same small request as when the link was
added; a file is looked for in your music folder):

- **When it doesn't play.** The track carries on from its next source straight away, as always.
  Meanwhile the service is asked about the link. A browser can fail to play something for reasons of
  its own, so only the service's answer counts.
- **When a track plays:** its *other* links, so they're known to work before they're needed.
- **When you ask:** a playlist's ⋯ → **Check links** checks every link of its tracks, one at a time.
  The playlist's header shows how it's going, and how it went.
- **In the background:** four tracks every half hour, those of [shared
  playlists](sharing.md#keeping-the-links-working) first, then the ones checked longest ago. That's
  about 200 tracks a day, so a big library is gone through roughly once a month.
- **When a playlist is shared:** its links are checked, as *Check links* does. A fix to a shared
  playlist's track reaches its page (even one whose updates are off).

Each link is checked **at most once a day**: playing a track again, or checking a playlist again,
doesn't ask again sooner. A link that stopped working and has no replacement yet, or that was
already known not to play here, is checked **once a week**. The exception is a link that just
didn't play: it's checked straight away, and then not again for ten minutes.

**When a link has stopped working**, it's struck through (the track plays from its other sources),
and a replacement is looked for, in this order:

1. **Another copy of the same song in your library** with a link for that source that works (the
   same strict "same song" as [quiet linking](#quietly-when-you-open-a-playlist)).
2. **For a local file:** the music folder, for the file under its new name or folder (a clear match
   only).
3. **A search of that service:** a **clear** match only, and only once the service confirms it plays
   here. Spotify's search needs the [Spotify API key](spotify.md#the-spotify-api-key). SoundCloud
   has no search Playlister can use ([why](#soundcloud)), so for SoundCloud only another copy in
   your library can help.

A replacement found is linked straight away, without asking. If none is found, the link stays
(struck through), and the search is tried again a week later.

**Home → Broken links** lists every link that stopped working:

![Home's Broken links: a Bandcamp track no longer streamed with no replacement yet; a removed YouTube video replaced by a search; a renamed file found again in the music folder; a video replaced from another copy of the song](images/broken-links.webp)

- the track (click its title to play it), the source and what's wrong, and when it was found;
- the old link, and what replaced it: from another copy, found by searching, found elsewhere in
  your music folder, linked by you, or "it plays again";
- for one with no replacement yet, when it's checked again, with **Find…** (search for one
  yourself, or paste a link) and **Look again** (check it now, whatever the week says);
- the sources the track plays from now, or a warning when nothing plays it;
- **✕** takes an entry off the list, and **Clear the fixed ones** takes off every one that's been
  put right (both can be undone). Fixed entries leave the list by themselves after 90 days.

A link already known not to play here, like a Spotify track that was never available in your
country, isn't news: it's checked weekly, in case it plays again, but it isn't listed. Auto-link
finds versions of those.

**A burst of bad answers isn't trusted.** If one service says six links in a row don't play, with
none playing in between, it's likelier that the service is turning Playlister away than that six
links died at once. That answer isn't believed, and checks of that service wait half an hour (a
playlist check says so). The same goes for files when a music folder is only partly there. Checks
also wait whenever a service [asks Playlister to slow down](#when-a-service-says-too-many-requests),
and a file is never declared missing while the music folder itself isn't there (a share that's
away, a drive that isn't mounted).

## Removing a link

Right-click (or press and hold) a source icon → *Remove … link* (or *Unlink local file*), or right-click tracks →
*Remove link ▸* for several at once (with Undo). This works for the Spotify link of a track imported
from Spotify too.

Removed links are remembered: auto-link never suggests them again, and once you've removed a track's
YouTube link, quiet linking leaves that track alone. Adding the same link back yourself forgets that.

## When a service says "too many requests"

Spotify, YouTube, Bandcamp and SoundCloud all ask apps to slow down now and then. Playlister keeps one record of
when each service asked to wait, and everything that talks to that service waits until it's allowed
again instead of asking over and over (which only makes the wait longer):

- auto-link, quiet linking, link checks and the background length/cover fill **pause and carry on
  by themselves**; the progress chip (or the playlist's header) says so ("YouTube asked to slow down ·
  resumes in 20 s");
- a search you're waiting on waits up to 30 seconds; longer waits say how long;
- anything you're waiting on that takes more than a few seconds shows a "Still working…" note with
  the reason.

Spotify can ask for a wait of up to a day; see [Spotify's rate limits](spotify.md#rate-limits).
