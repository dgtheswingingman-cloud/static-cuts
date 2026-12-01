"use client";

// "Keep digging": at the bottom of a song page, more songs by the same artist
// (same project first) and artists fans also like, so someone who lands on
// one song from a search has somewhere to go next. See rpc_song_more.

import "../../styles/keep-digging.css";
import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { thumb } from "@/lib/thumb";
import SimilarArtists from "../../artist/[id]/SimilarArtists";

type More = { id: string; title: string; release_status: string | null; album: string | null; cover_url: string | null };

export default function KeepDigging({ trackId, artistId, artistName }: { trackId: string; artistId: string; artistName?: string | null }) {
  const [more, setMore] = useState<More[] | null>(null);
  useEffect(() => {
    let live = true;
    supabase.rpc("rpc_song_more", { p_id: trackId, p_limit: 8 }).then(({ data }) => { if (live) setMore((data as More[]) ?? []); });
    return () => { live = false; };
  }, [trackId]);

  return (
    <section className="kd" aria-label="Keep digging">
      {more && more.length > 0 && (
        <>
          <div className="kd-head">
            <div className="section-label">More from {artistName ?? "this artist"}</div>
            <Link href={`/artist/${artistId}`}>every song →</Link>
          </div>
          <div className="kd-grid">
            {more.map((m) => (
              <Link key={m.id} href={`/song/${m.id}`} className="kd-item">
                {m.cover_url
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={thumb(m.cover_url)} alt="" loading="lazy" />
                  : <span className="kd-blank">SC//</span>}
                <span className="kd-title">{m.title}</span>
                <span className="kd-sub">{[m.release_status !== "released" ? m.release_status : null, m.album].filter(Boolean).join(" · ") || "single"}</span>
              </Link>
            ))}
          </div>
        </>
      )}
      <SimilarArtists artistId={artistId} />
    </section>
  );
}
