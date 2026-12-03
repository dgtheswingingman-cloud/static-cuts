"use client";
import "../styles/wrapped.css";

// Your year, unwrapped: full-screen story slides from your Last.fm plays,
// styled as Static-Cuts breaking into the year-end recap. Each slide is the
// actual share picture, so what you see is what you share. Tap (or press
// →) to go on, ← to go back.

import { useEffect, useState } from "react";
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

export default function Wrapped({ data, slides, onClose }: { data: ListeningData; slides: Slide[] | null; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [busy, setBusy] = useState(false);
  const review = data;

  const total = slides?.length ?? 0;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setI((x) => Math.min(x + 1, Math.max(0, total - 1)));
      if (e.key === "ArrowLeft") setI((x) => Math.max(x - 1, 0));
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [total, onClose]);

  const s = slides?.[i];
  async function share() {
    if (!s) return;
    setBusy(true);
    await shareBlob(s.blob, `static-cuts-${review.year}-${s.name}`, `My ${review.year}, unwrapped by Static-Cuts//`);
    setBusy(false);
  }

  // On top of everything (the side menu included).
  return createPortal(
    <div className="wrapped" role="dialog" aria-label={`Your ${review.year}`}>
      <div className="wrapped-bars">
        {(slides ?? [null]).map((_, k) => <span key={k} className={k <= i ? "on" : ""} />)}
      </div>
      <button className="wrapped-close" aria-label="Close" onClick={onClose}>×</button>
      <div className="wrapped-slide wrapped-pic"
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          if (e.clientX - r.left < r.width / 3) setI((x) => Math.max(x - 1, 0));
          else setI((x) => Math.min(x + 1, Math.max(0, total - 1)));
        }}>
        {s
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={s.url} alt={`Your ${review.year}: ${s.name}`} />
          : <div className="wrapped-note">Making your year…</div>}
      </div>
      <div className="wrapped-foot">
        <button className="tab" disabled={busy || !s} onClick={share}>{busy ? "…" : "Share this slide//"}</button>
        <span className="comment-meta">{total ? `${i + 1} / ${total}` : ""}</span>
      </div>
    </div>,
    document.body,
  );
}
