"use client";

// "Filled in by NIX: featuring, leak date · Wrong?" under a song's details,
// so anyone can spot and report a mistake NIX made (it opens the usual
// correction form, which goes to review). See rpc_song_nix_fills.

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

const LABEL: Record<string, string> = {
  featured_artists: "featuring", producers: "producers", leak_date: "leak date", album: "era",
  aliases: "other names", title: "title", release_status: "status",
};

export default function NixFilled({ trackId }: { trackId: string }) {
  const [fields, setFields] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    supabase.rpc("rpc_song_nix_fills", { p_id: trackId }).then(({ data }) => { if (live) setFields((data as string[]) ?? []); });
    return () => { live = false; };
  }, [trackId]);
  if (!fields.length) return null;
  return (
    <div className="comment-meta" style={{ marginTop: 8 }}>
      Filled in by NIX, our archive bot: {fields.map((f) => LABEL[f] ?? f).join(", ")} ·{" "}
      <Link href={`/submit?type=correction&track_id=${encodeURIComponent(trackId)}`} className="text-link">Wrong? Fix it</Link>
    </div>
  );
}
