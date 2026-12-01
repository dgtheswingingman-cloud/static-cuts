"use client";

// Counts real people, not bots. Vercel's numbers were mostly scrapers (one
// page each, desktop, almost no phones), so the site keeps its own count:
// a visit only counts once the visitor has actually touched the page
// (scrolled, tapped, clicked or typed), which crawlers don't do.
// Nothing personal: a random id kept in this browser (no cookie, no IP),
// the page path, the site that sent them (just its name) and phone or not.
// See sc_visit_log (20261201140000).

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase";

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
    const send = () => {
      if (sent) return;
      sent = true;
      off();
      const id = visitorId();
      if (!id) return;
      let ref: string | null = null;
      try { ref = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, "") : null; } catch { ref = null; }
      if (ref === "static-cuts.com") ref = null;
      const mobile = matchMedia("(pointer: coarse)").matches;
      supabase.rpc("sc_visit_log", { p_visitor: id, p_path: path.slice(0, 200), p_ref: ref, p_mobile: mobile }).then(() => {}, () => {});
    };
    const events = ["pointerdown", "keydown", "scroll", "touchstart"] as const;
    const off = () => events.forEach((e) => window.removeEventListener(e, send));
    events.forEach((e) => window.addEventListener(e, send, { passive: true, once: true }));
    return off;
  }, [path]);
  return null;
}
