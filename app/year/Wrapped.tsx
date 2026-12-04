"use client";
import "../styles/wrapped.css";

// Your year, unwrapped: full-screen story slides from your plays, styled as
// Static-Cuts breaking into the year-end recap. The slides animate in the
// page (Story.tsx) and move on by themselves; each one's share picture is
// drawn in the background. Tap (or →) to go on, the left side (or ←) to go
// back, hold to pause.

import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import Story, { storyPlan } from "./Story";
import { createPortal } from "react-dom";
import { shareBlob, yearDeepCut, yearHijack, yearMissed, yearMissingOut, yearOffGrid, yearOnRepeat, yearSummary, type ListeningData } from "../components/cards";

export type Slide = { name: string; url: string; blob: Blob };

// Draws every slide in the background as soon as the page has the data, so
// pressing play shows them straight away.
export function useSlides(data: ListeningData | null) {
  const [slides, setSlides] = useState<Slide[] | null>(null);
  useEffect(() => {
    setSlides(null);
    if (!data) return;
    let gone = false;
    const made: string[] = [];
    (async () => {
      const plan: [string, () => Promise<Blob | null>][] = [
        ["unwrapped", () => yearHijack(data)],
        ["on-repeat", () => yearOnRepeat(data)],
        ...(data.offGrid.length ? [
          ["off-the-grid", () => yearOffGrid(data)] as [string, () => Promise<Blob | null>],
          ["missed", () => yearMissed(data)] as [string, () => Promise<Blob | null>],
        ] : []),
        ...(data.deepCut ? [["deep-cut", () => yearDeepCut(data)] as [string, () => Promise<Blob | null>]] : []),
        ...(data.gaps?.length ? [["missing-out", () => yearMissingOut(data)] as [string, () => Promise<Blob | null>]] : []),
        ["summary", () => yearSummary(data)],
      ];
      const out: Slide[] = [];
      for (const [name, draw] of plan) {
        const blob = await draw();
        if (gone) return;
        if (!blob) continue;
        const url = URL.createObjectURL(blob);
        made.push(url);
        out.push({ name, url, blob });
        setSlides([...out]);
      }
    })();
    return () => { gone = true; made.forEach((u) => URL.revokeObjectURL(u)); };
  }, [data]);
  return slides;
}

// How long each slide shows before moving on (the last one stays).
const SLIDE_MS = 8000;

export default function Wrapped({ data, slides, onClose }: { data: ListeningData; slides: Slide[] | null; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState(false);
  const review = data;
  const plan = storyPlan(data);
  const total = plan.length;
  const name = plan[Math.min(i, total - 1)];
  const last = i >= total - 1;
  const next = () => setI((x) => Math.min(x + 1, total - 1));
  const prev = () => setI((x) => Math.max(x - 1, 0));

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") next();
      if (e.key === "ArrowLeft") prev();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total, onClose]);

  // Hold to pause, tap the left third to go back, the rest to go on.
  const down = useRef<{ at: number; x: number } | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function onDown(e: RPointerEvent) {
    down.current = { at: Date.now(), x: e.clientX };
    holdTimer.current = setTimeout(() => setHeld(true), 220);
  }
  function onUp(e: RPointerEvent) {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    const d = down.current; down.current = null;
    const wasHeld = held; setHeld(false);
    if (!d || wasHeld || Date.now() - d.at > 400) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    if (e.clientX - r.left < r.width / 3) prev(); else next();
  }

  // The share picture for this slide (made in the background).
  const s = slides?.find((x) => x.name === name);
  async function share() {
    if (!s) return;
    setBusy(true);
    await shareBlob(s.blob, `static-cuts-${review.year}-${s.name}`, `My ${review.year}, unwrapped by Static-Cuts//`);
    setBusy(false);
  }
  const paused = held || busy;

  // On top of everything (the side menu included).
  return createPortal(
    <div className="wrapped wrapped-story" role="dialog" aria-label={`Your ${review.year}`}>
      <div className="wrapped-bars">
        {plan.map((_, k) => (
          <span key={k} className={k < i ? "on" : ""}>
            {k === i && <i key={i} className={`wr-fill${paused ? " paused" : ""}`}
              style={{ animationDuration: `${SLIDE_MS}ms` }} onAnimationEnd={() => { if (!last) next(); }} />}
          </span>
        ))}
      </div>
      <button className="wrapped-close" aria-label="Close" onClick={onClose}>×</button>
      <div className="wrapped-slide wrapped-stage" onPointerDown={onDown} onPointerUp={onUp}
        onPointerCancel={() => { setHeld(false); down.current = null; }} onContextMenu={(e) => e.preventDefault()}>
        <Story key={name} name={name} data={data} paused={paused} />
      </div>
      <div className="wrapped-foot">
        <button className="tab" disabled={busy || !s} onClick={share}>{busy ? "…" : s ? "Share this slide//" : "Making picture…"}</button>
        <span className="comment-meta">{i + 1} / {total}</span>
      </div>
    </div>,
    document.body,
  );
}
