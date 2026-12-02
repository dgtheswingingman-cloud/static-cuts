# Static-Cuts for Android

The website in an app, plus a built-in scrobbler: with notification access,
it notices what music apps are playing (Spotify, local files in Spotify, other
players) and logs each play to your Static-Cuts account, so your stats and
Unwrapped count everything, leaks included, without Last.fm.

- `MainActivity`: static-cuts.com full screen; other sites open in the browser.
- `PlayListener`: reads the playing song from Android's media sessions. A play
  counts after half the song or 4 minutes (songs over 30 seconds).
- `PlayQueue`: keeps plays on the phone until they're sent (works offline),
  to the `scrobble` edge function with the phone's own key.
- `Bridge`: `window.StaticCutsApp` for the site (Settings → Phone scrobbling).

Built by GitHub Actions (`.github/workflows/android.yml`); the APK is attached
to each run. Signed with `static-cuts-sideload.keystore` so updates install
over each other; the Play Store will need its own key (as a GitHub secret).
