"use client";
import "../styles/year.css";

// Your year, unwrapped (owner, 2 Dec: "it's pointless competing with
// Wrapped, we need to work with it and abuse it to our advantage"): your
// most-played songs from Last.fm, which counts the local files Spotify's own
// recap leaves out, so your leaks finally count. Played as story slides
// styled as Static-Cuts hijacking the recap. Below: what you collected.
// Seasonal (owner, 2 Dec): open while Spotify's recap is out, roughly
// December to early January (rpc_unwrapped_season). Logged out, the page
// pitches it, since every shared slide links here (see Pitch below).
// Plays come from Last.fm or from the Static-Cuts Android app (its phone
// scrobbler), whichever has more this year; you can switch between them.

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "../AuthProvider";
import { useIsAdmin, usePersonalUser } from "../useIsAdmin";
import { AdminModePage } from "../components/AdminModeNote";
import Wrapped, { useSlides } from "./Wrapped";
import type { ArtistGap, ListeningData, ListeningSong } from "../components/cards";
import { readSpotifyHistory, topSongs as historyTop } from "@/lib/spotifyHistory";
import { thumb } from "@/lib/thumb";

type LfTrack = { title: string; artist: string; plays: number; track_id: string | null; status: string | null; cover_url: string | null; local?: boolean };
type Lf = { ok?: boolean; error?: string; tracks?: LfTrack[]; artists?: { name: string; plays: number; artist_id?: string | null }[];
  deep_cut?: (LfTrack & { listeners: number | null }) | null };
// Never officially out: what people play from local files.
const OFF_GRID = new Set(["leaked", "snippet", "teased", "rumored", "announced"]);
// Off the grid: a local file (Spotify's history marks those), or a song that
// was never officially out.
const offGrid = (t: LfTrack) => !!t.local || (!!t.status && OFF_GRID.has(t.status));
const song = (t: LfTrack): ListeningSong => ({ title: t.title, artist: t.artist, plays: t.plays, status: t.status, cover: t.cover_url });

type Review = {
  year: number; collected: number; unreleased_collected: number; artists: number;
  top_artists: { artist_id: string; artist: string; n: number }[];
  rarest: { track_id: string; title: string; artist: string; holders: number }[];
  by_status: Record<string, number>;
  ratings: number; top_rated: { track_id: string; title: string; artist: string; value: number }[];
  follows: number; approved_suggestions: number; comments: number;
};

