# Sharing a playlist

Share a playlist with people who don't have Playlister: it becomes a web page of its own, at an
address you send them. The page lists the tracks and plays them right there, from YouTube,
SoundCloud or Spotify, one after another. Each track also links to wherever it is online. Tracks
with no working link online get one looked for when you share the playlist; any still without one
are listed too, marked **Not online**.

The page goes to a storage bucket of yours (Amazon S3, Cloudflare R2, Backblaze B2, MinIO…), set up
once. Or download the page as a file and send it, or put it on any website yourself: no bucket
needed.

![A shared playlist's page, "Autumn Rain": its tracks with their Spotify, YouTube and Bandcamp links, one marked "Not online", and the player at the bottom playing "Overcast" from YouTube, with a button to play it from Spotify instead](images/share-page.webp)

- [Sharing one](#sharing-one)
- [Links for tracks that aren't online](#links-for-tracks-that-arent-online)
- [Keeping the links working](#keeping-the-links-working)
- [What's on the page](#whats-on-the-page)
- [Setting up where pages go](#setting-up-where-pages-go)
- [Downloading the page instead](#downloading-the-page-instead)
- [What's online, and who can see it](#whats-online-and-who-can-see-it)
- [Limits](#limits)
- [Troubleshooting](#troubleshooting)

## Sharing one

On a playlist, the **Share** button (beside ⋯; on a phone, ⋯ → *Share…*) opens the Share window:

- It says what the page will hold: how many tracks play in it, how many only link out (Bandcamp, or
  videos their owner keeps on YouTube), and how many are only on your computer or only have links
  that stopped working.
- The first time, it asks where pages go ([below](#setting-up-where-pages-go)). After that,
  **Share** puts the page up and copies its link, then checks the playlist's links and looks for
  links for the tracks that have none working online ([below](#links-for-tracks-that-arent-online)).
- Once shared, the window shows the link (**Copy**, **Open**), whether the page is up to date, and
  **Update the page when the playlist changes** (on at first): the page is put up again when what
  it shows changed (the playlist renamed, tracks added, removed or moved, links fixed), once your
  library has been still for a minute. A run of changes (a playlist's links being checked and
  fixed, tracks dragged about) is one upload, and it's never more than ten minutes late.
- Turned off, the page keeps the playlist as it showed it (its name, description and tracks), and
  the window says when the playlist has changed since, with **Update now**. Its links are still
  [kept working](#keeping-the-links-working) either way.
- The address stays the same for as long as the playlist is shared, whatever changes.
- **Stop sharing** deletes the page: its link stops working for everyone. Sharing it again later
  gives it a new address.
- **Preview** opens the page as it would be, from Playlister, without sharing anything.

![The Share window for "Sunday Morning" just after sharing it: 11 of its 16 tracks play in the page and 5 more link out; its 37 links were checked and all work, and a link was found for the one track that wasn't online ("Under the Elder Tree", on YouTube), linked in the library and on the page; the page's link with Copy and Open, up to date, and updated when the playlist changes (links that stop working are fixed on it either way)](images/share-dialog.webp)

The Share button is tinted while a playlist is shared. Every shared page is also listed in
**Settings → Sharing playlists**, to open, copy or stop sharing, including those whose playlist
you've since deleted (they stay online until you stop sharing them).

## Links for tracks that aren't online

Right after a playlist is shared, Playlister first checks its links (as ⋯ → [Check
links](sources-and-playback.md#links-that-stop-working) does, after any other check under way),
so what stopped working is replaced before anyone opens the page. Then it goes through its tracks
that still have no working link online (only a local file, no link at all, or links that stopped
working with no replacement) and looks for one, a track at a time, in the background:

1. **Another copy of the song** in your library with a link that works: that link.
2. Else a search of **YouTube**, then **Spotify** (with the [API key](spotify.md)), then
   **Bandcamp**, stopping at the first that has a **clear match that plays**: the same rules link
   health uses for a replacement (the title, the artist and the length must agree; an unsure match
   is left alone). A link you removed from a track is never put back. SoundCloud isn't searched
   (it has nothing Playlister can search with).

What's found is linked to the track in your library (it plays from there in Playlister too, and
an entry about its broken link on Home's *Broken links* shows what replaced it), and the page is
put up again with it, even with its updates off. The Share window says how it's going (*Checking
its links…*, then *Looking for links…*) and what came of it: how many links it checked and how
many had stopped working, and the links found, by title and source; tracks with no clear match
stay marked **Not online** on the page. **Look again** (in the Share window, while some are left)
checks and looks once more, for instance after you added tracks, or when a service asked
Playlister to wait (it stops there, and says so).

## Keeping the links working

Links stop working: videos are taken down, albums leave Spotify, Bandcamp pages go.
[Link health](sources-and-playback.md#links-that-stop-working) checks your links and replaces
those that stopped, and shared pages follow what it does:

- **Shared playlists' tracks are checked first** in its background checks (visitors may play
  tracks you never do), and a playlist's links are all checked when it's first shared.
- **A fix reaches every page with that track**, since a page is made from your library: the new
  link goes up, and a link that stopped working with no replacement comes off (the track then
  links to its other sources, or shows **No working link**). Pages that don't have the track are
  left alone.
- **Pages with updates off get these fixes too**, and only these: they keep the playlist's name,
  description and tracks as they showed them.
- Fixes go up with the rest of the page's changes, once your library has been still for a minute,
  so a playlist's links being checked and fixed one after another is one upload.

A visitor's page can't tell Playlister that something didn't play for them (it's a file in a
bucket, with nothing to send to): what keeps it working is these checks.

## What's on the page

- The playlist's name, description, number of tracks and length, and up to four album covers.
- Each track: its title, artist, album, length, cover, and an icon for each place it's online
  (Spotify, YouTube, SoundCloud, Bandcamp) that opens it there. Only links that work: those
  [found broken](sources-and-playback.md#links-that-stop-working) are left out.
- **Play** (or a click on a track) plays it in the page, in a player at the bottom, and the next
  track follows when it ends. Each track plays from YouTube, SoundCloud or Spotify, the first of
  those it has; the player has a button for each it has, to switch, and the choice is remembered in
  that browser for the next tracks. A video YouTube won't play there is played from the track's
  other source, or skipped.
- Tracks with nothing online (and no clear match found for them): **Not online** (only a file on
  your computer: the file itself is never shared) or **No working link** (its links stopped
  working).
- Light or dark, as the visitor's device is set; it fits a phone.
- Without JavaScript, it's still the list, with its links.

## Setting up where pages go

Any storage that speaks Amazon S3's API works. You need a bucket whose files anyone can open (that's
what makes the pages viewable), and a key that may put and delete files in it. Set it up in the
Share window the first time, or in **Settings → Sharing playlists**:

| Field | What goes in it |
| --- | --- |
| **Endpoint** | The storage's S3 API address (not for Amazon S3) |
| **Bucket** | The bucket's name |
| **Folder** | Optional: where in the bucket the pages go (`playlists`), if the bucket holds other things |
| **Region** | Amazon S3: the bucket's region (`eu-west-1`…; `us-east-1` if blank). Others: usually blank |
| **Public address** | Where the bucket's files can be opened, if that isn't the storage's own address: Cloudflare R2's `r2.dev` address, or a domain of your own |
| **Access key ID**, **Secret access key** | The key. Saved on the computer running Playlister, in `settings.json`, and never sent to the page (leave them blank when changing other fields, to keep the saved ones) |

**Saving checks it:** Playlister puts a small file in the bucket, opens it from its public address
as a visitor would, and deletes it. If it can't put the file, it says why (wrong key, no such
bucket, wrong region…) and nothing is saved. If the file can't be opened by anyone, or the key
can't delete, it's saved with a warning saying so. **Check** (in Settings) runs the same test again.

### Cloudflare R2

1. In Cloudflare's dashboard, **R2 → Create bucket**.
2. In the bucket's **Settings**, turn on its public **r2.dev** address (*Public Development URL*),
   or connect a domain of your own. Copy the address (`https://pub-….r2.dev`).
3. **R2 → Manage API tokens → Create API token**, with **Object Read & Write** permission for that
   bucket. It shows the **Access Key ID**, the **Secret Access Key** (once) and the S3 endpoint
   (`https://<account id>.r2.cloudflarestorage.com`).
4. In Playlister, choose **Cloudflare R2** and fill in the endpoint, the bucket (or paste the
   endpoint with the bucket's name at the end, as R2 shows it), the public address and the keys.

Cloudflare limits how many requests an `r2.dev` address answers; for pages many people open, a
domain of your own is better.

### Amazon S3

1. Create a bucket. Under **Block Public Access settings for this bucket**, untick *Block all public
   access* (or at least the two about bucket policies), and confirm.
2. In the bucket's **Permissions → Bucket policy**, let anyone read the pages' folder (here
   `playlists`; change `my-bucket` to your bucket's name):

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Principal": "*",
         "Action": "s3:GetObject",
         "Resource": "arn:aws:s3:::my-bucket/playlists/*"
       }
     ]
   }
   ```

3. In **IAM**, create a user (no console access) with a policy that only lets it put and delete in
   that folder:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": ["s3:PutObject", "s3:DeleteObject"],
         "Resource": "arn:aws:s3:::my-bucket/playlists/*"
       }
     ]
   }
   ```

4. The user's **Security credentials → Create access key** gives the two keys.
5. In Playlister, choose **Amazon S3**: the bucket, the folder (`playlists`), the region and the
   keys. Pages are at `https://my-bucket.s3.<region>.amazonaws.com/playlists/…`, unless you enter
   another public address (a CloudFront distribution, say).

### Backblaze B2

1. **Create a Bucket**, with *Files in Bucket are* **Public**. Its page shows its S3 **Endpoint**
   (`s3.us-west-004.backblazeb2.com`).
2. **Application Keys → Add a New Application Key**, for that bucket, with Read and Write access.
   Copy the **keyID** and **applicationKey** (shown once).
3. In Playlister, choose **Backblaze B2**: the endpoint, the bucket and the keys (the region is read
   from the endpoint).

### MinIO, and others

Choose **Other**: the endpoint (`https://minio.example.com`, or `http://192.168.1.5:9000`), the
bucket and the keys; the region only if the storage asks for one. The bucket (or its folder) must
let anyone read: with MinIO, `mc anonymous set download myminio/my-bucket/playlists`. Wasabi,
DigitalOcean Spaces, Garage, SeaweedFS and the like work the same way.

YouTube won't play in a page opened from an IP address (`http://192.168.1.5:9000/…`), only from a
name: give the storage a name (and use it as the public address), or visitors can still play from
Spotify and SoundCloud, and open every link.

## Downloading the page instead

**Download** in the Share window saves the page as one `.html` file, covers inside: send it, or put
it on any website. It's the same page, as it is now (it doesn't update). Opened straight from a
computer's disk rather than from a website, YouTube's player won't play in it; the links work
either way.

## What's online, and who can see it

- **What goes up:** the page (the playlist's name and description; each track's title, artist,
  album, length and working links), and the covers of local files' albums, next to it in a
  `covers/` folder (other covers are linked from Spotify's, Bandcamp's or YouTube's image servers).
  Nothing else: not your music files, not their paths, not your play counts or other playlists.
- **Who can see it:** anyone with the link. Its address ends in ten random characters, nobody would
  guess it, and the page asks search engines not to list it, but whoever has the link can pass it
  on. Treat it as public.
- **Visitors:** their browser loads the covers from those image servers, and the players from
  YouTube (in its privacy-enhanced mode), SoundCloud or Spotify once they press Play. The page
  remembers which service they chose to play from, in their own browser. It has no analytics.
- **Your storage:** only Playlister's key writes to it; the page itself never sends anything there.
- **Credentials:** the key is in `settings.json`, in backups if you tick *Include credentials*.
  Which pages are shared (`shares.json`) is in backups too, so a restored library keeps updating
  them.

## Limits

- **Spotify** plays 30 seconds of each track for visitors who aren't signed in to Spotify in that
  browser (full tracks when they are). The page says so when it plays one.
- **Bandcamp** tracks are links: Bandcamp's own player needs a track number the page doesn't have.
- **A video whose owner keeps it on YouTube** is a link, not played in the page.
- Updates follow once your library has been still for a minute (ten minutes at most), while
  Playlister is running. Pages already shared stay online if
  you remove the storage settings (Playlister can't update or delete them until it's set up
  again), or if Playlister stops.
- Changing the storage (another bucket or folder) doesn't move pages already shared: their Share
  window says so, and sharing again puts the page in the new place, at a new address.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| *The storage doesn't know that access key ID* / *The secret access key doesn't go with…* | Copy the keys again (the secret is only shown once when it's made: make a new key if it's lost) |
| *There's no bucket called … there* | Check the bucket's name and the endpoint (R2: the account's endpoint; B2: the bucket's own region) |
| *The bucket is in another region: eu-west-1* | Enter that region (Amazon S3) |
| *Those keys aren't allowed to upload in …* | The key needs write access to that bucket (and folder) |
| *Uploading works, but what's uploaded can't be opened at …* | The bucket isn't public: see its provider's steps above. On R2, enter the `r2.dev` address as the public address |
| *Those keys can't delete* | Give the key delete permission too, or pages you stop sharing stay online |
| *This computer's clock is off* | Set the computer's clock right (the storage refuses requests more than 15 minutes out) |
| The page opens, but YouTube says *This video is unavailable* for every track | The page's address is an IP address: see [MinIO, and others](#minio-and-others) |
| *Couldn't update it* in the Share window | The storage didn't take it (the message says why); it's tried again every 10 minutes, or press **Update now** |
