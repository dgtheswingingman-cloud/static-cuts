"use client";

// Settings: the Static-Cuts Android app's extras (owner, 2 Dec).
//   * Phone scrobbling: the app notices what music apps are playing and logs
//     each play to your account, local files included.
//   * Notifications: real phone notifications for what the bell shows (new
//     leaks and releases from artists you follow, messages...).
//   * Now playing: while a song plays, a quiet notification says what it is
//     in the archive ("Leaked 2019 · 3 other versions").
//   * Pointers to the home screen widget, Share to Static-Cuts and automatic
//     Local Cuts.
// All of them use one key for this phone, made here and handed to the app.
// Outside the app this explains where to get it.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

type AppBridge = {
  version(): string; scrobbleStatus(): string; linkScrobbling(key: string): void;
  unlinkScrobbling(): void; openAccessSettings(): void; flush(): void;
  // Newer app versions (0.1.2x+).
  setScrobbling?(on: boolean): void; setNotify?(on: boolean): void; setNowInfo?(on: boolean): void;
};
type Status = {
  linked: boolean; access: boolean; queued: number; sent: number; lastError: string | null; lastSentAt: string | null; nowPlaying: string | null;
  scrobbling?: boolean; notify?: boolean; notifyAllowed?: boolean; nowInfo?: boolean;
};
type Latest = { artist: string; title: string; played_at: string }[];

const APK = "https://github.com/dgtheswingingman-cloud/static-cuts/releases/download/android-latest/Static-Cuts.apk";
const bridge = (): AppBridge | null =>
  typeof window !== "undefined" ? ((window as unknown as { StaticCutsApp?: AppBridge }).StaticCutsApp ?? null) : null;

