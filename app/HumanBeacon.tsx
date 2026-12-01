"use client";

// Counts real people, not bots. Vercel's numbers were mostly scrapers (one
// page each, desktop, almost no phones), so the site keeps its own count:
// a visit only counts once the visitor has actually touched the page
// (scrolled, tapped, clicked or typed) AND has had it open on screen for at
// least 5 seconds. Scrapers that scroll and leave straight away don't count.
// Nothing personal: a random id kept in this browser (no cookie, no IP),
// the page path, the site that sent them (just its name) and phone or not.
// See sc_visit_log (20261201140000).

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase";

const MIN_SECONDS = 5;

function visitorId(): string | null {
  try {
    let id = localStorage.getItem("sc_vid");
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem("sc_vid", id);
    }
    return id;
  } catch {
    return null;
  }
}

export default function HumanBeacon() {
  const path = usePathname();
  useEffect(() => {
    if (typeof window === "undefined" || location.hostname !== "static-cuts.com") return;
    let sent = false;
    let touched = false;
    let seen = 0; // seconds the page has been visible
    const send = () => {
      if (sent || !touched || seen < MIN_SECONDS) return;
      sent = true;
      cleanup();
      const id = visitorId();
      if (!id) return;
      let ref: string | null = null;
      try { ref = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, "") : null; } catch { ref = null; }
      if (ref === "static-cuts.com") ref = null;
      const mobile = matchMedia("(pointer: coarse)").matches;
      supabase.rpc("sc_visit_log", { p_visitor: id, p_path: path.slice(0, 200), p_ref: ref, p_mobile: mobile }).then(() => {}, () => {});
    };
    const touch = () => { touched = true; send(); };
    const events = ["pointerdown", "keydown", "scroll", "touchstart"] as const;
    const tick = setInterval(() => { if (document.visibilityState === "visible") { seen++; send(); } }, 1000);
    const cleanup = () => { clearInterval(tick); events.forEach((e) => window.removeEventListener(e, touch)); };
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    return cleanup;
  }, [path]);
  return null;
}
