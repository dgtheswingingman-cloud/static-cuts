"use client";
import "../styles/pages.css";
import "../styles/mobile.css";

// /mobile: Static-Cuts on phones (owner, 3 Dec). Android: the app (direct
// download for now; Play Store later). iPhone: add the site to the Home
// Screen (works like an app, with notifications); App Store app later.

import { useEffect, useState } from "react";
import Link from "next/link";

const APK = "https://github.com/dgtheswingingman-cloud/static-cuts/releases/download/android-latest/Static-Cuts.apk";

export default function MobilePage() {
  const [os, setOs] = useState<"android" | "ios" | "other">("other");
  const [inApp, setInApp] = useState(false);
  const [homeScreen, setHomeScreen] = useState(false);
  useEffect(() => {
    const ua = navigator.userAgent;
    setOs(/android/i.test(ua) ? "android" : /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1) ? "ios" : "other");
    setInApp(/StaticCutsApp\/Android/.test(ua));
    setHomeScreen(window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true);
  }, []);

  const android = (
    <section className={`pg-box mb-card${os === "android" ? " mb-here" : ""}`} id="android">
      <h2>Android</h2>
      {inApp ? <p className="mb-done">You&apos;re in the app already. Updates are offered when you open it.</p> : (
        <>
          <p>The Static-Cuts app: everything on the site, plus</p>
          <ul className="mb-list">
            <li><b>Phone scrobbling</b>: every song you play is counted, local files and leaks too, for Unwrapped and Your listening</li>
            <li><b>Instant notifications</b> for new leaks and releases from artists you follow</li>
            <li><b>Now playing</b>: what the song is in the archive while it plays</li>
            <li><b>Home screen widget</b>, <b>Share to Static-Cuts</b> and <b>automatic Local Cuts</b></li>
          </ul>
          <a className="st-btn mb-get" href={APK}>Download for Android</a>
          <ol className="mb-steps">
            <li>Open the downloaded file. If Android asks, allow installing from your browser.</li>
            <li>Tap <b>Install</b>, open it and log in.</li>
            <li>For scrobbling: Settings → Phone scrobbling → Turn on. If Android says the app was denied access, open your phone&apos;s Settings → Apps → Static-Cuts → ⋮ → <b>Allow restricted settings</b>, then try again.</li>
          </ol>
          <p className="mb-note">Coming to the Google Play Store. The app updates itself until then.</p>
        </>
      )}
    </section>
  );
  const iphone = (
    <section className={`pg-box mb-card${os === "ios" ? " mb-here" : ""}`} id="iphone">
      <h2>iPhone</h2>
      {homeScreen ? <p className="mb-done">You&apos;ve got it on your Home Screen already. Turn on pop-up alerts in Settings to get notifications.</p> : (
        <>
          <p>Add Static-Cuts to your Home Screen: it opens full screen like an app and can send you notifications.</p>
          <ol className="mb-steps">
            <li>Open <b>static-cuts.com</b> in <b>Safari</b>.</li>
            <li>Tap <b>Share</b> (the square with an arrow), then <b>Add to Home Screen</b>.</li>
            <li>Open it from your Home Screen, log in, then Settings → <b>Pop-up alerts on this device</b>.</li>
          </ol>
          <p className="mb-note">An App Store app is on the way. iPhone doesn&apos;t let apps see what other apps are playing, so phone scrobbling is Android only; on iPhone, link Last.fm in Settings instead.</p>
        </>
      )}
    </section>
  );
  return (
    <div className="wrap pg-page mb-page">
      <h1 className="detail-name page-title pg-title">On your phone</h1>
      <p className="pg-lead">Static-Cuts works in any browser. On a phone it&apos;s better as an app.</p>
      {os === "ios" ? <>{iphone}{android}</> : <>{android}{iphone}</>}
      <p className="mb-note">On a computer? There&apos;s a <Link className="text-link" href="/desktop">desktop app</Link> too.</p>
    </div>
  );
}
