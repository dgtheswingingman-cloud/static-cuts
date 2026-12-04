// Supabase Edge Function: lastfm-me
//
// "Your Last.fm": for the signed-in person, reads their most-played songs and
// artists from Last.fm (their linked username) and matches them to the
// archive: which songs are here, which you've collected, which artists you
// follow. Two Last.fm calls a look, each taking a ticket from the shared
// Last.fm allowance.
//
// POST {period: "7day" | "1month" | "12month" | "overall", limit?: up to
// 1000 songs (default 100)} with the user's sign-in token. Each song comes
// back with its status, cover and whether it's on Spotify, for Your Year;
// deep_cut: true also finds your favourite artist's least-listened song you
// played (one more Last.fm call); from/to (unix seconds) reads exactly those
// dates instead of a period.
//
// source: "phone" reads your plays logged by the Static-Cuts Android app
// instead of Last.fm (no Last.fm username needed), with the same matching.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const service = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const PERIODS = ["7day", "1month", "12month", "overall"];

async function lastfm(params: Record<string, string>, key: string) {
  const { data: ok } = await service.rpc("sc_api_allow", { p_service: "lastfm", p_want: 1 });
  if (ok !== 1) throw new Error("Last.fm is busy with other jobs right now. Try again in a minute.");
  const q = new URLSearchParams({ ...params, api_key: key, format: "json" });
  const res = await fetch(`https://ws.audioscrobbler.com/2.0/?${q}`);
  const body = await res.json().catch(() => null);
  if (body?.error === 6) throw new Error("Last.fm doesn't know that username. Check it in Settings.");
  if (body?.error === 17) throw new Error("That Last.fm profile is private. Turn on public listening history in Last.fm's privacy settings.");
  if (body?.error === 29) throw new Error("Last.fm asked us to slow down. Try again in a few minutes.");
  if (!res.ok || body?.error) throw new Error(`Last.fm: ${body?.message ?? res.status}`);
  return body;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: who } = await service.auth.getUser(jwt);
  if (!who?.user) return json({ error: "Sign in first." }, 401);
  const key = Deno.env.get("LASTFM_API_KEY");
  if (!key) return json({ error: "Last.fm isn't set up on the site yet." }, 500);

  let body: any = {};
  try { body = await req.json(); } catch { /* defaults */ }
  const period = PERIODS.includes(body?.period) ? body.period : "1month";
  const limit = Math.min(1000, Math.max(1, parseInt(body?.limit ?? "100", 10) || 100));

  // As the person, so matching knows what they've collected and follow.
  const me = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
  const phone = body?.source === "phone";
  const { data: linked } = phone ? { data: null } : await me.rpc("rpc_my_lastfm");
  const username = phone ? "phone" : linked;
  if (!username) return json({ error: "Link your Last.fm username in Settings first." }, 400);

  try {
    let rawTracks: { title: string; artist: string; plays: number }[];
    let rawArtists: { name: string; plays: number }[];
    let total: number | null = null;
    if (phone) {
      // Plays from the app, for those dates (or the period up to now).
      const now = Date.now();
      const days: Record<string, number> = { "7day": 7, "1month": 30, "12month": 365, "overall": 36500 };
      const f = parseInt(body?.from ?? "", 10), t = parseInt(body?.to ?? "", 10);
      const fromIso = new Date(Number.isFinite(f) ? f * 1000 : now - days[period] * 864e5).toISOString();
      const toIso = new Date(Number.isFinite(t) ? t * 1000 : now + 6e4).toISOString();
      const { data: chart, error } = await me.rpc("rpc_my_play_chart", { p_from: fromIso, p_to: toIso, p_limit: limit });
      if (error) throw new Error(error.message);
      rawTracks = ((chart as any)?.tracks ?? []).map((x: any) => ({ title: String(x.title), artist: String(x.artist), plays: Number(x.plays) }));
      rawArtists = ((chart as any)?.artists ?? []).map((x: any) => ({ name: String(x.name), plays: Number(x.plays) }));
      total = Number((chart as any)?.total ?? 0);
    } else {
    // A date range (Your Year: 1 Jan to now) reads Last.fm's chart for exactly
    // those dates. Its "12month" top list can lag far behind (2 Dec: it had
    // 995 plays for a year where the last week alone had 293).
    const from = parseInt(body?.from ?? "", 10), to = parseInt(body?.to ?? "", 10);
    const ranged = Number.isFinite(from) && Number.isFinite(to) && to > from;
    // Last.fm's charts only cover finished weeks, so the plays since the last
    // chart week are added from the scrobble list itself (up to 2,000).
    let chartTo = to;
    let recent: { title: string; artist: string }[] = [];
    if (ranged) {
      const list = await lastfm({ method: "user.getweeklychartlist", user: username }, key);
      const ends = ((list?.weeklychartlist?.chart ?? []) as any[]).map((c) => parseInt(c?.to ?? "0", 10)).filter((x) => x > from && x <= to);
      chartTo = ends.length ? Math.max(...ends) : from;
      for (let page = 1; page <= 10 && chartTo < to; page++) {
        const r = await lastfm({ method: "user.getrecenttracks", user: username, from: String(chartTo), to: String(to), limit: "200", page: String(page) }, key);
        const items = ((r?.recenttracks?.track ?? []) as any[]).filter((t) => !t?.["@attr"]?.nowplaying);
        recent.push(...items.map((t) => ({ title: String(t?.name ?? ""), artist: String(t?.artist?.["#text"] ?? t?.artist?.name ?? "") })));
        if (page >= parseInt(r?.recenttracks?.["@attr"]?.totalPages ?? "1", 10)) break;
      }
    }
    const tracksBody = ranged
      ? (chartTo > from ? await lastfm({ method: "user.getweeklytrackchart", user: username, from: String(from), to: String(chartTo) }, key) : null)
      : await lastfm({ method: "user.gettoptracks", user: username, period, limit: String(limit) }, key);
    const artistsBody = ranged
      ? (chartTo > from ? await lastfm({ method: "user.getweeklyartistchart", user: username, from: String(from), to: String(chartTo) }, key) : null)
      : await lastfm({ method: "user.gettopartists", user: username, period, limit: "50" }, key);
    const songMap = new Map<string, { title: string; artist: string; plays: number }>();
    const addSong = (title: string, artist: string, plays: number) => {
      if (!title) return;
      const k = `${artist.toLowerCase()}\u0000${title.toLowerCase()}`;
      const x = songMap.get(k) ?? { title, artist, plays: 0 };
      x.plays += plays; songMap.set(k, x);
    };
    for (const t of ((ranged ? tracksBody?.weeklytrackchart?.track : tracksBody?.toptracks?.track) ?? []) as any[]) {
      addSong(String(t?.name ?? ""), String(t?.artist?.name ?? t?.artist?.["#text"] ?? ""), parseInt(t?.playcount ?? "0", 10));
    }
    recent.forEach((t) => addSong(t.title, t.artist, 1));
    rawTracks = [...songMap.values()].sort((a, b) => b.plays - a.plays).slice(0, limit);
    const artistMap = new Map<string, { name: string; plays: number }>();
    const addArtist = (name: string, plays: number) => {
      if (!name) return;
      const k = name.toLowerCase(); const x = artistMap.get(k) ?? { name, plays: 0 };
      x.plays += plays; artistMap.set(k, x);
    };
    for (const a of ((ranged ? artistsBody?.weeklyartistchart?.artist : artistsBody?.topartists?.artist) ?? []) as any[]) {
      addArtist(String(a?.name ?? ""), parseInt(a?.playcount ?? "0", 10));
    }
    recent.forEach((t) => addArtist(t.artist, 1));
    rawArtists = [...artistMap.values()].sort((a, b) => b.plays - a.plays).slice(0, 50);
    }
    // Songs by several artists ("Sematary & Ghost Mountain") arrive as one
    // artist name. Each artist gets the plays on their own, unless the whole
    // name is an artist on the site, or none of the parts are (so names like
    // "Tyler, The Creator" stay whole).
    const SPLIT = /\s*(?:,|&|;|\/|\s[xX]\s|\sand\s|\swith\s|\bfeat\.?\s|\bft\.?\s)\s*/i;
    const partsOf = (n: string) => n.split(SPLIT).map((x) => x.trim()).filter(Boolean);
    const names = [...new Set(rawArtists.flatMap((a) => [a.name, ...partsOf(a.name)]))];
    const { data: nameHits, error: nErr } = await me.rpc("rpc_match_artists", { p_names: names });
    if (nErr) throw new Error(nErr.message);
    const onSite = new Set(names.filter((_, i) => ((nameHits ?? []) as any[])[i]?.artist_id).map((x) => x.toLowerCase()));
    const split = new Map<string, { name: string; plays: number }>();
    for (const a of rawArtists) {
      const parts = partsOf(a.name);
      const each = parts.length > 1 && !onSite.has(a.name.toLowerCase()) && parts.some((x) => onSite.has(x.toLowerCase())) ? parts : [a.name];
      for (const n of each) {
        const x = split.get(n.toLowerCase()) ?? { name: n, plays: 0 };
        x.plays += a.plays; split.set(n.toLowerCase(), x);
      }
    }
    rawArtists = [...split.values()].sort((a, b) => b.plays - a.plays).slice(0, 50);
    const { data: matched, error: mErr } = await me.rpc("rpc_match_my_songs", {
      p_items: rawTracks.map((t) => ({ artist: t.artist, title: t.title })), p_artist_id: null,
    });
    if (mErr) throw new Error(mErr.message);
    const { data: artistMatches, error: aErr } = await me.rpc("rpc_match_artists", { p_names: rawArtists.map((a) => a.name) });
    if (aErr) throw new Error(aErr.message);
    const m = (matched ?? []) as any[];
    // Songs by several artists ("Ghost Mountain, Sematary") come through as
    // one name: try each artist on its own for the ones that didn't match.
    const retry: { i: number; artist: string; title: string }[] = [];
    rawTracks.forEach((t, i) => {
      if (m[i]?.track_id) return;
      const parts = t.artist.split(/\s*(?:,|&|\bx\b|\bfeat\.?|\bft\.?)\s*/i).map((x) => x.trim()).filter(Boolean);
      if (parts.length > 1) parts.forEach((a) => retry.push({ i, artist: a, title: t.title.replace(/\s*[([](?:feat|ft|with)\.?[^)\]]*[)\]]/gi, "").trim() }));
    });
    if (retry.length) {
      const { data: again } = await me.rpc("rpc_match_my_songs", { p_items: retry.map((r) => ({ artist: r.artist, title: r.title })), p_artist_id: null });
      ((again ?? []) as any[]).forEach((x, k) => { const i = retry[k].i; if (x?.track_id && !m[i]?.track_id) m[i] = x; });
    }
    // Status, cover and whether it's on Spotify, for Your Year.
    const ids = [...new Set(m.map((x) => x?.track_id).filter(Boolean))] as string[];
    const info = new Map<string, any>();
    for (let k = 0; k < ids.length; k += 200) {
      const { data: rows } = await service.from("tracks").select("id, release_status, is_official, cover_url, spotify_url").in("id", ids.slice(k, k + 200));
      (rows ?? []).forEach((r: any) => info.set(r.id, r));
    }
    const am = (artistMatches ?? []) as any[];
    // Deep cut (Your Year): of your favourite artist's songs you played more
    // than once, the one fewest people listen to on Last.fm. One more call.
    let deep_cut: any = null;
    if (body?.deep_cut && rawArtists[0]) {
      const fav = rawArtists[0].name;
      const norm = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
      const mine = rawTracks.map((t, i) => ({ t, i }))
        .filter(({ t }) => t.plays >= 2 && t.artist.toLowerCase().split(/\s*,\s*|\s*&\s*/).includes(fav.toLowerCase()));
      if (mine.length >= 2) {
        try {
          const top = await lastfm({ method: "artist.gettoptracks", artist: fav, limit: "1000", autocorrect: "1" }, key);
          const listeners = new Map<string, number>();
          for (const x of (top?.toptracks?.track ?? []) as any[]) {
            const k = norm(String(x?.name ?? ""));
            if (k && !listeners.has(k)) listeners.set(k, parseInt(x?.listeners ?? "0", 10));
          }
          // Not in their top 1000 at all: rarer than any of those.
          const scored = mine.map(({ t, i }) => ({ t, i, n: listeners.get(norm(t.title)) ?? -1 }))
            .sort((a, b) => a.n - b.n || b.t.plays - a.t.plays);
          const pick = scored[0];
          if (pick) {
            const r = m[pick.i]?.track_id ? info.get(m[pick.i].track_id) : null;
            deep_cut = { ...pick.t, listeners: pick.n < 0 ? null : pick.n, track_id: m[pick.i]?.track_id ?? null,
              status: r ? (r.release_status ?? (r.is_official ? "released" : "unconfirmed")) : null, cover_url: r?.cover_url ?? null };
          }
        } catch { /* no deep cut this time */ }
      }
    }
    return json({
      deep_cut,
      ok: true, username, period, source: phone ? "phone" : "lastfm", total,
      tracks: rawTracks.map((t, i) => {
        const r = m[i]?.track_id ? info.get(m[i].track_id) : null;
        return { ...t, track_id: m[i]?.track_id ?? null, archive_title: m[i]?.title ?? null,
          artist_id: m[i]?.artist_id ?? null, owned: !!m[i]?.owned,
          status: r ? (r.release_status ?? (r.is_official ? "released" : "unconfirmed")) : null,
          cover_url: r?.cover_url ?? null, on_spotify: r ? !!r.spotify_url : null };
      }),
      artists: rawArtists.map((a, i) => ({ ...a, artist_id: am[i]?.artist_id ?? null, following: !!am[i]?.following })),
    });
  } catch (e: any) {
    return json({ error: String(e?.message ?? e) }, 502);
  }
});
