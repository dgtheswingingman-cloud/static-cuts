# Google Play: ready to go

Everything for putting the Android app on the Play Store, so it's quick once
the developer account is approved and the trader / company question is
settled (see the chat of 3 Dec 2026).

## Building the Play version
- Actions → **Android app** → Run workflow (branch main). The `play` job
  builds the app bundle; download **Static-Cuts-Play-Store** from the run's
  Artifacts and upload the `.aab` in Play Console.
- It's the `play` version of the app: no self-updater (the store updates it),
  and the site hides buying premium inside it (Play's billing rules).
- **Upload key:** not made yet. Until it is, the bundle is a test build only.
  When it's time: make an upload key and add these GitHub secrets (Settings →
  Secrets and variables → Actions): `PLAY_KEYSTORE_BASE64`,
  `PLAY_KEYSTORE_PASSWORD`, `PLAY_KEY_ALIAS`, `PLAY_KEY_PASSWORD`. Use Play App
  Signing (Google keeps the real signing key).

## Store listing
- **App name:** Static-Cuts
- **Short description (80):** Every song, leak and release, plus a scrobbler that counts your local files.
- **Full description:**
  Static-Cuts is a community archive of every song by the artists you love:
  released, leaked, snippets and the ones only rumoured, with eras, versions
  and where to listen.

  The app adds what a website can't:
  • Phone scrobbling: every song you play is counted, local files and leaks
    included, for Static-Cuts Unwrapped and Your listening
  • Instant notifications for new leaks, snippets and releases from artists
    you follow
  • Now playing: see what a song is in the archive while it plays
  • Home screen widget with your top songs this week
  • Share a song from Spotify, YouTube, SoundCloud, Apple Music or Deezer to
    open it in the archive
  • Local Cuts: tidy the titles, artists, albums and covers of your music
    files automatically

  Static-Cuts never hosts or plays music files.
- **Category:** Music & Audio. **Contact email:** the site's support email.
- **Privacy policy:** https://static-cuts.com/legal (section "The Android app").
- **Graphics needed:** icon 512×512 (public/icon-512.png), feature graphic
  1024×500, at least 2 phone screenshots.

## Play Console forms
- **Notification access** (NotificationListenerService): used only to see
  what music apps are playing for scrobbling and now playing; it never reads
  notification text. Shown with a clear explanation before Android's screen.
- **Data safety:** collects email/account (account), music listening history
  (app functionality, personalisation; not shared, deletable in Settings →
  Your data), device push token (notifications). Data encrypted in transit.
  No ads, no data sold.
- **Content rating:** no violence or gambling; user-generated content
  (comments) with reporting and moderation.
- **Target audience:** 18+ (leaked music, explicit lyrics in titles).
- **Testing:** new personal accounts need a closed test with 12+ testers for
  14 days before production.
