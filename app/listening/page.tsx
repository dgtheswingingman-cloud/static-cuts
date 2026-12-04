"use client";
import "../styles/pages.css";
import "../styles/listening.css";

// Your listening: your most-played songs and artists, matched to the archive:
// collect songs or follow artists in a tap. From your linked Last.fm, or from
// the plays the Static-Cuts Android app logs (phone scrobbling); switch
// between them when you have both. Only you see this page.

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { thumb } from "@/lib/thumb";
import { useAuth } from "../AuthProvider";
import { useIsAdmin, usePersonalUser } from "../useIsAdmin";
import { AdminModePage } from "../components/AdminModeNote";

const FN_URL = "https://pcuyzaamcsegblrauxsa.functions.supabase.co/lastfm-me";
const PERIODS: [string, string][] = [["7day", "this week"], ["1month", "this month"], ["12month", "this year"], ["overall", "all time"]];

type T = { title: string; artist: string; plays: number; track_id: string | null; archive_title: string | null; artist_id: string | null; owned: boolean };
type A = { name: string; plays: number; artist_id: string | null; following: boolean };
type Result = { username: string; period: string; tracks: T[]; artists: A[] };
type Recent = { artist: string; title: string; played_at: string; app: string | null }[];
type Source = "lastfm" | "phone";
const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 1 ? "just now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};

