# Spotify Sync

Keep your playlists the same in Playlister and on Spotify, both ways. Add or remove a track on
Spotify (on your phone, say) and Playlister follows; do it in Playlister and Spotify follows. The
order too. Tracks Spotify doesn't have (your own files, YouTube videos, Bandcamp tracks) stay in
Playlister, in the same playlists: on Spotify, those playlists simply don't have them.

- [What it needs](#what-it-needs)
- [Starting with it](#starting-with-it)
- [Tracks Spotify greys out](#tracks-spotify-greys-out)
- [How it syncs](#how-it-syncs)
- [Names, and never two of one](#names-and-never-two-of-one)
- [When something's off](#when-somethings-off)
- [Turning it on for a library you have](#turning-it-on-for-a-library-you-have)
- [Turning it off, and back on](#turning-it-off-and-back-on)
- [What it can't do](#what-it-cant-do)

## What it needs

- **Your own Spotify app** (Spotify's developer dashboard: free, a couple of minutes, once; the
  steps are shown in Playlister), whose owner has **Spotify Premium**: Spotify's rule for personal
  apps since February 2026. See [Spotify → The Spotify API key](spotify.md#the-spotify-api-key).
- **Your Spotify account connected** through it, allowing Playlister to read and change your
  playlists (it only ever changes the ones you sync). An account connected before Spotify Sync
  existed is asked to connect again.
- **Playlister running**: it syncs while it runs, and catches up when it starts again.

Without Premium, start from a [Spotify export](user-guide.md#importing-a-newer-spotify-export)
instead: it needs neither.

## Starting with it

When you first open Playlister, and when you **Start over** (Settings), there are three ways to
begin: **Sync with Spotify**, a Spotify export, or nothing. With Sync:

1. Set up what it needs, if it isn't (each step is a button: your Spotify app, then your account).
2. Choose **All of them**, which is "sync all" (playlists you make later, on Spotify or in
   Playlister, are synced too), or **Only those I choose**, and tick them. A long list has a search,
   and *Select all* takes what it finds.
3. Under **Options**, if the defaults don't suit you: whether playlists Playlister makes on
   Spotify (ones you make in Playlister, with sync all) are private or public, and what happens
   here to a synced playlist you delete on Spotify: it moves to a **Deleted in
   Spotify** folder (the default, to look over), is deleted here too, or stays as it is. See
   [Deleted on Spotify](#deleted-on-spotify).

![Sync with Spotify on the welcome screen: "All of them (24)" or "Only those I choose", four playlists ticked (Night Drive, Sunday Morning, Deep Focus, Road Trip), a note that everything in them comes in, the options folded away, and "Sync 4 playlists"](images/sync-start.webp)

Playlister opens straight away; your playlists come in one after another (Home shows how far it
is), into a folder named **Synced from Spotify**. Move them out of it if you like: they stay
synced.

Only playlists you made, or collaborate on, can be synced: since February 2026 Spotify doesn't
let apps like Playlister read the tracks of playlists other people made, even ones you follow.
**Missing a playlist?** under the list says which aren't listed. Copy one into a playlist of your
own on Spotify to sync it.
**Liked Songs** aren't synced.

Each playlist is checked first (a few seconds for a long list). The ones that don't sync quite as
they are say why in the list, and *Show them* narrows it to those: tracks Spotify greys out (see
below), Spotify's own local files (they come in, ready to link to your files, but Playlister leaves their order on
Spotify as it is), podcast episodes (left out).

## Tracks Spotify greys out

A track removed from Spotify (greyed out in its apps: a release taken down, say much of John
Zorn's) is still in your playlists there, but Spotify's API gives Playlister an empty entry for it:
no name, no id. So **syncing can't bring those tracks in.** Your **Spotify export** has them, by
name: to have them here (and have Playlister find them on YouTube, Bandcamp or in your files),
start from the export instead, with **Then sync these playlists with Spotify** ticked (when you
first open Playlister, or in Start over). The export comes in, then the sync's setup opens with each
playlist paired with its Spotify one: the greyed-out tracks stay here, and sync leaves them alone,
here and on Spotify. The more recent the export, the cleaner that first sync (the window says the
date of its newest change; going by Spotify brings in what changed there since).

And a synced track that Spotify greys out later isn't taken as removed: it stays here, as
Playlister's own (on Spotify its empty entry stays as it is). If Spotify has it again one day, it's
synced again, one of it on each side.

## How it syncs

- **Tracks added or removed** on either side are added or removed on the other. Both added the
  same track: it's there once. A song in a playlist twice is kept twice.
- **The order**: when you reorder on Spotify, Playlister takes Spotify's order (its own tracks keep
  their places); when you reorder in Playlister, or on both sides, Spotify takes Playlister's.
- **The name and description** follow too, from whichever side changed them (Playlister's, if both
  did): the playlist is renamed, never made again under its new name. See
  [Names, and never two of one](#names-and-never-two-of-one).
- **When**: Playlister looks at Spotify every five minutes (two requests, for all your
  playlists), and sends its own changes once you've stopped changing things for a minute (a run of
  changes goes as one). Opening a synced playlist checks Spotify for it at once, and a playlist's
  ⋯ menu has **Sync with Spotify now**.
- **A track you add here that has no Spotify link** (a file, a YouTube video) gets one looked for,
  a few tracks at a time: another copy of it in your library, or a clear match on Spotify that
  plays (the same rules as [link health](sources-and-playback.md#links-that-stop-working); it
  needs your Spotify app's key). Found, it reaches Spotify; not found, it stays here only.
- **New playlists**, with sync all: made on Spotify, they come into Playlister; made in
  Playlister, they're made on Spotify (private or public, as you chose). Without sync all, your new
  Spotify playlists are offered on Home (**Sync it** or **Not now**), and a playlist's ⋯ menu has
  **Sync with Spotify…** for one of Playlister's.
- **A synced playlist you delete in Playlister** is renamed `DELETED_<its name>` on Spotify:
  Spotify's API can't delete a playlist, so you can see it there and delete it yourself.
- **A synced playlist deleted on Spotify** stops syncing and, as you chose, moves to **Deleted in
  Spotify**, is deleted here too, or stays as it is; Home says so. See
  [Deleted on Spotify](#deleted-on-spotify).
- **Stop syncing one** (its ⋯ menu, or Settings → Spotify Sync): it stays on both sides as it is.

A synced playlist's header says **Synced with Spotify**. Settings → **Spotify Sync** lists them,
with sync all, private or public, what happens to ones deleted on Spotify, **Add playlists…**,
**Sync now** and **Turn off**.

![Settings → Spotify Sync: on; sync all, private or public, and Deleted on Spotify: Move to "Deleted in Spotify"; the three synced playlists, one waiting for your OK; Add playlists, Sync now and Turn off](images/sync-settings.webp)

### Deleted on Spotify

What happens here to a synced playlist you delete on Spotify (chosen when you start, and in
Settings → Spotify Sync):

- **Move to "Deleted in Spotify"** (the default): it goes into a folder of that name, with its
  tracks, to look over. Delete it, or move it out to keep it (it isn't synced any more: its ⋯ menu's
  **Sync with Spotify…** makes it a new Spotify playlist, or uses the old one if you recovered it there).
- **Delete here too**.
- **Keep as it is**: where it is, not synced any more.

Playlister only takes a playlist as deleted when it's missing from a complete list of your Spotify
playlists, and still missing a couple of minutes later (Spotify's list can lag behind, or blink).
Right after you restore a backup, one missing on Spotify is kept here as restored, whatever the
setting (and one Playlister had renamed `DELETED_…` gets its name back there).
Set to delete, **three or more** gone at once aren't deleted: they move to Deleted in Spotify, and
Home asks (**Delete them here too** or **Keep them**). A list of your playlists that Spotify gives
short is never taken as anything deleted.

Spotify's own local files in a synced playlist (songs you added to Spotify from your computer)
come into Playlister as tracks of their own, ready to [link to your files](sources-and-playback.md#local-files).
Spotify's API can't add or move them, so in such a playlist Playlister adds new tracks at the end
on Spotify and leaves Spotify's order as it is.

**Importing a newer Spotify export** still works while sync is on, but leaves synced playlists
alone (sync has them more recently than any export): it says how many it left out.

## Names, and never two of one

A synced playlist and its Spotify one are paired by Spotify's id for it, not by name, so either can be
renamed. Playlister also keeps the names of your Spotify playlists (read again every few minutes),
so that neither side ends up with a playlist twice:

- **Renaming a synced playlist** to a name another of your Spotify playlists has is refused, and so
  is making one by such a name with sync all. Upper and lower case count as the same. If the name
  was taken on Spotify in the last few minutes, the new name stays here, Settings → Spotify Sync
  says so, and it's sent once either is renamed.
- **The same name on both sides, neither synced** (you made "Gym" on your phone and here): with sync
  all, they're joined, each getting the other's tracks, nothing removed. The same goes for a
  playlist you add from Spotify, or sync from its ⋯ menu.
- **When it isn't clear**, Home asks: a playlist here whose name Spotify has already (**Join them**
  or **Don't sync it**), or a new Spotify playlist with the name of one here.
- **Stopped syncing one, and syncing it again**: it's the same Spotify playlist as before, even
  renamed since.
- **Spotify's answer lost while making a playlist**: Playlister looks for it there before making
  another.

If you give two playlists the same name on Spotify yourself, Playlister follows: they're two
playlists, each synced with its own.

## When something's off

**A lot removed at once waits for you.** If a sync would remove more than 25 tracks from a
playlist on either side, and more than a fifth of it, it doesn't: Home shows what it would do, with **Remove
them** (go ahead, on both sides) or **Keep everything** (nothing removed: each side gets the
other's tracks).

![Home's Spotify Sync: "Deep Focus: syncing would remove 36 tracks here (removed on Spotify). That's a lot at once, so it waits for you", with Remove them and Keep everything; "New on Spotify: Gym (14 tracks)", with Sync it and Not now; and "Deleted on Spotify: Sunday Morning, so moved to Deleted in Spotify here, to look over", with OK](images/sync-home.webp)

**Nothing is ever taken from a failed read, or a write cut short.** A playlist Spotify lists short
of its tracks isn't "empty": the sync stops there. And if a change to Spotify is cut off halfway
(say Spotify stops answering in the middle of rewriting a long playlist), the next sync merges both
sides, removing nothing, rather than take what didn't get there for removed. Spotify's side is
always read before anything is written to it, even when its list of your playlists says nothing
changed (that list can lag behind your phone).

**When Spotify answers wrong, sync pauses**, says why on Home and in Settings, changes nothing on
either side meanwhile, and tries again by itself (**Try now** tries at once):

| What it says | What it means | What to do |
| --- | --- | --- |
| *Spotify isn't answering* | Spotify is down or unreachable (twice in a row) | Nothing: it tries again every 10 minutes |
| *Spotify answered in a way Playlister doesn't expect … Spotify may have changed its API* | An answer Playlister doesn't recognise: Spotify has changed its playlist endpoints before (February 2026) | Update Playlister, if there's a newer one; it tries again every 30 minutes |
| *Spotify signed Playlister out* | Your account's sign-in expired or was removed | Settings → Spotify → connect your account again |
| *Spotify refused* | Not allowed: your account isn't listed in your Spotify app's *User Management*, or the app's owner lost Premium | Connect again; check the app's settings and Premium |
| *Spotify asked Playlister to wait* | Too many requests | Nothing: it waits as long as Spotify said |
| *The Spotify account connected … isn't the one your playlists sync with* | You connected another Spotify account (its playlists would all look deleted, and yours would go to it) | Connect the account you synced with again, or **Sync with this account instead…**: your playlists stop syncing with the old one (left as they are there) and you pair them with this one |

## Turning it on for a library you have

Started from an export, or from nothing? **Settings → Spotify Sync → Turn on sync…**:

1. Each of your playlists is paired with the Spotify playlist of the same name, if there is one;
   change any to **a new Spotify playlist** (if Spotify has none of that name) or **Don't sync**. *Make them on Spotify* does it for
   all those without one at once.
2. **Where they differ**: choose which side wins where they differ now:
   - **Go by Spotify**: Playlister's playlists become what Spotify has (tracks Spotify can't
     have stay).
     Changes you made here since, tests for instance, are undone;
   - **Go by Playlister**: Spotify's become what you have here; changes made on Spotify since
     are undone;
   - **Keep both**: each gets what the other has; nothing is removed.

   Then sync all, private or public, and what happens to ones deleted on Spotify.
3. **Review**: what changes in all, then for each playlist what would be added and removed, here
   and on Spotify,
   by name, before anything is. **Turn on sync** does it.

Your playlists stay where they are (no folder is made).

## Turning it off, and back on

**Turn off** leaves every playlist as it is, on both sides; they stop following each other.
**Turn back on…** merges each one both ways: what either side got while sync was off reaches the
other, and nothing is removed (a track removed on one side while it was off comes back from the
other: remove it again). It shows what that changes first.

## What it can't do

- Sync playlists other people made, or Liked Songs (above).
- Bring in tracks Spotify greys out ([above](#tracks-spotify-greys-out): a Spotify export can).
- Make folders on Spotify: Spotify's API doesn't do folders, so synced playlists sit at the top of
  your Spotify library.
- Delete a playlist on Spotify (renamed `DELETED_…` instead).
- Rename a collaborative playlist someone else owns: only its owner can. Its tracks sync; a new
  name or description given here stays here (Settings → Spotify Sync notes it), and one deleted
  here just stops syncing.
- Keep Spotify's "date added" for tracks when Playlister rewrites a playlist's order there (a
  reorder, or removing one copy of a song that's in twice): they're added again, in the new order.
- Run when Playlister doesn't: changes wait until it does.

How much it asks of Spotify: the first sync reads each playlist once (100 tracks a request), then
about 25 requests an hour while nothing changes, and a few for each change. What it sends and keeps:
[Your data and privacy](data-and-privacy.md#what-leaves-your-computer).
