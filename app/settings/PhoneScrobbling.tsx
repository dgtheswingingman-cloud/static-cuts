"use client";

// Settings: phone scrobbling, in the Static-Cuts Android app (owner, 2 Dec).
// The app notices what music apps are playing and logs each play to your
// account, local files included. Here you switch it on: a key for this phone
// is made and handed to the app, then Android's notification-access screen
// opens. Outside the app this explains where to get it.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

type AppBridge = {
  version(): string; scrobbleStatus(): string; linkScrobbling(key: string): void;
  unlinkScrobbling(): void; openAccessSettings(): void; flush(): void;
};
type Status = { linked: boolean; access: boolean; queued: number; sent: number; lastError: string | null; lastSentAt: string | null; nowPlaying: string | null };
type Latest = { artist: string; title: string; played_at: string }[];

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
    // Back from Android's settings screen, and every few seconds while open.
    window.addEventListener("staticcuts-app-resume", refresh);
    const t = setInterval(refresh, 8000);
    return () => { window.removeEventListener("staticcuts-app-resume", refresh); clearInterval(t); };
  }, [refresh]);

  async function turnOn() {
    const b = bridge();
    if (!b) return;
    setMsg(null);
    const { data, error } = await supabase.rpc("rpc_scrobble_key_create", { p_label: "Android phone" });
    if (error || !data) { setMsg(error?.message ?? "Couldn't link this phone."); return; }
    b.linkScrobbling(data as string);
    if (!JSON.parse(b.scrobbleStatus()).access) b.openAccessSettings();
    refresh();
  }

  const on = status?.linked && status.access;
  return (
    <div className="st-conn" id="scrobbling">
      <span className="st-logo st-scrobble" aria-hidden="true">▶</span>
      <span className="st-conn-text">
        <strong>Phone scrobbling</strong>
        {!inApp && <span>In the Static-Cuts Android app, this logs every song you play on your phone (Spotify and local files too) to your account, so Unwrapped and Your listening count it all.</span>}
        {inApp && !status?.linked && <span>Log every song you play on this phone, local files included. Android will ask you to give Static-Cuts notification access: that&apos;s how it sees what&apos;s playing (it never reads your notifications).</span>}
        {inApp && status?.linked && !status.access && <span>Almost there: turn on notification access for Static-Cuts.</span>}
        {inApp && on && (
          <span>
            On. {status.nowPlaying ? <>Now playing: {status.nowPlaying}. </> : null}
            {status.queued > 0 ? <>{status.queued} waiting to send. </> : null}
            {status.lastError ? <>{status.lastError}</> : null}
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
          {!status?.linked && <button className="st-btn" onClick={turnOn}>Turn on</button>}
          {status?.linked && !status.access && <button className="st-btn" onClick={() => bridge()?.openAccessSettings()}>Give access</button>}
          {status?.linked && <button className="st-btn" onClick={() => { bridge()?.unlinkScrobbling(); refresh(); }}>Turn off</button>}
        </span>
      )}
      {msg && <div className="st-msg">{msg}</div>}
    </div>
  );
}
