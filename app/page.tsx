// The homepage. The full page loads in the browser (it shows your own
// artists and collection), but the server sends the main artists and the
// latest leaks as plain text first, so search engines can read the homepage
// and follow it to the artist and song pages. The browser's page replaces
// that text once it has loaded.

import Link from "next/link";
import { supabase } from "@/lib/supabase";
import HomeView from "./HomeView";

// Built once an hour and kept, so crawlers don't each cost a fresh build.
export const revalidate = 3600;

type HomeArtist = { id: string; name: string; track_count: number | null; featured: number | null };
type Leak = { id: string; title: string; leak_date: string; artists: { name: string } | { name: string }[] | null };

const day = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export default async function HomePage() {
  const today = new Date().toISOString().slice(0, 10);
  const [{ data: a }, { data: l }] = await Promise.all([
    supabase.rpc("rpc_home_artists", { p_mine: false }),
    supabase.from("tracks").select("id, title, leak_date, artists(name)")
      .eq("release_status", "leaked").is("parent_track_id", null).not("leak_date", "is", null).lte("leak_date", today)
      .order("leak_date", { ascending: false }).limit(20),
  ]);
  const artists = ((a as HomeArtist[] | null) ?? [])
    .filter((x) => x.featured != null)
    .sort((x, y) => (x.featured ?? 1e9) - (y.featured ?? 1e9))
    .slice(0, 60);
  const leaks = (l as Leak[] | null) ?? [];
  const name = (x: Leak) => (Array.isArray(x.artists) ? x.artists[0]?.name : x.artists?.name) ?? "";

  return (
    <HomeView>
      <div className="song-ssr">
        <p>
          Static-Cuts// is a fan-made archive of every song by the artists people follow most closely: releases,
          leaks, snippets and unreleased tracks, with every version, its history and credits.
        </p>
        {leaks.length > 0 && (
          <>
            <h2>Latest leaks</h2>
            <ul>
              {leaks.map((x) => (
                <li key={x.id}><Link href={`/song/${x.id}`}>{x.title}</Link>{name(x) ? ` by ${name(x)}` : ""} · leaked {day(x.leak_date)}</li>
              ))}
            </ul>
          </>
        )}
        {artists.length > 0 && (
          <>
            <h2>Artists</h2>
            <ul>
              {artists.map((x) => (
                <li key={x.id}><Link href={`/artist/${x.id}`}>{x.name}</Link>{x.track_count ? ` · ${x.track_count.toLocaleString("en-GB")} songs` : ""}</li>
              ))}
            </ul>
          </>
        )}
        <p className="empty-state">loading archive…</p>
      </div>
    </HomeView>
  );
}
