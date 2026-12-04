"use client";

// Your year as an animated story (owner, 4 Dec: "more a animated slide show
// like Spotify wrapped instead of just images"). Each slide is drawn in the
// page and animates in; the share picture for the same slide is still made
// in the background (Wrapped.tsx), so sharing is unchanged. Sizes are in
// container units of a 9:16 frame, so a slide always fits the screen.

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { STATUS_COLOURS, type ListeningData, type ListeningSong } from "../components/cards";
import { thumb } from "@/lib/thumb";

export type StoryName = "unwrapped" | "on-repeat" | "off-the-grid" | "missed" | "deep-cut" | "missing-out" | "summary";

// The slides this data has, in order (the same list as the share pictures).
export function storyPlan(d: ListeningData): StoryName[] {
  return [
    "unwrapped", "on-repeat",
    ...(d.offGrid.length ? ["off-the-grid", "missed"] as StoryName[] : []),
    ...(d.deepCut ? ["deep-cut"] as StoryName[] : []),
    ...(d.gaps?.length ? ["missing-out"] as StoryName[] : []),
    "summary",
  ];
}

const n0 = (n: number) => Math.round(n).toLocaleString("en-GB");
const playsText = (n: number) => `${n0(n)} play${n === 1 ? "" : "s"}`;

// A number that counts up from 0 once the slide is showing.
function useCount(target: number, ms = 1400, delay = 0) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setV(target); return; }
    let raf = 0, start = 0;
    const tick = (t: number) => {
      if (!start) start = t;
      const p = Math.min(1, Math.max(0, (t - start - delay) / ms));
      setV(target * (1 - Math.pow(1 - p, 3)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, delay]);
  return v;
}
function Count({ to, ms, delay, pct }: { to: number; ms?: number; delay?: number; pct?: boolean }) {
  const v = useCount(to, ms, delay);
  return <>{pct ? Math.round(v) : n0(v)}{pct ? "%" : ""}</>;
}

// Staggered entrance: each piece waits its turn.
const at = (ms: number): CSSProperties => ({ animationDelay: `${ms}ms` });

function Ticker({ text, red = true }: { text: string; red?: boolean }) {
  const run = Array.from({ length: 6 }, () => `${text}  ///  `).join("");
  return (
    <div className={`st-ticker${red ? "" : " alt"}`} aria-hidden>
      <span>{run}</span><span>{run}</span>
    </div>
  );
}
function Top({ d }: { d: ListeningData }) {
  return (
    <div className="st-top in-fade" style={at(100)}>
      <span>@{d.name.replace(/\s+/g, "").toLowerCase()}</span><span>{d.year}</span>
    </div>
  );
}
function Title({ lines, delay = 250 }: { lines: string[]; delay?: number }) {
  return (
    <h2 className={`st-title${Math.max(...lines.map((l) => l.length)) > 11 ? " long" : ""}`}>
      {lines.map((l, i) => <span key={i} className="st-glitch in-slam" data-t={l} style={at(delay + i * 180)}>{l}</span>)}
    </h2>
  );
}
function Status({ s, big }: { s: string; big?: boolean }) {
  const c = STATUS_COLOURS[s] ?? "#8a8a8a";
  return <span className={`st-status${big ? " big" : ""}`} style={{ background: c }}>{s.toUpperCase()}</span>;
}
function Cover({ src, title, className = "" }: { src: string | null; title: string; className?: string }) {
  const [bad, setBad] = useState(false);
  return (
    <span className={`st-cover ${className}`}>
      {src && !bad
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={thumb(src, 640)} alt="" onError={() => setBad(true)} />
        : <span className="st-cover-none">{title.slice(0, 2).toUpperCase()}</span>}
    </span>
  );
}

