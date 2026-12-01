// Supabase Edge Function: social-post
//
// Posts the site's daily social posts by itself (see
// 20261130130000_social_autopost.sql). Every 5 minutes (nix_tasks
// 'social-post', x-cron-secret) it asks sc_social_due() for today's posts
// whose time has come on each switched-on platform, posts them, and ticks
// them off (sc_social_done), the same tick as Posts & picks.
//
// Pictures come from the site (/api/social-slide, the same pictures as
// /social/slide). Nothing new is designed here.
//
//   X          one picture + the X caption. Secrets: X_API_KEY, X_API_SECRET,
//              X_ACCESS_TOKEN, X_ACCESS_SECRET (the account's own keys from
//              developer.x.com, OAuth 1.0a, read and write).
//   Instagram  the Instagram pictures (a carousel when there are several),
//              turned into JPEGs (Instagram only takes JPEG) and put in the
//              public 'social' bucket for Instagram to fetch. Secret:
//              IG_ACCESS_TOKEN (Instagram Login, long-lived). The token is
//              refreshed every week and the new one kept in sc_private_settings.
//   TikTok     not yet (posts stay private until TikTok reviews the app).
//
// Never prints or returns a key.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { decode, Image } from "https://deno.land/x/imagescript@1.3.0/mod.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const SITE = "https://static-cuts.com";
const SLIDE_V = "10";
const SLIDES: Record<string, { ig: number; x: number }> = {
  song_of_day: { ig: 1, x: 1 }, on_this_day: { ig: 1, x: 1 }, album_of_week: { ig: 2, x: 1 }, monthly: { ig: 3, x: 1 },
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

type Due = { id: string; kind: string; post_date: string; caption: string };
type Status = { ready: boolean; error?: string | null; last_post_at?: string | null; account?: string | null };

async function setting(key: string): Promise<string | null> {
  const { data } = await db.from("sc_private_settings").select("value").eq("key", key).maybeSingle();
  return (data?.value as string | undefined) ?? null;
}
async function save(key: string, value: string) {
  await db.from("sc_private_settings").upsert({ key, value }, { onConflict: "key" });
}

async function slide(id: string, f: "ig" | "x", n: number): Promise<Uint8Array> {
  const r = await fetch(`${SITE}/api/social-slide?id=${id}&f=${f}&n=${n}&v=${SLIDE_V}`, {
    headers: { "User-Agent": "static-cuts-social-post" }, signal: AbortSignal.timeout(45000),
  });
  if (!r.ok || !(r.headers.get("content-type") ?? "").startsWith("image/")) throw new Error(`picture ${f} ${n}: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

// ---- X (OAuth 1.0a user context) ------------------------------------------
const X = {
  key: Deno.env.get("X_API_KEY") ?? "", secret: Deno.env.get("X_API_SECRET") ?? "",
  token: Deno.env.get("X_ACCESS_TOKEN") ?? "", tokenSecret: Deno.env.get("X_ACCESS_SECRET") ?? "",
};
const xReady = () => !!(X.key && X.secret && X.token && X.tokenSecret);
const pct = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

async function oauthHeader(method: string, url: string): Promise<string> {
  const o: Record<string, string> = {
    oauth_consumer_key: X.key, oauth_nonce: crypto.randomUUID().replace(/-/g, ""), oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: String(Math.floor(Date.now() / 1000)), oauth_token: X.token, oauth_version: "1.0",
  };
  const u = new URL(url);
  const params: [string, string][] = [...Object.entries(o), ...[...u.searchParams.entries()]];
  const norm = params.map(([k, v]) => [pct(k), pct(v)]).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`).join("&");
  const base = `${method.toUpperCase()}&${pct(u.origin + u.pathname)}&${pct(norm)}`;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`${pct(X.secret)}&${pct(X.tokenSecret)}`), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const sig = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(base)))));
  o.oauth_signature = sig;
  return "OAuth " + Object.entries(o).map(([k, v]) => `${pct(k)}="${pct(v)}"`).join(", ");
}

async function xUpload(png: Uint8Array): Promise<string> {
  const url = "https://api.x.com/2/media/upload";
  const form = new FormData();
  form.append("media", new Blob([png], { type: "image/png" }), "post.png");
  form.append("media_category", "tweet_image");
  const r = await fetch(url, { method: "POST", headers: { Authorization: await oauthHeader("POST", url) }, body: form });
  const t = await r.text();
  if (!r.ok) throw new Error(`X picture upload ${r.status}: ${t.slice(0, 300)}`);
  const d = JSON.parse(t);
  const id = d?.data?.id ?? d?.media_id_string;
  if (!id) throw new Error(`X picture upload: no id (${t.slice(0, 200)})`);
  return String(id);
}

