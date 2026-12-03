"use client";

// Posts & picks: the weekly "help wanted" post (owner only). One main artist
// a week and five of their songs missing something anyone might know (heard
// it?, no cover, release date?, which album?). Made on Thursday for Sunday
// 18:00; it only goes out once you approve it here.
// See 20261203033000_help_post_general.sql.

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useIsOwner } from "../../useIsAdmin";
import { ModButton, ModTag } from "../../components/Mod";

type Help = {
  id: string; post_date: string; approved: boolean; skipped: boolean; posted: boolean; caption: string;
  songs: { id: string; title: string; artist: string; gap?: string }[];
};

const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

export default function HelpPost() {
  const isOwner = useIsOwner();
  const [list, setList] = useState<Help[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => supabase.rpc("owner_social_help").then(({ data }) => setList((data as Help[]) ?? []));
  useEffect(() => { if (isOwner) load(); }, [isOwner]);
  if (!isOwner) return null;

  async function decide(id: string, approve: boolean) {
    setBusy(true);
    await supabase.rpc("owner_social_help_decide", { p_id: id, p_approve: approve });
    setBusy(false);
    load();
  }

  return (
    <section className="soc-help">
      <div className="soc-help-head">
        <strong>Help wanted post</strong>
        <span>Instagram, Sundays 18:00. Only goes out once you approve it.</span>
      </div>
      {!list ? <p className="soc-help-note">Loading…</p> : list.length === 0 ? (
        <p className="soc-help-note">Nothing waiting. The next one is made on Thursday.</p>
      ) : list.map((p) => (
        <div key={p.id} className="soc-help-post">
          <div className="soc-help-day">
            <b>{day(p.post_date)}</b>{" "}
            <ModTag kind={p.posted || p.approved ? "good" : undefined}>
              {p.posted ? "posted" : p.approved ? "approved, goes out at 18:00" : p.skipped ? "skipped" : "waiting for you"}
            </ModTag>
          </div>
          <ol className="soc-help-songs">
            {p.songs.map((s) => (
              <li key={s.id}>
                <Link href={`/song/${s.id}`} className="text-link">{s.title}</Link>
                <span> · {s.artist}{s.gap ? <> · <em>{s.gap}</em></> : null}</span>
              </li>
            ))}
          </ol>
          <div className="soc-help-actions">
            <a href={`/social/slide?id=${p.id}&f=ig`} target="_blank" rel="noopener noreferrer" className="mod-btn plain">See the picture</a>
            {!p.posted && !p.approved && <ModButton kind="approve" busy={busy} onClick={() => decide(p.id, true)}>Approve</ModButton>}
            {!p.posted && !p.skipped && <ModButton kind="dismiss" busy={busy} onClick={() => decide(p.id, false)}>{p.approved ? "Cancel" : "Skip this week"}</ModButton>}
          </div>
        </div>
      ))}
    </section>
  );
}