function YearInner() {
  const { loading } = useAuth();
  const user = usePersonalUser();
  const isAdmin = useIsAdmin();
  const router = useRouter();
  const params = useSearchParams();
  const now = new Date().getFullYear();
  const year = Number(params.get("y")) || now;
  const [r, setR] = useState<Review | null>(null);
  const [playing, setPlaying] = useState(false);
  const [lf, setLf] = useState<Lf | null>(null);
  const [ph, setPh] = useState<Lf | null>(null);
  const [pick, setPick] = useState<"lastfm" | "phone" | null>(null);
  const [who, setWho] = useState<{ name: string; accent: string | null } | null>(null);
  // Open while the recap season runs; ?preview=1 opens it any time (to check it).
  const [season, setSeason] = useState<{ open: boolean; year: number } | null>(null);
  useEffect(() => {
    supabase.rpc("rpc_unwrapped_season").then(({ data }) => setSeason((data as { open: boolean; year: number } | null) ?? { open: false, year: now }));
  }, [now]);
  const open = !!season && (season.open || params.get("preview") === "1");
  const uYear = season?.year ?? now;

  // Your listening this calendar year, from Last.fm and from the app. Kept on
  // this device for a while, so it's quick to come back to and doesn't use up
  // Last.fm calls (Last.fm a day; the app's plays an hour, as they keep coming).
  useEffect(() => {
    if (!user || !open) return;
    // Exactly this year (1 Jan to now, or to 31 Dec once it's January).
    const from = Math.floor(Date.UTC(uYear, 0, 1) / 1000);
    const to = Math.min(Math.floor(Date.now() / 1000), Math.floor(Date.UTC(uYear + 1, 0, 1) / 1000));
    const load = (source: "lastfm" | "phone", set: (x: Lf) => void, hours: number) => {
      const key = source === "phone" ? `sc-unwrapped-phone:${user.id}:${uYear}` : `sc-unwrapped:${user.id}:${uYear}`;
      try {
        const c = JSON.parse(localStorage.getItem(key) ?? "null");
        if (c && Date.now() - c.at < hours * 3600 * 1000 && c.data?.tracks) { set(c.data); return; }
      } catch { /* no saved copy */ }
      supabase.functions.invoke("lastfm-me", { body: { period: "12month", limit: 1000, deep_cut: true, from, to, source } })
        .then(async ({ data, error }) => {
          if (data) {
            set(data as Lf);
            try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), data })); } catch { /* storage full or blocked */ }
            return;
          }
          let msg = error?.message ?? "Couldn't reach Last.fm.";
          try { const b = await (error as { context?: Response })?.context?.json(); if (b?.error) msg = b.error; } catch { /* keep msg */ }
          set({ error: msg });
        });
    };
    load("lastfm", setLf, 24);
    load("phone", setPh, 1);
  }, [user?.id, open, uYear]);
  useEffect(() => {
    if (!user) return;
    Promise.all([
      supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
      supabase.rpc("rpc_profile_style", { p_user: user.id }),
    ]).then(([{ data: p }, { data: st }]) => {
      const style = st as { premium?: boolean; accent?: string | null } | null;
      setWho({ name: (p as { display_name: string | null } | null)?.display_name ?? "You", accent: style?.premium ? style.accent ?? null : null });
    });
  }, [user?.id]);

  // No Last.fm: read the person's Spotify data download instead, in the
  // browser (only song names go to the archive, to match them).
  const [fromFile, setFromFile] = useState<Lf | null>(null);
  const [fileBusy, setFileBusy] = useState<string | null>(null);
  async function loadHistory(files: FileList | null) {
    if (!files?.length) return;
    setFileBusy("Reading your history…");
    try {
      const plays = await readSpotifyHistory([...files]);
      const { songs, years } = historyTop(plays, uYear);
      if (!songs.length) throw new Error(`No plays from ${uYear} in that file${years.length ? ` (it has ${years.join(", ")})` : ""}.`);
      setFileBusy("Matching to the archive…");
      const { data: matched, error } = await supabase.rpc("rpc_match_my_songs", { p_items: songs.map((x) => ({ artist: x.artist, title: x.title })), p_artist_id: null });
      if (error) throw new Error(error.message);
      const m = (matched ?? []) as { track_id: string | null }[];
      const ids = [...new Set(m.map((x) => x?.track_id).filter(Boolean))] as string[];
      const info = new Map<string, { release_status: string | null; is_official: boolean | null; cover_url: string | null }>();
      for (let k = 0; k < ids.length; k += 200) {
        const { data: rows } = await supabase.from("tracks").select("id, release_status, is_official, cover_url").in("id", ids.slice(k, k + 200));
        (rows ?? []).forEach((r) => info.set(r.id, r));
      }
      const tracks: LfTrack[] = songs.map((x, i) => {
        const id = m[i]?.track_id ?? null, r = id ? info.get(id) : null;
        return { title: x.title, artist: x.artist, plays: x.plays, local: x.local, track_id: id, cover_url: r?.cover_url ?? null,
          status: r ? (r.release_status ?? (r.is_official ? "released" : "unconfirmed")) : null };
      });
      const byArtist = new Map<string, number>();
      tracks.forEach((t) => byArtist.set(t.artist, (byArtist.get(t.artist) ?? 0) + t.plays));
      setFromFile({ ok: true, tracks, deep_cut: null,
        artists: [...byArtist].sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, plays: n })) });
      setFileBusy(null);
    } catch (e) {
      setFileBusy(e instanceof Error ? e.message : "Couldn't read that file.");
    }
  }

  const plays = (x: Lf | null) => (x?.tracks ?? []).reduce((a, t) => a + t.plays, 0);
  const hasLf = !!lf?.tracks?.length, hasPh = !!ph?.tracks?.length;
  // Whichever counted more plays, unless you picked one.
  const auto: "lastfm" | "phone" | null = hasPh && (!hasLf || plays(ph) > plays(lf)) ? "phone" : hasLf ? "lastfm" : null;
  const using = pick && (pick === "phone" ? hasPh : hasLf) ? pick : auto;
  const src: Lf | null = fromFile ?? (using === "phone" ? ph : using === "lastfm" ? lf : null);
  const srcName = fromFile ? "your Spotify history" : using === "phone" ? "the Static-Cuts app" : "Last.fm";
  // Photos of the top artists, for the summary slide.
  const [artistPics, setArtistPics] = useState<Record<string, string | null>>({});
  useEffect(() => {
    const ids = (src?.artists ?? []).slice(0, 5).map((a) => a.artist_id).filter(Boolean) as string[];
    if (!ids.length) return;
    supabase.from("artists").select("id, image_url").in("id", ids)
      .then(({ data }) => setArtistPics(Object.fromEntries((data ?? []).map((a) => [a.id, a.image_url]))));
  }, [src]);

  // What you're missing from your top artists (owner, 3 Dec): their songs in
  // the archive vs the ones you played. Slides wait for it (briefly).
  type GapRow = { artist_id: string; name: string; image: string | null; total: number; off_streaming: number; heard: number;
    picks: { track_id: string; title: string; status: string | null; cover_url: string | null }[] };
  const [gaps, setGaps] = useState<{ for: Lf; rows: GapRow[] } | null>(null);
  useEffect(() => {
    if (!src?.tracks?.length) return;
    const ids = (src.artists ?? []).map((a) => a.artist_id).filter(Boolean).slice(0, 3) as string[];
    if (!ids.length) { setGaps({ for: src, rows: [] }); return; }
    const played = [...new Set(src.tracks.map((t) => t.track_id).filter(Boolean))] as string[];
    supabase.rpc("rpc_unwrapped_gaps", { p_artists: ids, p_played: played })
      .then(({ data }) => setGaps({ for: src, rows: ((data as GapRow[] | null) ?? []).filter((g) => g.total > 0) }));
  }, [src]);
  const gapRows = gaps && gaps.for === src ? gaps.rows : null;

  // Made once per change (not every render), so the slides are drawn once.
  const listening: ListeningData | null = useMemo(() => {
    if (!src?.tracks?.length || !who || gapRows === null) return null;
    const tracks = src.tracks;
    const off = tracks.filter(offGrid);
    const dc = src.deep_cut;
    return {
      year: uYear, name: who.name, accent: who.accent, url: "static-cuts.com/year",
      source: srcName,
      totalPlays: tracks.reduce((a, t) => a + t.plays, 0),
      topSongs: tracks.slice(0, 5).map(song),
      offGrid: off.map(song), offGridPlays: off.reduce((a, t) => a + t.plays, 0),
      favArtist: src.artists?.[0]?.name ?? null,
      topArtists: (src.artists ?? []).slice(0, 5).map((a) => ({ name: a.name, image: a.artist_id ? artistPics[a.artist_id] ?? null : null })),
      deepCut: dc ? { ...song(dc), listeners: dc.listeners } : null,
      gaps: gapRows.map((g): ArtistGap => ({ artistId: g.artist_id, name: g.name, image: g.image, total: g.total,
        offStreaming: g.off_streaming, heard: g.heard,
        picks: g.picks.map((p) => ({ title: p.title, artist: g.name, plays: 0, status: p.status, cover: p.cover_url })) })),
    };
  }, [src, who, uYear, srcName, artistPics, gapRows]);
  const slides = useSlides(open ? listening : null);
  const noLastfm = !!lf?.error && /link your last\.fm/i.test(lf.error) && !hasPh;
  const [pics, setPics] = useState<Record<string, string | null>>({});
  const [covers, setCovers] = useState<Record<string, { cover: string | null }>>({});

  useEffect(() => {
    if (!user) return;
    setR(null);
    supabase.rpc("rpc_year_review", { p_year: year }).then(({ data }) => setR(data as Review));
  }, [user?.id, year]);

  // Artist photos and song covers for the lists.
  useEffect(() => {
    if (!r) return;
    const aIds = r.top_artists.map((a) => a.artist_id);
    const tIds = [...r.rarest.map((x) => x.track_id), ...r.top_rated.map((x) => x.track_id)];
    if (aIds.length) supabase.from("artists").select("id, image_url").in("id", aIds)
      .then(({ data }) => setPics(Object.fromEntries((data ?? []).map((a) => [a.id, a.image_url]))));
    if (tIds.length) supabase.from("tracks").select("id, cover_url").in("id", tIds)
      .then(({ data }) => setCovers(Object.fromEntries((data ?? []).map((t) => [t.id, { cover: t.cover_url }]))));
  }, [r]);

  if (isAdmin) return <AdminModePage title="Your year" />;
  if (!loading && !user) return <Pitch year={uYear} open={open} />;

  const n = (x: number) => Number(x).toLocaleString("en-GB");
  const tiles: [string, number, string?][] = r ? [
    ["Collected", r.collected, `from ${n(r.artists)} artist${r.artists === 1 ? "" : "s"}`],
    ...(r.unreleased_collected ? [["Never officially out", r.unreleased_collected, "leaks, snippets, unreleased"] as [string, number, string]] : []),
    ["Artists followed", r.follows],
    ["Songs rated", r.ratings],
    ["Suggestions approved", r.approved_suggestions],
    ["Comments", r.comments],
  ] : [];
  const empty = r && r.collected + r.ratings + r.follows === 0;
  return (
    <div className="wrap yr-page">
      <button className="back-btn" onClick={() => router.push(user ? `/profile/${user.id}` : "/")}>← profile</button>
      {open ? <>
      <div className="yr-head">
        <h1 className="detail-name page-title yr-title">Your {uYear}, unwrapped</h1>
      </div>
      <p className="yr-lead">
        Spotify&apos;s recap can&apos;t see your local files, so your leaks never count. We count them, from your
        {using === "phone" && !fromFile ? " phone plays (the Static-Cuts app)" : fromFile ? " Spotify history" : " Last.fm plays"} this year.
      </p>
      {hasLf && hasPh && !fromFile && (
        <div className="yr-source" role="group" aria-label="Count plays from">
          <span>Count plays from</span>
          <button className={using === "lastfm" ? "on" : ""} onClick={() => setPick("lastfm")}>Last.fm · {plays(lf).toLocaleString("en-GB")}</button>
          <button className={using === "phone" ? "on" : ""} onClick={() => setPick("phone")}>Static-Cuts app · {plays(ph).toLocaleString("en-GB")}</button>
        </div>
      )}

      {playing && listening && <Wrapped data={listening} slides={slides} onClose={() => setPlaying(false)} />}
      {!lf && !hasPh && !fromFile && user && <div className="empty-state">Breaking into your year…</div>}
      {noLastfm && !fromFile && (
        <div className="yr-hijack">
          <div className="yr-hijack-bar">SIGNAL LOST /// SIGNAL LOST /// SIGNAL LOST</div>
          <p><b>Link your Last.fm to unwrap your year.</b> Spotify sends every play to Last.fm, local files included,
            so that&apos;s where your leaks show up. On Android, the Static-Cuts app can count your plays itself
            (Settings → Phone scrobbling).</p>
          <Link href="/settings#lastfm" className="tab">Link Last.fm//</Link>
          <HistoryUpload busy={fileBusy} onFiles={loadHistory} />
        </div>
      )}
      {!noLastfm && !fromFile && lf && (
        <details className="yr-alt">
          <summary>Or use your Spotify data download instead</summary>
          <HistoryUpload busy={fileBusy} onFiles={loadHistory} />
        </details>
      )}
      {lf?.error && !noLastfm && !hasPh && <div className="empty-state">{lf.error}</div>}

      {listening && (
        <>
          <button className="yr-play yr-play-hijack" onClick={() => setPlaying(true)}>
            <span className="yr-play-text">
              <span className="yr-play-kicker">Signal hijacked</span>
              <span className="yr-play-big">Unwrap your {uYear}//</span>
              <span className="yr-play-sub">Story slides, each one ready to share</span>
            </span>
            <span className="yr-play-btn" aria-hidden>▶</span>
          </button>
          <div className="yr-tiles">
            <div className="yr-tile">
              <div className="yr-tile-label">Plays</div>
              <div className="yr-tile-n">{n(listening.totalPlays)}</div>
              <div className="yr-tile-sub">in your top {n(src?.tracks?.length ?? 0)} songs</div>
            </div>
            <div className="yr-tile">
              <div className="yr-tile-label">They didn&apos;t count</div>
              <div className="yr-tile-n">{n(listening.offGridPlays)}</div>
              <div className="yr-tile-sub">plays of leaks and unreleased songs</div>
            </div>
          </div>
          {gapRows && gapRows.length > 0 && (
            <section className="yr-box yr-missing">
              <h2>What you&apos;re missing</h2>
              <p className="yr-note">Streaming only has part of your favourite artists. The rest is leaks, snippets and deep cuts you have to go looking for.</p>
              {gapRows.map((g) => (
                <div key={g.artist_id} className="yr-gap">
                  <div className="yr-gap-head">
                    <Link href={`/artist/${g.artist_id}`}><b>{g.name}</b></Link>
                    <span>you played {n(g.heard)} of {n(g.total)} · {n(g.off_streaming)} not on streaming</span>
                  </div>
                  <div className="yr-gap-bar"><i style={{ width: `${Math.max(1, Math.round((g.heard / g.total) * 100))}%` }} /></div>
                  {g.picks.length > 0 && (
                    <div className="yr-gap-picks">
                      <small>Start with</small>
                      {g.picks.map((p) => <Link key={p.track_id} href={`/song/${p.track_id}`}>{p.title}{p.status ? ` (${p.status})` : ""}</Link>)}
                    </div>
                  )}
                </div>
              ))}
            </section>
          )}
          <div className="yr-grid">
            <ListenBox title="Most played" songs={(src?.tracks ?? []).slice(0, 10)} />
            {listening.offGrid.length > 0 && <ListenBox title="Most played local files" songs={(src?.tracks ?? []).filter(offGrid).slice(0, 10)} />}
            {src?.deep_cut && <ListenBox title={`Deep cut: ${listening.favArtist ?? ""}`} songs={[src.deep_cut]}
              note={src.deep_cut.listeners === null ? "too rare to chart on Last.fm" : `only ${n(src.deep_cut.listeners)} listeners on Last.fm`} />}
          </div>
        </>
      )}

      </> : season && (
        <div className="yr-hijack yr-closed">
          <div className="yr-hijack-bar">NO SIGNAL /// NO SIGNAL /// NO SIGNAL</div>
          <p><b>Static-Cuts Unwrapped is back in December</b>, when Spotify&apos;s recap comes out: your year by plays,
            with the leaks and local files it never counts.</p>
        </div>
      )}

      <div className="yr-head yr-head-sub">
        <h2 className="yr-sub-title">What you collected in {year}</h2>
        <div className="yr-years">
          <button onClick={() => router.push(`/year?y=${year - 1}`)} aria-label={`${year - 1}`}>← {year - 1}</button>
          {year < now && <button onClick={() => router.push(`/year?y=${year + 1}`)} aria-label={`${year + 1}`}>{year + 1} →</button>}
        </div>
      </div>
      {!r && <div className="empty-state">loading…</div>}
      {empty && <div className="empty-state">Nothing yet for {year}. Collect, rate or follow something and it&apos;ll show up here.</div>}

      {r && !empty && (
        <>
          <div className="yr-tiles">
            {tiles.map(([label, v, sub]) => (
              <div key={label} className="yr-tile">
                <div className="yr-tile-label">{label}</div>
                <div className="yr-tile-n">{n(v)}</div>
                {sub && <div className="yr-tile-sub">{sub}</div>}
              </div>
            ))}
          </div>

          <div className="yr-grid">
            {r.top_artists.length > 0 && (
              <section className="yr-box">
                <h2>Top artists</h2>
                {r.top_artists.map((a, i) => (
                  <Link key={a.artist_id} href={`/artist/${a.artist_id}`} className="yr-row">
                    <span className="yr-rank">{i + 1}</span>
                    {pics[a.artist_id]
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img className="yr-pic round" src={thumb(pics[a.artist_id]!)} alt="" />
                      : <span className="yr-pic round" />}
                    <span className="yr-row-main"><b>{a.artist}</b></span>
                    <span className="yr-num">{n(a.n)} songs</span>
                  </Link>
                ))}
              </section>
            )}
            {r.rarest.length > 0 && (
              <section className="yr-box">
                <h2>Rarest finds</h2>
                {r.rarest.map((s) => (
                  <Link key={s.track_id} href={`/song/${s.track_id}`} className="yr-row">
                    {covers[s.track_id]?.cover
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img className="yr-pic" src={thumb(covers[s.track_id]!.cover!)} alt="" />
                      : <span className="yr-pic" />}
                    <span className="yr-row-main"><b>{s.title}</b><span>{s.artist}</span></span>
                    <span className={`yr-tag ${s.holders === 1 ? "hot" : ""}`}>{s.holders === 1 ? "only you" : `${s.holders} collectors`}</span>
                  </Link>
                ))}
              </section>
            )}
            {r.top_rated.length > 0 && (
              <section className="yr-box">
                <h2>Highest rated</h2>
                {r.top_rated.map((s) => (
                  <Link key={s.track_id} href={`/song/${s.track_id}`} className="yr-row">
                    {covers[s.track_id]?.cover
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img className="yr-pic" src={thumb(covers[s.track_id]!.cover!)} alt="" />
                      : <span className="yr-pic" />}
                    <span className="yr-row-main"><b>{s.title}</b><span>{s.artist}</span></span>
                    <span className="yr-score">{s.value}<small>/10</small></span>
                  </Link>
                ))}
              </section>
            )}
          </div>

        </>
      )}
    </div>
  );
}

