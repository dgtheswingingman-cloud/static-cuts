"use client";

// Owner tab: the weekly "help wanted" Instagram post (leaked songs with no
// leak date). Made on Thursday for Sunday 18:00; it only goes out once you
// approve it here. See 20261201210000_social_help_wanted.sql.

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type Help = { id: string; post_date: string; songs: { id: string; title: string; artist: string }[]; approved: boolean; skipped: boolean; posted: boolean; caption: string };

const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

export default function HelpPostPanel() {
  const [list, setList] = useState<Help[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => supabase.rpc("owner_social_help").then(({ data }) => setList((data as Help[]) ?? []));
  useEffect(() => { load(); }, []);
  async function decide(id: string, approve: boolean) {
    setBusy(true);
    await supabase.rpc("owner_social_help_decide", { p_id: id, p_approve: approve });
    setBusy(false);
    load();
  }
  return (
    <section className="cr-box">
      <div className="section-label">Help wanted post <span className="comment-meta">· Instagram, Sundays 18:00, only once you approve it</span></div>
      {!list ? <div className="comment-meta">loading…</div> : list.length === 0 ? (
        <div className="comment-meta">Nothing waiting. The next one is made on Thursday.</div>
      ) : list.map((p) => (
        <div key={p.id} style={{ marginBottom: 14 }}>
          <div style={{ marginBottom: 6 }}>
            <b>{day(p.post_date)}</b>{" "}
            <span className="comment-meta">{p.posted ? "· posted" : p.approved ? "· approved, goes out at 18:00" : p.skipped ? "· skipped" : "· waiting for you"}</span>
          </div>
          <ol style={{ margin: "0 0 8px", paddingLeft: 20, fontSize: "0.85rem" }}>
            {p.songs.map((s) => <li key={s.id}><a href={`/song/${s.id}`} className="text-link">{s.title}</a> <span className="comment-meta">· {s.artist}</span></li>)}
          </ol>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <a href={`/social/slide?id=${p.id}&f=ig`} target="_blank" rel="noopener noreferrer" className="text-link">see the picture</a>
            {!p.posted && !p.approved && <button className="comment-post-btn" disabled={busy} onClick={() => decide(p.id, true)}>Approve</button>}
            {!p.posted && !p.skipped && <button className="inline-link-btn" disabled={busy} onClick={() => decide(p.id, false)}>{p.approved ? "Cancel" : "Skip this week"}</button>}
          </div>
        </div>
      ))}
    </section>
  );
}
