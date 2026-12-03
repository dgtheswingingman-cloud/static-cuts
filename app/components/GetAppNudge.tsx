"use client";
import "../styles/mobile.css";

// On a phone's browser (not the Android app, not already on the Home
// Screen): after a few pages, a small bar pointing to /mobile. Android: get
// the app. iPhone: add to Home Screen. Closing it hides it for 30 days.

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

const VIEWS = "sc_app_nudge_views";
const HIDDEN = "sc_app_nudge_hidden_until";

export default function GetAppNudge() {
  const path = usePathname();
  const [os, setOs] = useState<"android" | "ios" | null>(null);

  useEffect(() => {
    const ua = navigator.userAgent;
    const kind = /StaticCutsApp\//.test(ua) ? null : /android/i.test(ua) ? "android" : /iphone|ipod/i.test(ua) ? "ios" : null;
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
    if (!kind || standalone || path?.startsWith("/mobile")) { setOs(null); return; }
    try {
      const views = Number(localStorage.getItem(VIEWS) ?? "0") + 1;
      localStorage.setItem(VIEWS, String(views));
      setOs(views >= 3 && Date.now() > Number(localStorage.getItem(HIDDEN) ?? "0") ? kind : null);
    } catch { setOs(null); }
  }, [path]);

  if (!os) return null;
  function hide() {
    try { localStorage.setItem(HIDDEN, String(Date.now() + 30 * 864e5)); } catch { /* fine */ }
    setOs(null);
  }
  return (
    <div className="app-nudge" role="complementary">
      <span className="app-nudge-text">
        {os === "android" ? <>Get the Static-Cuts app<small>Scrobbling with local files, instant notifications, widget</small></>
          : <>Add Static-Cuts to your Home Screen<small>Opens like an app, with notifications</small></>}
      </span>
      <Link href={os === "android" ? "/mobile#android" : "/mobile#iphone"} onClick={hide}>{os === "android" ? "Get it" : "How"}</Link>
      <button onClick={hide} aria-label="Not now">×</button>
    </div>
  );
}
