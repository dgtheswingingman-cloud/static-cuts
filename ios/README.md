# Static-Cuts for iPhone (parked)

A start on the App Store app, kept building so it's ready when the Apple
developer account is (owner, 3 Dec 2026). Until then, iPhone users add the
site to their Home Screen (static-cuts.com/mobile).

- **Build:** Actions → **iPhone app** → Run workflow. It makes the Xcode
  project with XcodeGen and builds for the iPhone simulator on GitHub's Mac
  machine (no signing), just to prove it compiles.
- **Now:** the site full screen, pull to refresh, Spotify log-in kept inside,
  other links open outside; user agent `StaticCutsApp/iOS/x` (the site hides
  buying premium there).
- **Before submitting** (Apple rejects plain website apps): instant
  notifications (Firebase with an APNs key), a home screen widget, Share to
  Static-Cuts (share extension), Local Cuts via the Files app.
- **To publish:** Apple Developer Program (£79/year), then an App Store Connect
  API key added as GitHub secrets for signing and uploading (never in the repo).
- No scrobbling: iPhone doesn't let apps see what other apps are playing.