// Logged out: what Unwrapped is (every shared slide links here).
function Pitch({ year, open }: { year: number; open: boolean }) {
  return (
    <div className="wrap yr-page">
      <div className="yr-pitch">
        <div className="yr-hijack-bar">SIGNAL HIJACKED /// SIGNAL HIJACKED /// SIGNAL HIJACKED /// SIGNAL HIJACKED</div>
        <div className="yr-pitch-body">
          <pre className="yr-pitch-term">{`> intercepting year-end recap...
> access granted
> counting the plays they never counted`}</pre>
          <h1 className="yr-pitch-title">Your {year},<br />unwrapped//</h1>
          <p className="yr-pitch-lead">
            Spotify&apos;s recap can&apos;t see your local files, so the leaks you had on repeat never count.
            Static-Cuts// counts them.
          </p>
          <ul className="yr-pitch-list">
            <li><b>On repeat</b>: your most played, local files included</li>
            <li><b>Off the grid</b>: your most played leaks and unreleased songs</li>
            <li><b>What Spotify missed</b>: how much of your year it never saw</li>
            <li><b>Deep cut</b>: your favourite artist&apos;s most niche song you played</li>
          </ul>
          {open
            ? <Link href="/login?next=/year" className="tab yr-pitch-cta">Unwrap yours//</Link>
            : <p className="yr-pitch-lead">Back in December, when Spotify&apos;s recap is.</p>}
          <p className="yr-pitch-small">Works with Last.fm, or the listening history you can download from Spotify. Free.</p>
        </div>
      </div>
    </div>
  );
}

