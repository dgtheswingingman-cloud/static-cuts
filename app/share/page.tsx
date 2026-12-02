"use client";
import "../styles/share.css";

// Share to Static-Cuts (owner, 2 Dec): in the Android app, sharing a song
// from Spotify, YouTube, SoundCloud, Apple Music or Deezer opens this page
// (/share?u=<the shared text>). Found in the archive: straight to the song.
// Not found: what the link looked like, with a search and "suggest it".
// Works in a browser too (paste a link).

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";

type Song = { track_id: string; title: string; artist: string; status: string; year: number | null; versions: number; cover_url: string | null };
type Result = { found: boolean; song?: Song; guess?: { artist: string; title: string } | null; url?: string; error?: string };

function ShareInner() {
  const params = useSearchParams();
  const router = useRouter();
  const shared = params.get("u") ?? "";
  const [text, setText] = useState(shared);
  const [res, setRes] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);

  async function look(u: string) {
    if (!u.trim()) return;
    setBusy(true); setRes(null);
    const { data, error } = await supabase.functions.invoke("link-lookup", { body: { url: u } });
    let r = data as Result | null;
    if (error) {
      let msg = "Couldn't look that up.";
      try { const b = await (error as { context?: Response })?.context?.json(); if (b?.error) msg = b.error; } catch { /* keep msg */ }
      r = { found: false, error: msg };
    }
    setBusy(false);
    setRes(r);
    // Found: open the song (replacing this page, so Back goes where you were).
    if (r?.found && r.song) router.replace(`/song/${encodeURIComponent(r.song.track_id)}`);
  }
  useEffect(() => { if (shared) look(shared); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [shared]);

  const g = res?.guess;
  const q = g ? `${g.artist} ${g.title}` : "";
  return (
    <div className="wrap sh-page">
      <h1 className="detail-name page-title sh-title">Find a song</h1>
      <p className="sh-lead">Share a song to Static-Cuts from Spotify, YouTube, SoundCloud, Apple Music or Deezer, or paste its link here.</p>
      <form className="sh-form" onSubmit={(e) => { e.preventDefault(); look(text); }}>
        <input className="sh-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="https://open.spotify.com/track/…" inputMode="url" />
        <button className="st-btn" disabled={busy || !text.trim()}>{busy ? "Looking…" : "Find it"}</button>
      </form>
      {busy && <div className="empty-state">Looking for it in the archive…</div>}
      {res?.found && res.song && <div className="empty-state">Found {res.song.title} by {res.song.artist}. Opening it…</div>}
      {res && !res.found && (
        <section className="sh-miss">
          {res.error ? <p>{res.error}</p> : g ? (
            <>
              <p><b>{g.title}</b> by {g.artist} isn&apos;t in the archive yet (or it&apos;s under a different name).</p>
              <div className="sh-acts">
                <Link className="st-btn" href={`/search?q=${encodeURIComponent(q)}`}>Search for it</Link>
                <Link className="st-btn sh-second" href={`/submit?type=new_track&title=${encodeURIComponent(g.title)}&url=${encodeURIComponent(res.url ?? "")}`}>Suggest adding it</Link>
              </div>
            </>
          ) : (
            <>
              <p>Couldn&apos;t tell which song that link is.</p>
              <div className="sh-acts"><Link className="st-btn" href="/search">Search the archive</Link></div>
            </>
          )}
        </section>
      )}
    </div>
  );
}

export default function SharePage() {
  return <Suspense fallback={null}><ShareInner /></Suspense>;
}