function fitX(text: string): string {
  // 280 characters; links count as 23. Keep whole lines while they fit.
  const len = (s: string) => s.replace(/(https?:\/\/)?static-cuts\.com\S*/g, "x".repeat(23)).length;
  if (len(text) <= 280) return text;
  const lines = text.split("\n");
  const link = lines.find((l) => /static-cuts\.com/.test(l)) ?? "";
  const out: string[] = [];
  for (const l of lines) {
    if (l === link) continue;
    if (len([...out, l, link].join("\n")) > 280) break;
    out.push(l);
  }
  return [...out, link].filter(Boolean).join("\n");
}

async function postX(p: Due): Promise<string> {
  const media = await xUpload(await slide(p.id, "x", 1));
  const url = "https://api.x.com/2/tweets";
  const r = await fetch(url, {
    method: "POST",
    headers: { Authorization: await oauthHeader("POST", url), "Content-Type": "application/json" },
    body: JSON.stringify({ text: fitX(p.caption), media: { media_ids: [media] } }),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`X post ${r.status}: ${t.slice(0, 300)}`);
  return String(JSON.parse(t)?.data?.id ?? "");
}

// ---- Instagram ----------------------------------------------------------------
// Two kinds of token work: an Instagram Login token ("IG…", graph.instagram.com,
// refreshed weekly) or a Facebook/business token ("EAA…", graph.facebook.com,
// the newer "unified login" apps; these never expire). The Instagram account
// id for the second kind is in sc_private_settings 'ig_user_id'.
let IG = "https://graph.instagram.com";
const isFbToken = (t: string) => t.startsWith("EAA");

async function igToken(): Promise<string> {
  const kept = await setting("ig_access_token");
  const token = kept || Deno.env.get("IG_ACCESS_TOKEN") || "";
  if (!token) return "";
  if (isFbToken(token)) { IG = "https://graph.facebook.com/v23.0"; return token; }
  // Long-lived tokens last 60 days; refresh weekly so it never runs out.
  const at = await setting("ig_token_refreshed_at");
  if (!at || Date.now() - Date.parse(at) > 7 * 86400_000) {
    const r = await fetch(`${IG}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`);
    if (r.ok) {
      const d = await r.json();
      if (d?.access_token) {
        await save("ig_access_token", d.access_token);
        await save("ig_token_refreshed_at", new Date().toISOString());
        return d.access_token;
      }
    }
  }
  return token;
}

async function ig(path: string, token: string, params: Record<string, string> = {}, method = "POST") {
  const body = new URLSearchParams({ ...params, access_token: token });
  const r = method === "GET" || method === "DELETE"
    ? await fetch(`${IG}${path}?${body}`, { method })
    : await fetch(`${IG}${path}`, { method, body });
  const t = await r.text();
  if (!r.ok) throw new Error(`Instagram ${path.replace(/\d{6,}/g, "…")} ${r.status}: ${t.slice(0, 300)}`);
  return JSON.parse(t);
}

async function toJpegUrl(png: Uint8Array, name: string): Promise<string> {
  const img = await decode(png) as Image;
  const jpg = await img.encodeJPEG(90);
  const path = `${name}.jpg`;
  const { error } = await db.storage.from("social").upload(path, jpg, { contentType: "image/jpeg", upsert: true });
  if (error) throw new Error(`picture upload: ${error.message}`);
  return db.storage.from("social").getPublicUrl(path).data.publicUrl;
}

async function waitReady(id: string, token: string) {
  for (let i = 0; i < 20; i++) {
    const d = await ig(`/${id}`, token, { fields: "status_code" }, "GET");
    if (d?.status_code === "FINISHED") return;
    if (d?.status_code === "ERROR" || d?.status_code === "EXPIRED") throw new Error(`Instagram couldn't use the picture (${d.status_code})`);
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error("Instagram took too long to take the picture");
}

async function postInstagram(p: Due, token: string, userId: string): Promise<string> {
  const n = SLIDES[p.kind]?.ig ?? 1;
  const urls: string[] = [];
  for (let i = 1; i <= n; i++) urls.push(await toJpegUrl(await slide(p.id, "ig", i), `${p.post_date}-${p.kind}-${p.id.slice(0, 8)}-v${SLIDE_V}-${i}`));
  let creation: string;
  if (urls.length === 1) {
    creation = (await ig(`/${userId}/media`, token, { image_url: urls[0], caption: p.caption })).id;
  } else {
    const kids: string[] = [];
    for (const u of urls) kids.push((await ig(`/${userId}/media`, token, { image_url: u, is_carousel_item: "true" })).id);
    for (const k of kids) await waitReady(k, token);
    creation = (await ig(`/${userId}/media`, token, { media_type: "CAROUSEL", children: kids.join(","), caption: p.caption })).id;
  }
  await waitReady(creation, token);
  return String((await ig(`/${userId}/media_publish`, token, { creation_id: creation })).id ?? "");
}

// ---- the run --------------------------------------------------------------
Deno.serve(async (req) => {
  const given = req.headers.get("x-cron-secret");
  if (!given || given !== (await setting("cron_secret"))) return json({ error: "not authorized" }, 403);

  // { "post_now": "<social_posts id>" } posts that one to Instagram straight
  // away (owner asked for an early post), whatever the time.
  const ask = await req.json().catch(() => ({})) as { post_now?: string; delete_media?: string };
  // { "delete_media": "<instagram media id>" } takes a post down (owner asked).
  if (ask.delete_media) {
    const token = await igToken();
    try {
      const d = await ig(`/${ask.delete_media}`, token, {}, "DELETE");
      return json({ ok: true, deleted: d });
    } catch (e) {
      return json({ ok: false, error: String((e as Error)?.message ?? e).slice(0, 400) }, 500);
    }
  }
  if (ask.post_now) {
    const token = await igToken();
    const id = (await setting("ig_user_id")) ?? "";
    const { data: row } = await db.from("social_posts").select("id,kind,post_date,captions").eq("id", ask.post_now).maybeSingle();
    if (!token || !id || !row) return json({ ok: false, error: "not ready or no such post" }, 400);
    const p: Due = { id: row.id, kind: row.kind, post_date: row.post_date, caption: (row.captions as Record<string, string>)?.instagram ?? "" };
    try {
      const ext = await postInstagram(p, token, id);
      await db.rpc("sc_social_done", { p_id: p.id, p_platform: "instagram", p_ok: true, p_external: ext, p_error: null });
      return json({ ok: true, posted: ext });
    } catch (e) {
      return json({ ok: false, error: String((e as Error)?.message ?? e).slice(0, 400) }, 500);
    }
  }

  const status: Record<string, Status> = JSON.parse((await setting("social_auto_status")) || "{}");
  const done: Record<string, number> = {};
  const failed: string[] = [];

  // X
  status.x = { ...(status.x ?? {}), ready: xReady() };
  if ((await setting("social_auto_x")) === "on" && xReady()) {
    const { data } = await db.rpc("sc_social_due", { p_platform: "x" });
    for (const p of (data ?? []) as Due[]) {
      try {
        const id = await postX(p);
        await db.rpc("sc_social_done", { p_id: p.id, p_platform: "x", p_ok: true, p_external: id, p_error: null });
        done.x = (done.x ?? 0) + 1;
        status.x = { ...status.x, error: null, last_post_at: new Date().toISOString() };
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        await db.rpc("sc_social_done", { p_id: p.id, p_platform: "x", p_ok: false, p_external: null, p_error: msg });
        status.x = { ...status.x, error: msg };
        failed.push(`X: ${msg}`);
        break;
      }
    }
  }

  // Instagram
  const token = await igToken().catch(() => "");
  let userId = "";
  if (token) {
    try {
      let me;
      if (isFbToken(token)) {
        const id = (await setting("ig_user_id")) ?? "";
        me = await ig(`/${id}`, token, { fields: "id,username" }, "GET");
        userId = String(me?.id ?? "");
      } else {
        me = await ig("/me", token, { fields: "user_id,username" }, "GET");
        userId = String(me?.user_id ?? me?.id ?? "");
      }
      status.instagram = { ...(status.instagram ?? {}), ready: !!userId, account: me?.username ?? null, error: null };
    } catch (e) {
      status.instagram = { ...(status.instagram ?? {}), ready: false, error: String((e as Error)?.message ?? e) };
    }
  } else {
    status.instagram = { ...(status.instagram ?? {}), ready: false };
  }
  if ((await setting("social_auto_instagram")) === "on" && userId) {
    const { data } = await db.rpc("sc_social_due", { p_platform: "instagram" });
    for (const p of (data ?? []) as Due[]) {
      try {
        const id = await postInstagram(p, token, userId);
        await db.rpc("sc_social_done", { p_id: p.id, p_platform: "instagram", p_ok: true, p_external: id, p_error: null });
        done.instagram = (done.instagram ?? 0) + 1;
        status.instagram = { ...status.instagram, error: null, last_post_at: new Date().toISOString() };
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        await db.rpc("sc_social_done", { p_id: p.id, p_platform: "instagram", p_ok: false, p_external: null, p_error: msg });
        status.instagram = { ...status.instagram, error: msg };
        failed.push(`Instagram: ${msg}`);
        break;
      }
    }
  }

  status.tiktok = { ready: false };
  await save("social_auto_status", JSON.stringify(status));
  if (failed.length) {
    await db.rpc("sc_owner_alarm", {
      p_key: "social-post", p_title: "A social post failed",
      p_body: failed.join("\n\n").slice(0, 900) + "\n\nIt will try again (up to 3 times per post). Posts & picks shows what went out.",
      p_link: `${SITE}/review/social`,
    });
  }
  const posted = Object.values(done).reduce((a, b) => a + b, 0);
  if (posted > 0 && !failed.length) await db.rpc("sc_owner_alarm_clear", { p_key: "social-post", p_title: "Social posting is working again" });
  return json({ ok: failed.length === 0, posted: done, failed: failed.length, idle: posted === 0 && failed.length === 0 });
});
