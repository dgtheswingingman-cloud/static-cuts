// Supabase Edge Function: link-lookup
//
// Share to Static-Cuts (the Android app's share sheet, and /share): a link
// to a song on Spotify, YouTube, SoundCloud, Apple Music or Deezer, to that
// song in the archive. First by the link itself (rpc_link_lookup knows the
// archive's Spotify and Deezer links); otherwise the page's own title is read
// (artist and song) and matched like a play. Only those sites' public pages
// are read; nothing is stored.
//
// POST {url}  ->  {found: true, song: {track_id, title, artist, status, year,
//                  versions, cover_url, ...}}
//               | {found: false, guess: {artist, title} | null}

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// The music sites a link may point to (and their short-link hosts).
const HOSTS = /(^|\.)(spotify\.com|spotify\.link|youtube\.com|youtu\.be|soundcloud\.com|apple\.com|deezer\.com|deezer\.page\.link|link\.deezer\.com)$/i;
const okUrl = (u: string) => { try { const x = new URL(u); return x.protocol === "https:" && HOSTS.test(x.hostname); } catch { return false; } };

// Short links (spotify.link, on.soundcloud.com, deezer.page.link) to the real
// page, never leaving the music sites.
async function expand(u: string): Promise<string> {
  for (let i = 0; i < 4; i++) {
    const host = new URL(u).hostname;
    if (!/spotify\.link|on\.soundcloud\.com|page\.link|link\.deezer\.com|youtu\.be/i.test(host)) return u;
    const r = await fetch(u, { redirect: "manual", headers: { "User-Agent": "Mozilla/5.0 (Static-Cuts link lookup)" } });
    const next = r.headers.get("location");
    await r.body?.cancel();
    if (!next) return u;
    const abs = new URL(next, u).toString();
    if (!okUrl(abs)) return u;
    u = abs;
  }
  return u;
}

const meta = (html: string, prop: string) => {
  const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, "i"))
    ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, "i"));
  return m ? decode(m[1]).trim() : null;
};
const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
// "Song (Official Video) [Prod. X]" -> "Song"
const clean = (t: string) => t.replace(/\s*[([](official|music|lyric|audio|visuali[sz]er|video|prod\.?|hq|4k)[^)\]]*[)\]]/gi, "").trim();

// Artist and title from the page, per site.
async function guess(u: string): Promise<{ artist: string; title: string } | null> {
  const host = new URL(u).hostname;
  const get = async (url: string) => {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (Static-Cuts link lookup)", "Accept-Language": "en" } });
    return r.ok ? await r.text() : "";
  };
  if (/youtube\.com|youtu\.be/i.test(host)) {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(u)}`);
    if (!r.ok) return null;
    const o = await r.json();
    const t = String(o?.title ?? ""), a = String(o?.author_name ?? "").replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").trim();
    const m = t.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    return m ? { artist: m[1].trim(), title: clean(m[2]) } : t ? { artist: a, title: clean(t) } : null;
  }
  if (/soundcloud\.com/i.test(host)) {
    const r = await fetch(`https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(u)}`);
    if (!r.ok) return null;
    const o = await r.json();
    const m = String(o?.title ?? "").match(/^(.+)\s+by\s+(.+)$/);
    return m ? { title: clean(m[1]), artist: m[2].trim() } : null;
  }
  const html = await get(u);
  if (!html) return null;
  const title = meta(html, "og:title");
  if (!title) return null;
  if (/spotify/i.test(host)) {
    // og:description: "Lucki · Song · 2022"
    const artist = (meta(html, "og:description") ?? "").split("·")[0]?.trim();
    return artist ? { artist, title: clean(title) } : null;
  }
  if (/apple\.com/i.test(host)) {
    const m = title.replace(/\s+on Apple\s+Music$/i, "").match(/^(.+)\s+by\s+(.+)$/);
    return m ? { title: clean(m[1]), artist: m[2].trim() } : null;
  }
  if (/deezer/i.test(host)) {
    const m = title.match(/^(.+?)\s+[-–]\s+(.+)$/);
    return m ? { title: clean(m[1]), artist: m[2].trim() } : null;
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  let body: any = {};
  try { body = await req.json(); } catch { /* empty */ }
  // Share sheets send text like "Listen to this! https://..."; take the link.
  const raw = String(body?.url ?? "").match(/https?:\/\/\S+/)?.[0]?.replace(/[)\].,!]+$/, "") ?? "";
  if (!okUrl(raw)) return json({ error: "That isn't a Spotify, YouTube, SoundCloud, Apple Music or Deezer link." }, 400);
  try {
    const url = await expand(raw);
    const { data: direct } = await db.rpc("rpc_link_lookup", { p_url: url });
    if (direct) return json({ found: true, song: direct, url });
    const g = await guess(url).catch(() => null);
    if (g?.artist && g?.title) {
      const { data: byName } = await db.rpc("rpc_link_lookup", { p_url: url, p_artist: g.artist, p_title: g.title });
      if (byName) return json({ found: true, song: byName, url, guess: g });
    }
    return json({ found: false, guess: g, url });
  } catch (e: any) {
    return json({ error: String(e?.message ?? e) }, 502);
  }
});