export default function PhoneScrobbling() {
  const [inApp, setInApp] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [latest, setLatest] = useState<Latest | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const refresh = useCallback(() => {
    const b = bridge();
    if (b) { try { setStatus(JSON.parse(b.scrobbleStatus())); } catch { /* old app */ } }
    supabase.rpc("rpc_my_play_chart", { p_from: new Date(Date.now() - 7 * 864e5).toISOString(), p_to: new Date(Date.now() + 6e4).toISOString(), p_limit: 1 })
      .then(({ data }) => setLatest(((data as { latest?: Latest } | null)?.latest) ?? []));
  }, []);

  useEffect(() => {
    setInApp(!!bridge());
    refresh();
    // Back from Android's settings screens, and every few seconds while open.
    window.addEventListener("staticcuts-app-resume", refresh);
    const t = setInterval(refresh, 8000);
    return () => { window.removeEventListener("staticcuts-app-resume", refresh); clearInterval(t); };
  }, [refresh]);

  // A key for this phone, if it hasn't got one yet.
  async function ensureLinked(): Promise<boolean> {
    const b = bridge();
    if (!b) return false;
    if (JSON.parse(b.scrobbleStatus()).linked) return true;
    setMsg(null);
    const { data, error } = await supabase.rpc("rpc_scrobble_key_create", { p_label: "Android phone" });
    if (error || !data) { setMsg(error?.message ?? "Couldn't link this phone."); return false; }
    b.linkScrobbling(data as string);
    return true;
  }
  async function scrobbleOn() {
    const b = bridge();
    if (!b || !(await ensureLinked())) return;
    b.setScrobbling?.(true);
    if (!JSON.parse(b.scrobbleStatus()).access) b.openAccessSettings();
    refresh();
  }
  function scrobbleOff() {
    const b = bridge();
    if (!b) return;
    // Newer apps keep the phone linked (notifications still work); older ones unlink.
    if (b.setScrobbling) b.setScrobbling(false); else b.unlinkScrobbling();
    refresh();
  }
  async function toggle(which: "notify" | "nowInfo", on: boolean) {
    const b = bridge();
    if (!b) return;
    if (on && !(await ensureLinked())) return;
    if (which === "notify") b.setNotify?.(on); else b.setNowInfo?.(on);
    // Now playing needs the same access as scrobbling.
    if (which === "nowInfo" && on && !JSON.parse(b.scrobbleStatus()).access) b.openAccessSettings();
    refresh();
  }

  const newApp = !!bridge()?.setScrobbling;
  const scrobbling = !!status?.linked && (status.scrobbling ?? true);
  const on = scrobbling && status?.access;
  return (
    <>
      <div className="st-conn" id="scrobbling">
        <span className="st-logo st-scrobble" aria-hidden="true">▶</span>
        <span className="st-conn-text">
          <strong>{inApp ? "Phone scrobbling" : "Static-Cuts for Android"}</strong>
          {!inApp && <span><b>Android app only.</b> Logs every song you play on your phone (Spotify and local files too) so Unwrapped and Your listening count it all, plus instant notifications, now playing info, a home screen widget, Share to Static-Cuts and automatic Local Cuts.{" "}
            {latest && latest.length > 0 ? <>Your phone is linked: change these in the app.</> : <a className="text-link" href={APK}>Get the app</a>}</span>}
          {inApp && !scrobbling && <span>Log every song you play on this phone, local files included. Android will ask you to give Static-Cuts notification access: that&apos;s how it sees what&apos;s playing (it never reads your notifications).</span>}
          {inApp && scrobbling && !status?.access && <span>Almost there: turn on notification access for Static-Cuts.</span>}
          {inApp && on && (
            <span>
              On. {status?.nowPlaying ? <>Now playing: {status.nowPlaying}. </> : null}
              {status && status.queued > 0 ? <>{status.queued} waiting to send. </> : null}
              {status?.lastError ? <>{status.lastError}</> : null}
            </span>
          )}
          {latest && latest.length > 0 && (
            <span className="st-scrobble-latest">
              Latest: {latest.slice(0, 3).map((p) => `${p.artist} – ${p.title}`).join(" · ")}{" "}
              <Link href="/listening" className="text-link">See your listening →</Link>
            </span>
          )}
        </span>
        {inApp && (
          <span className="st-lastfm-form">
            {!scrobbling && <button className="st-btn" onClick={scrobbleOn}>Turn on</button>}
            {scrobbling && !status?.access && <button className="st-btn" onClick={() => bridge()?.openAccessSettings()}>Give access</button>}
            {scrobbling && <button className="st-btn" onClick={scrobbleOff}>Turn off</button>}
          </span>
        )}
      </div>

      {inApp && newApp && (
        <>
          <div className="st-conn" id="phone-notifications">
            <span className="st-logo st-scrobble" aria-hidden="true">●</span>
            <span className="st-conn-text">
              <strong>Phone notifications</strong>
              <span>Your phone buzzes for what the bell shows: new leaks, snippets and releases from artists you follow, messages and more.
                {status?.notify && status.notifyAllowed === false && <> Android has them switched off for Static-Cuts: tap Turn on again to allow them.</>}</span>
            </span>
            <span className="st-lastfm-form">
              <button className="st-btn" onClick={() => toggle("notify", !(status?.notify && status.notifyAllowed !== false))}>
                {status?.notify && status.notifyAllowed !== false ? "Turn off" : "Turn on"}
              </button>
            </span>
          </div>
          <div className="st-conn" id="now-playing">
            <span className="st-logo st-scrobble" aria-hidden="true">♪</span>
            <span className="st-conn-text">
              <strong>Now playing info</strong>
              <span>While a song plays, a quiet notification shows it in the archive, like &ldquo;Leaked 2019 · 3 other versions&rdquo;. Tap it to open the song.</span>
            </span>
            <span className="st-lastfm-form">
              <button className="st-btn" onClick={() => toggle("nowInfo", !status?.nowInfo)}>{status?.nowInfo ? "Turn off" : "Turn on"}</button>
            </span>
          </div>
          <div className="st-conn">
            <span className="st-logo st-scrobble" aria-hidden="true">▦</span>
            <span className="st-conn-text">
              <strong>Also in the app</strong>
              <span>
                <b>Widget:</b> long-press your home screen → Widgets → Static-Cuts for your top songs this week.{" "}
                <b>Share:</b> share a song from Spotify, YouTube, SoundCloud, Apple Music or Deezer to Static-Cuts to open it here.{" "}
                <b>Local Cuts:</b> <Link href="/local" className="text-link">tidy new songs on this phone automatically →</Link>
              </span>
            </span>
          </div>
        </>
      )}
      {inApp && !newApp && (
        <div className="st-conn"><span className="st-conn-text"><span>Update the app for phone notifications, now playing info, the widget and more: <a className="text-link" href={APK}>download the newest version</a>.</span></span></div>
      )}
      {msg && <div className="st-msg">{msg}</div>}
    </>
  );
}
