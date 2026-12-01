// "Archives" row in the footer: plain links to the main (launch) artists on
// every page, so search engines see them as the site's most important pages
// and people always have a way in. Server-rendered; nothing shows if the
// database is slow.

import Link from "next/link";
import { supabase } from "@/lib/supabase";

export default async function FooterArtists() {
  const { data } = await supabase.rpc("rpc_footer_artists");
  const list = (data as { id: string; name: string }[] | null) ?? [];
  if (!list.length) return null;
  return (
    <nav className="site-archives" aria-label="Main archives">
      <span>Archives:</span>
      {list.map((a) => <Link key={a.id} href={`/artist/${a.id}`}>{a.name}</Link>)}
    </nav>
  );
}
