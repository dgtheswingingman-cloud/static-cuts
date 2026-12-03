"use client";

// Auto-posting switches on Posts & picks: whether the site posts the day's
// posts to X and Instagram by itself (supabase/functions/social-post), if
// each account is connected, and what went out lately. Only the owner can
// switch them; admins can see them.

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useIsOwner } from "../../useIsAdmin";

type P = "x" | "instagram" | "tiktok";
type Status = { ready?: boolean; error?: string | null; last_post_at?: string | null; account?: string | null };
type Auto = {
  on: Record<P, boolean>;
  status: Partial<Record<P, Status>>;
  recent: { platform: P; ok: boolean; error: string | null; at: string; kind: string }[];
};
const NAME: Record<P, string> = { x: "X", instagram: "Instagram", tiktok: "TikTok" };
const KIND: Record<string, string> = { song_of_day: "song of the day", on_this_day: "on this day", album_of_week: "album of the week", monthly: "roundup", help_wanted: "help wanted" };
const ago = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function AutoPost() {
  const isOwner = useIsOwner();
  const [a, setA] = useState<Auto | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    const { data, error } = await supabase.rpc("admin_social_auto");
    if (error) setErr(error.message); else setA(data as Auto);
  }
  useEffect(() => { load(); }, []);

  async function flip(p: P, on: boolean) {
    const { error } = await supabase.rpc("admin_social_auto_set", { p_platform: p, p_on: on });
    if (error) setErr(error.message); else load();
  }

  if (!a) return null;
  return (
    <section className="soc-auto">
      <div className="soc-auto-head">
        <b>Auto-post</b>
        <span>On this day at 12:00, song of the day at 17:00, album of the week Mondays 18:30, the roundup on the 1st at 12:30. Posted ones get ticked here.</span>
      </div>
      <div className="soc-auto-rows">
        {(["x", "instagram", "tiktok"] as P[]).map((p) => {
          const s = a.status[p] ?? {};
          const ready = !!s.ready;
          const state = p === "tiktok" ? "coming later (TikTok has to approve the app first)"
            : !ready ? "not connected yet"
            : s.error ? `last try failed: ${s.error}`
            : s.last_post_at ? `connected${s.account ? ` as @${s.account}` : ""} · last post ${ago(s.last_post_at)}`
            : `connected${s.account ? ` as @${s.account}` : ""}`;
          return (
            <div key={p} className="soc-auto-row">
              <span className="soc-auto-name">{NAME[p]}</span>
              <span className={`soc-auto-state${s.error ? " bad" : ready ? " good" : ""}`}>{state}</span>
              {isOwner && p !== "tiktok" && (
                <button className={`soc-auto-switch${a.on[p] ? " on" : ""}`} disabled={!ready && !a.on[p]}
                  onClick={() => flip(p, !a.on[p])} aria-pressed={a.on[p]}>
                  {a.on[p] ? "on" : "off"}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {a.recent.length > 0 && (
        <ul className="soc-auto-recent">
          {a.recent.slice(0, 5).map((r, i) => (
            <li key={i} className={r.ok ? "" : "bad"}>
              {ago(r.at)} · {NAME[r.platform]} · {KIND[r.kind] ?? r.kind} · {r.ok ? "posted" : `failed: ${r.error ?? "?"}`}
            </li>
          ))}
        </ul>
      )}
      {err && <p className="soc-auto-err">{err}</p>}
    </section>
  );
}
