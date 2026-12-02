// Supabase Edge Function: scrobble
//
// Where the Static-Cuts Android app sends the plays it noticed on the phone
// (see android/ and 20261202190000_phone_scrobbling.sql). No login: the
// phone's own key (made in Settings inside the app) says whose plays they are.
//
// POST {key: "scp_...", plays: [{played_at, artist, title, album?,
//       duration_ms?, listened_ms?, app?}, ...]}  ->  {saved: n}
//
// The app's other requests, with the same key:
//   {key, action: "lookup", artist, title}  ->  the song in the archive
//      (status, year, other versions), for the "now playing" notification
//   {key, action: "feed", since}  ->  new notifications since then, and this
//      week's top songs (for phone notifications and the home screen widget)
//   {key, action: "push_token", token, on}  ->  this phone's Firebase push
//      token, for instant notifications (on: false removes it)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Bad request." }, 400); }
  const key = String(body?.key ?? "");
  if (!key.startsWith("scp_")) return json({ error: "No phone key." }, 401);
  const unlinked = (m: string) => /unknown or unlinked/i.test(m);
  const fail = (m: string) => json({ error: unlinked(m) ? "This phone isn't linked any more. Turn it on again in Settings." : m }, unlinked(m) ? 401 : 400);
  if (body?.action === "lookup") {
    const { data, error } = await db.rpc("rpc_phone_lookup", { p_key: key, p_artist: String(body?.artist ?? ""), p_title: String(body?.title ?? "") });
    return error ? fail(error.message) : json(data);
  }
  if (body?.action === "feed") {
    const since = typeof body?.since === "string" && !isNaN(Date.parse(body.since)) ? body.since : null;
    const { data, error } = await db.rpc("rpc_phone_feed", { p_key: key, p_since: since });
    return error ? fail(error.message) : json(data);
  }
  if (body?.action === "push_token") {
    const { data, error } = await db.rpc("rpc_phone_push_token", { p_key: key, p_token: String(body?.token ?? ""), p_on: body?.on !== false });
    return error ? fail(error.message) : json(data);
  }
  const plays = Array.isArray(body?.plays) ? body.plays.slice(0, 500) : [];
  if (!plays.length) return json({ saved: 0 });
  const { data, error } = await db.rpc("rpc_scrobble", { p_key: key, p_plays: plays });
  if (error) {
    const unknown = /unknown or unlinked/i.test(error.message);
    return json({ error: unknown ? "This phone isn't linked any more. Turn scrobbling on again in Settings." : error.message }, unknown ? 401 : 400);
  }
  return json(data ?? { saved: 0 });
});