export default function ListeningPage() {
  const { session, loading } = useAuth();
  const user = usePersonalUser();
  const isAdmin = useIsAdmin();
  const [username, setUsername] = useState<string | null | undefined>(undefined);
  const [period, setPeriod] = useState("1month");
  const [data, setData] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Plays from the app: whether there are any, and the latest few.
  const [recent, setRecent] = useState<Recent | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  // Pictures for the lists (4 Dec redesign): artist photos and song covers.
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [covers, setCovers] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!user) return;
    supabase.rpc("rpc_my_lastfm").then(({ data: u }) => setUsername((u as string | null) ?? null));
    supabase.rpc("rpc_my_play_chart", { p_from: "2000-01-01", p_to: new Date(Date.now() + 6e4).toISOString(), p_limit: 1 })
      .then(({ data: c }) => setRecent(((c as { latest?: Recent } | null)?.latest) ?? []));
  }, [user?.id]);
  const hasPhone = !!recent?.length;
  // Last.fm if it's linked, otherwise the app's plays.
  useEffect(() => {
    if (source || username === undefined || recent === null) return;
    setSource(username ? "lastfm" : hasPhone ? "phone" : "lastfm");
  }, [username, recent, hasPhone, source]);

  useEffect(() => {
    if (!session || !source || (source === "lastfm" && !username)) return;
    const cacheKey = source === "phone" ? `static_cuts_phone_${period}` : `static_cuts_lastfm_${username}_${period}`;
    try {
      const c = JSON.parse(sessionStorage.getItem(cacheKey) ?? "null");
      // The app's plays keep coming in, so they're re-read sooner.
      if (c && Date.now() - c.at < (source === "phone" ? 120_000 : 3600_000)) { setData(c.data); return; }
    } catch { /* no cache */ }
    setBusy(true);
    setError(null);
    fetch(FN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ period, source }),
    }).then(async (res) => {
      const r = await res.json().catch(() => ({ error: `Failed (${res.status}).` }));
      if (!res.ok || r.error) { setError(r.error ?? (source === "phone" ? "Couldn't load your plays." : "Couldn't reach Last.fm.")); return; }
      setData(r as Result);
      try { sessionStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), data: r })); } catch { /* fine */ }
    }).finally(() => setBusy(false));
  }, [username, period, source, session?.access_token]);

  useEffect(() => {
    if (!data) return;
    const aids = data.artists.map((a) => a.artist_id).filter((x): x is string => !!x && !photos[x]);
    const tids = data.tracks.map((t) => t.track_id).filter((x): x is string => !!x && !covers[x]);
    if (aids.length) supabase.from("artists").select("id, image_url").in("id", aids).then(({ data: r }) =>
      setPhotos((m) => ({ ...m, ...Object.fromEntries(((r ?? []) as { id: string; image_url: string | null }[]).filter((x) => x.image_url).map((x) => [x.id, x.image_url!])) })));
    if (tids.length) supabase.rpc("rpc_track_covers", { p_ids: tids }).then(({ data: r }) =>
      setCovers((m) => ({ ...m, ...Object.fromEntries(((r ?? []) as { id: string; url: string | null }[]).filter((x) => x.url).map((x) => [x.id, x.url!])) })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  async function collect(ids: string[]) {
    const { error: err } = await supabase.rpc("rpc_collect_many", { p_track_ids: ids });
    if (err) { setError(err.message); return; }
    setData((d) => d && { ...d, tracks: d.tracks.map((t) => (t.track_id && ids.includes(t.track_id) ? { ...t, owned: true } : t)) });
  }
  async function follow(ids: string[]) {
    const { error: err } = await supabase.rpc("rpc_follow_many", { p_artist_ids: ids });
    if (err) { setError(err.message); return; }
    setData((d) => d && { ...d, artists: d.artists.map((a) => (a.artist_id && ids.includes(a.artist_id) ? { ...a, following: true } : a)) });
  }

  if (isAdmin) return <AdminModePage title="Your listening" />;
  if (!loading && !user) {
    return <div className="wrap pg-page"><h1 className="detail-name page-title pg-title">Your listening</h1>
      <div className="empty-state"><Link href="/login?next=/listening" className="text-link">Log in</Link> to see your listening.</div></div>;
  }

  const here = data?.tracks.filter((t) => t.track_id) ?? [];
  const notCollected = here.filter((t) => !t.owned).map((t) => t.track_id!) ;
  const notFollowed = (data?.artists ?? []).filter((a) => a.artist_id && !a.following).map((a) => a.artist_id!);
  const n = (x: number) => x.toLocaleString("en-GB");

  const img = (u: string | null | undefined, size = 250) => thumb(u, size) ?? null;
  const topArtist = data?.artists.find((a) => a.artist_id) ?? data?.artists[0];
  const topSong = data?.tracks[0];
  const Pic = ({ src, alt, round }: { src: string | null; alt: string; round?: boolean }) => (
    <span className={`ls-pic${round ? " round" : ""}`}>{src ? <img src={src} alt={alt} loading="lazy" /> : <span aria-hidden="true">{alt.slice(0, 1)}</span>}</span>
  );

  return (
    <div className="wrap pg-page ls-page">
      <h1 className="detail-name page-title pg-title ls-title">Your listening</h1>
      <p className="ls-sub">Your plays, matched to the archive.</p>
      {username === null && recent !== null && !hasPhone && (
        <section className="ls-empty">
          <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true"><rect x="6" y="14" width="52" height="38" rx="5" fill="none" stroke="currentColor" strokeWidth="2.5" /><path d="M24 6l8 8 8-8M14 58h36" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" /><path d="M14 24h12M30 30h20M14 36h22M18 44h28" stroke="currentColor" strokeWidth="2" opacity="0.5" /></svg>
          <p>Link Last.fm to see your plays, top artists and songs, matched to the archive. Only you see this page.</p>
          <Link href="/settings#lastfm" className="ls-cta">Link Last.fm</Link>
          <span>On Android, the Static-Cuts app can log your plays itself, local files included (Settings → Phone scrobbling).</span>
        </section>
      )}
      {source && (source === "phone" || username) && (
        <>
          <div className="ls-controls">
            {username && hasPhone && (
              <div className="st-seg ls-seg" role="tablist" aria-label="Plays from">
                <button role="tab" aria-selected={source === "lastfm"} className={source === "lastfm" ? "on" : undefined} onClick={() => { setData(null); setSource("lastfm"); }}>Last.fm</button>
                <button role="tab" aria-selected={source === "phone"} className={source === "phone" ? "on" : undefined} onClick={() => { setData(null); setSource("phone"); }}>Static-Cuts app</button>
              </div>
            )}
            <div className="st-seg ls-seg" role="tablist" aria-label="Period">
              {PERIODS.map(([p, label]) => (
                <button key={p} role="tab" aria-selected={period === p} className={period === p ? "on" : undefined} onClick={() => { setData(null); setPeriod(p); }}>{label}</button>
              ))}
            </div>
          </div>
          <p className="ls-from">
            {source === "phone"
              ? <>Plays logged by the Static-Cuts app on your phone, local files included. Only you see this page.</>
              : <>From <a href={`https://www.last.fm/user/${encodeURIComponent(username!)}`} target="_blank" rel="noopener noreferrer" className="text-link">{username}</a> on Last.fm. Only you see this page.</>}
          </p>
          {busy && <div className="empty-state">{source === "phone" ? "loading your plays…" : "asking Last.fm…"}</div>}
          {error && <div className="empty-state error">{error}</div>}

          {data && !busy && (topArtist || topSong) && (
            <div className="ls-hero">
              {topArtist && (
                <Link href={topArtist.artist_id ? `/artist/${topArtist.artist_id}` : "#"} className="ls-top-artist">
                  {topArtist.artist_id && photos[topArtist.artist_id] && <img src={img(photos[topArtist.artist_id], 1000)!} alt="" />}
                  <span className="ls-tag">Top artist//</span>
                  <b>{topArtist.name}</b>
                  <span className="ls-plays">{n(topArtist.plays)} plays</span>
                </Link>
              )}
              {topSong && (
                <Link href={topSong.track_id ? `/song/${topSong.track_id}` : "#"} className="ls-top-song">
                  <Pic src={topSong.track_id ? img(covers[topSong.track_id]) : null} alt={topSong.title} />
                  <span className="ls-top-song-text">
                    <span className="ls-tag">#1 song//</span>
                    <b>{topSong.archive_title ?? topSong.title}</b>
                    <span>{topSong.artist}</span>
                    <span className="ls-plays">{n(topSong.plays)} plays</span>
                  </span>
                </Link>
              )}
            </div>
          )}

          {data && !busy && (
            <div className={`ls-grid${source === "phone" && recent?.length ? " three" : ""}`}>
              {source === "phone" && recent && recent.length > 0 && (
                <section className="ls-box">
                  <div className="ls-box-head"><h2>Just played</h2></div>
                  {recent.slice(0, 5).map((p, i) => (
                    <div key={i} className="ls-row">
                      <span className="ls-main"><b>{p.title}</b><span>{p.artist}</span></span>
                      <span className="ls-ago">{ago(p.played_at)}<i aria-hidden="true" /></span>
                    </div>
                  ))}
                </section>
              )}
              <section className="ls-box">
                <div className="ls-box-head">
                  <h2>Most played artists</h2>
                  {notFollowed.length > 0 && <button className="ls-btn" onClick={() => follow(notFollowed)}>Follow all {notFollowed.length}</button>}
                </div>
                {data.artists.length === 0 && <div className="comment-meta">Nothing played in this period.</div>}
                {data.artists.map((a, i) => (
                  <div key={a.name} className={`ls-row${a.artist_id ? "" : " off"}`}>
                    <span className="ls-rank">{String(i + 1).padStart(2, "0")}</span>
                    <Pic src={a.artist_id ? img(photos[a.artist_id]) : null} alt={a.name} />
                    <span className="ls-main">
                      {a.artist_id ? <Link href={`/artist/${a.artist_id}`}><b>{a.name}</b></Link> : <b>{a.name}</b>}
                      <span>{n(a.plays)} play{a.plays === 1 ? "" : "s"}</span>
                    </span>
                    {!a.artist_id ? <span className="ls-off">Not on site</span>
                      : a.following ? <span className="ls-btn is-on">✓ Following</span>
                      : <button className="ls-btn" onClick={() => follow([a.artist_id!])}>+ Follow</button>}
                  </div>
                ))}
              </section>
              <section className="ls-box">
                <div className="ls-box-head">
                  <h2>Most played songs</h2>
                  {notCollected.length > 0 && <button className="ls-btn" onClick={() => collect(notCollected)}>Collect all {notCollected.length}</button>}
                </div>
                {data.tracks.map((t, i) => (
                  <div key={i} className={`ls-row${t.track_id ? "" : " off"}`}>
                    <span className="ls-rank">{String(i + 1).padStart(2, "0")}</span>
                    <Pic src={t.track_id ? img(covers[t.track_id]) : null} alt={t.title} />
                    <span className="ls-main">
                      {t.track_id ? <Link href={`/song/${t.track_id}`}><b>{t.archive_title ?? t.title}</b></Link> : <b>{t.title}</b>}
                      <span>{t.artist_id ? <Link href={`/artist/${t.artist_id}`}>{t.artist}</Link> : t.artist} · {n(t.plays)} play{t.plays === 1 ? "" : "s"}</span>
                    </span>
                    {!t.track_id ? <span className="ls-off">Not on site</span>
                      : t.owned ? <span className="ls-btn is-on">✓ In library</span>
                      : <button className="ls-btn" onClick={() => collect([t.track_id!])}>+ Collect</button>}
                  </div>
                ))}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