// Pick the zip Spotify emails you (Privacy settings → Download your data).
function HistoryUpload({ busy, onFiles }: { busy: string | null; onFiles: (f: FileList | null) => void }) {
  return (
    <div className="yr-upload">
      <p>No Last.fm? Request your data from Spotify (Account → Privacy → Download your data, ideally
        &quot;Extended streaming history&quot;). When the email comes, pick the zip here. It&apos;s read on your
        device and never uploaded. Spotify doesn&apos;t keep local-file plays in it, so only Last.fm shows those.</p>
      <label className="tab">
        Pick Spotify history//
        <input type="file" accept=".zip,.json,application/zip,application/json" multiple hidden
          onChange={(e) => onFiles(e.currentTarget.files)} />
      </label>
      {busy && <span className="yr-upload-note">{busy}</span>}
    </div>
  );
}

function ListenBox({ title, songs, note }: { title: string; songs: LfTrack[]; note?: string }) {
  return (
    <section className="yr-box">
      <h2>{title}</h2>
      {songs.map((s, i) => {
        const inner = (
          <>
            <span className="yr-rank">{i + 1}</span>
            {s.cover_url
              // eslint-disable-next-line @next/next/no-img-element
              ? <img className="yr-pic" src={thumb(s.cover_url)} alt="" />
              : <span className="yr-pic" />}
            <span className="yr-row-main"><b>{s.title}</b><span>{s.artist}</span></span>
            <span className="yr-num">{s.plays.toLocaleString("en-GB")} play{s.plays === 1 ? "" : "s"}</span>
          </>
        );
        return s.track_id
          ? <Link key={`${s.title}-${i}`} href={`/song/${s.track_id}`} className="yr-row">{inner}</Link>
          : <div key={`${s.title}-${i}`} className="yr-row">{inner}</div>;
      })}
      {note && <p className="yr-note">{note}</p>}
    </section>
  );
}

export default function YearPage() {
  return (
    <Suspense fallback={<div className="wrap"><div className="empty-state">loading…</div></div>}>
      <YearInner />
    </Suspense>
  );
}
