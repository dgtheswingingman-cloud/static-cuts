// An artist page: /artist/<id>. The full page loads in the browser (it shows
// your collection), but the server sends the artist's facts and songs as
// plain text first, so search engines can read them. The browser's page
// replaces that text once it has loaded. (Title and link preview: layout.tsx.)

import Link from "next/link";
import { notFound } from "next/navigation";
import { supabase } from "@/lib/supabase";
import ArtistView from "./ArtistView";

// Each page is built once and kept for a day, so crawlers visiting
// hundreds of thousands of pages don't each cost a fresh build. (Only the
// server's plain-text version is kept; your own collection and ratings
// still load live in the browser.)
export const revalidate = 86400;
// No pages are built ahead of time; each is built on its first visit and
// then kept (without this, Next.js builds the page fresh on every visit).
export async function generateStaticParams() {
  return [];
}

type Props = { params: Promise<{ id: string }> };
type Song = { id: string; title: string; release_status: string | null; album: string | null };

const LIST = 300;

export default async function ArtistPage({ params }: Props) {
  const { id } = await params;
  // The songs people know first (released, leaked, snippets), then the rest,
  // so big artists show their real catalogue to search engines rather than
  // the first 300 titles A–Z (mostly songs nobody searches for).
  const [a, songs, others, total, unreleased, similar] = await Promise.all([
    supabase.from("artists").select("id, name, bio, country, real_name, active_from, image_url").eq("id", id).maybeSingle(),
    supabase.from("tracks").select("id, title, release_status, album").eq("artist_id", id).is("parent_track_id", null)
      .in("release_status", ["released", "leaked", "snippet"]).order("title").limit(LIST),
    supabase.from("tracks").select("id, title, release_status, album").eq("artist_id", id).is("parent_track_id", null)
      .or("release_status.is.null,release_status.not.in.(released,leaked,snippet)").not("album", "is", null).order("title").limit(LIST),
    supabase.from("tracks").select("id", { count: "exact", head: true }).eq("artist_id", id).is("parent_track_id", null),
    supabase.from("tracks").select("id", { count: "exact", head: true }).eq("artist_id", id).is("parent_track_id", null).neq("release_status", "released"),
    supabase.rpc("rpc_similar_artists", { p_artist: id, p_limit: 12 }),
  ]);
  // Really not there (not just the database being slow): a proper 404.
  if (!a.error && !a.data) notFound();
  const artist = a.data as { id: string; name: string; bio: string | null; country: string | null; real_name: string | null; active_from: string | null; image_url: string | null } | null;
  if (!artist) return <ArtistView />;

  const list = [...((songs.data ?? []) as Song[]), ...((others.data ?? []) as Song[])].slice(0, LIST);
  const n = (x: number | null) => (x ?? 0).toLocaleString("en-GB");
  const bio = artist.bio ? artist.bio.replace(/<[^>]+>/g, "").trim() : "";
  const shortBio = bio.length > 400 ? bio.slice(0, 400).replace(/\s+\S*$/, "") + "…" : bio;
  const ld = {
    "@context": "https://schema.org",
    "@type": "MusicGroup",
    name: artist.name,
    url: `https://static-cuts.com/artist/${artist.id}`,
    ...(artist.image_url ? { image: artist.image_url } : {}),
    ...(artist.active_from ? { foundingDate: String(artist.active_from).slice(0, 4) } : {}),
    ...(list.length ? { track: list.slice(0, 50).map((s) => ({ "@type": "MusicRecording", name: s.title, url: `https://static-cuts.com/song/${s.id}` })) } : {}),
  };

  return (
    <ArtistView>
      <div className="song-ssr">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
        <h1>{artist.name}</h1>
        <p>
          {n(total.count)} songs logged{unreleased.count ? `, ${n(unreleased.count)} of them unreleased, leaked or snippets` : ""}.
          {artist.real_name ? ` Real name: ${artist.real_name}.` : ""}
          {artist.country ? ` From ${artist.country}.` : ""}
        </p>
        {shortBio && <p>{shortBio}</p>}
        {list.length > 0 && (
          <>
            <h2>Songs{(total.count ?? 0) > list.length ? ` (${list.length} of ${n(total.count)})` : ""}</h2>
            <ul>
              {list.map((s) => (
                <li key={s.id}>
                  <Link href={`/song/${s.id}`}>{s.title}</Link>
                  {s.release_status && s.release_status !== "released" ? ` (${s.release_status})` : ""}
                  {s.album ? ` · ${s.album}` : ""}
                </li>
              ))}
            </ul>
          </>
        )}
        {/* Links between artists, so search engines can move between them. */}
        {((similar.data as { id: string; name: string }[] | null) ?? []).length > 0 && (
          <>
            <h2>Fans also like</h2>
            <ul>
              {(similar.data as { id: string; name: string }[]).map((s) => (
                <li key={s.id}><Link href={`/artist/${s.id}`}>{s.name}</Link></li>
              ))}
            </ul>
          </>
        )}
        <p className="empty-state">loading…</p>
      </div>
    </ArtistView>
  );
}