function SongList({ d, songs, bar, title, sub }: { d: ListeningData; songs: ListeningSong[]; bar: string; title: string; sub: string }) {
  return (
    <>
      <Ticker text={bar} />
      <Top d={d} />
      <Title lines={[title]} />
      <p className="st-sub in-fade" style={at(500)}>{sub}</p>
      <ol className="st-list">
        {songs.slice(0, 5).map((s, i) => (
          <li key={i} className="in-right" style={at(700 + i * 260)}>
            <Cover src={s.cover} title={s.title} />
            <span className="st-li-main">
              <span className="st-rank">{String(i + 1).padStart(2, "0")}</span>
              <b>{s.title}</b>
              <span className="st-dim">{s.artist}</span>
              <span className="st-tags">
                {s.status && <Status s={s.status} />}
                <span className="st-box"><Count to={s.plays} delay={700 + i * 260} ms={900} /> {s.plays === 1 ? "PLAY" : "PLAYS"}</span>
              </span>
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}

function Slide({ name, d }: { name: StoryName; d: ListeningData }): ReactNode {
  switch (name) {
    case "unwrapped": {
      const g = d.gaps?.[0];
      const lines = [
        "intercepting year-end recap...", "access granted", "reading listening history",
        `${n0(d.totalPlays)} plays found`, `${n0(d.offGridPlays)} plays they never counted`,
        ...(g && g.total > g.heard ? [`${n0(g.total - g.heard)} ${g.name} songs you never played`] : []),
      ];
      const after = 300 + lines.length * 420;
      return (
        <>
          <Ticker text="SIGNAL HIJACKED" />
          <Top d={d} />
          <div className="st-term">
            {lines.map((l, i) => <div key={i} className={`in-type${i === lines.length - 1 ? " last" : ""}`} style={at(300 + i * 420)}>&gt; {l}</div>)}
          </div>
          <Title lines={["YOUR YEAR,", "UNWRAPPED//"]} delay={after} />
          <p className="st-body in-fade" style={at(after + 500)}>The leaks, the local files, the songs that were never on streaming:</p>
          <span className="st-box st-box-big in-pop" style={at(after + 800)}>[ NOW COUNTED ]</span>
          <div className="st-foot"><Ticker text="STATIC-CUTS// WAS HERE" /></div>
        </>
      );
    }
    case "on-repeat":
      return <SongList d={d} songs={d.topSongs} bar="INTERCEPTED" title="ON REPEAT//" sub="Your most played · local files count" />;
    case "off-the-grid":
      return <SongList d={d} songs={d.offGrid} bar="NOT ON STREAMING" title="OFF THE GRID//" sub="Your most played leaks · local files" />;
    case "missed": {
      const pct = d.totalPlays ? (d.offGridPlays / d.totalPlays) * 100 : 0;
      const s = d.offGrid[0];
      return (
        <>
          <Ticker text="WHAT THEY DIDN'T COUNT" />
          <Top d={d} />
          <Title lines={["WHAT SPOTIFY", "MISSED//"]} />
          <div className="st-hero in-fade" style={at(700)}>
            <span className="st-hero-n">{pct > 0 && pct < 1 ? "<1%" : <Count to={pct} pct delay={700} ms={1800} />}</span>
            <p className="st-body">of your plays were leaks and unreleased songs: {n0(d.offGridPlays)} plays of {n0(d.offGrid.length)} song{d.offGrid.length === 1 ? "" : "s"} that were never on Spotify to count.</p>
          </div>
          <div className="st-meter in-fade" style={at(900)}><span style={{ width: `${Math.max(2, Math.min(100, pct))}%`, ...at(1000) }} /></div>
          {s && (
            <div className="st-one in-up" style={at(2400)}>
              <span className="st-label">Your most-played one</span>
              <div className="st-one-row">
                <Cover src={s.cover} title={s.title} className="shadow" />
                <span className="st-li-main">
                  <b className="st-one-title">{s.title}</b>
                  <span className="st-dim">{s.artist}</span>
                  <span className="st-tags">{s.status && <Status s={s.status} />}<span className="st-box solid">{playsText(s.plays).toUpperCase()}</span></span>
                </span>
              </div>
            </div>
          )}
          <span className="st-link in-fade" style={at(2800)}>Counted from {d.source} · static-cuts.com</span>
        </>
      );
    }
    case "deep-cut": {
      const s = d.deepCut!;
      return (
        <>
          <Ticker text="DEEP CUT DETECTED" />
          <Top d={d} />
          <Title lines={["DEEP CUT//"]} />
          <p className="st-sub in-fade" style={at(450)}>Your most niche {d.favArtist ?? ""}</p>
          <div className="st-deep in-zoom" style={at(800)}>
            <Cover src={s.cover} title={s.title} className="shadow" />
            {s.status && <span className="st-stamp in-stamp" style={at(1800)}><Status s={s.status} big /></span>}
          </div>
          <b className="st-deep-title in-slam" style={at(1400)}>{s.title}</b>
          <span className="st-dim in-fade" style={at(1600)}>{s.artist}</span>
          <span className="st-tags in-pop" style={at(2200)}>
            <span className="st-box solid big">{s.listeners === null ? "TOO RARE TO CHART" : <>ONLY <Count to={s.listeners} delay={2200} /> LISTENERS</>}</span>
            <span className="st-box">YOU: {playsText(s.plays).toUpperCase()}</span>
          </span>
        </>
      );
    }
    case "missing-out": {
      const g = d.gaps![0];
      const missing = Math.max(0, g.total - g.heard);
      const pct = g.total ? Math.max(g.heard ? 1 : 0, Math.round((g.heard / g.total) * 100)) : 0;
      return (
        <>
          <Ticker text="YOU'RE MISSING OUT" />
          <Top d={d} />
          <Title lines={["WHAT YOU'RE", "MISSING//"]} />
          <div className="st-hero in-fade" style={at(700)}>
            <span className="st-hero-n"><Count to={missing} delay={700} ms={1800} /></span>
            <b className="st-hero-label">{g.name} songs you&apos;ve never played</b>
            <p className="st-body">You played {n0(g.heard)} of their {n0(g.total)} ({pct}%). {n0(g.offStreaming)} are leaks and snippets streaming will never give you.</p>
          </div>
          {(d.gaps ?? []).slice(1, 3).map((a, i) => (
            <div key={a.artistId} className="st-bar in-fade" style={at(1800 + i * 300)}>
              <span><b>{a.name}</b><span className="st-dim">heard {n0(a.heard)} / {n0(a.total)}</span></span>
              <div className="st-meter"><span style={{ width: `${Math.max(2, a.total ? (a.heard / a.total) * 100 : 0)}%`, ...at(1900 + i * 300) }} /></div>
            </div>
          ))}
          {g.picks.length > 0 && (
            <div className="st-picks">
              <span className="st-label in-fade" style={at(2500)}>Start digging</span>
              {g.picks.slice(0, 3).map((p, i) => (
                <div key={i} className="st-pick in-right" style={at(2700 + i * 220)}>
                  <Cover src={p.cover} title={p.title} />
                  <span className="st-li-main"><b>{p.title}</b>{p.status && <span className="st-tags"><Status s={p.status} /></span>}</span>
                </div>
              ))}
            </div>
          )}
        </>
      );
    }
    case "summary": {
      const g = d.gaps?.[0];
      const pct = g && g.total ? Math.max(g.heard ? 1 : 0, Math.round((g.heard / g.total) * 100)) : null;
      const closer = g && pct !== null && pct < 100 ? `You've heard ${pct}% of ${g.name}. Go dig//` : "They wrapped it. We unwrapped it//";
      const pic = d.topArtists[0]?.image ?? d.topSongs[0]?.cover ?? null;
      return (
        <>
          <Ticker text="TRANSMISSION ENDS" />
          <Top d={d} />
          <div className="st-photo in-zoom" style={at(200)}><Cover src={pic} title={d.topArtists[0]?.name ?? "SC"} className="shadow duo" /></div>
          <div className="st-cols">
            {([["Top artists", d.topArtists.map((a) => a.name)], ["Top songs", d.topSongs.map((s) => s.title)]] as [string, string[]][]).map(([h, items], c) => (
              <div key={h}>
                <span className="st-label in-fade" style={at(700 + c * 150)}>{h}</span>
                <ol>{items.slice(0, 5).map((t, i) => <li key={i} className="in-up" style={at(850 + c * 150 + i * 140)}><span className="st-num">{i + 1}</span>{t}</li>)}</ol>
              </div>
            ))}
          </div>
          <div className="st-cols st-stats in-fade" style={at(1800)}>
            <div><span className="st-label">Plays</span><span className="st-stat"><Count to={d.totalPlays} delay={1800} /></span></div>
            <div><span className="st-label">Never on streaming</span><span className="st-stat"><Count to={d.offGridPlays} delay={1800} /></span></div>
          </div>
          <b className="st-closer in-slam" style={at(2600)}>{closer}</b>
          <span className="st-link in-fade" style={at(2900)}>Unwrap yours · static-cuts.com/year</span>
        </>
      );
    }
  }
}

export default function Story({ name, data, paused }: { name: StoryName; data: ListeningData; paused: boolean }) {
  const accent = data.accent ?? "#8B7CF6";
  return (
    <div className={`st-frame st-${name}${paused ? " paused" : ""}`} style={{ "--acc": accent } as CSSProperties}>
      <div className="st-in"><Slide name={name} d={data} /></div>
    </div>
  );
}
