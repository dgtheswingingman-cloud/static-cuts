// Supabase Edge Function: send-push
//
// Phone alerts. Called by a database timer every 2 minutes (see
// 20261021010000_community_pack.sql): sends new personal notifications
// (release day, followed artists, replies...) to every device where the
// person turned phone alerts on. Admin alerts stay on the site. A device
// that's gone (the browser says 404/410) is switched off.
//
// The signing keys live in sc_private_settings (vapid_public/vapid_private).
//
// Also the Static-Cuts Android app (owner, 2 Dec): its push tokens
// (phone_push_tokens) get the same notifications through Firebase Cloud
// Messaging, using the Firebase service account in the FCM_SERVICE_ACCOUNT
// secret. A token Firebase says is gone is switched off.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

// Supabase's own servers occasionally disagree about the time for a moment
// ("JWT issued at future"). Wait a moment and try again rather than failing.
async function steadyFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  for (let i = 0; ; i++) {
    const res = await fetch(input, init);
    if (i >= 2 || (res.status !== 401 && res.status !== 403)) return res;
    const text = await res.clone().text();
    if (!text.includes("issued at future")) return res;
    await new Promise((r) => setTimeout(r, 1500));
  }
}

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { global: { fetch: steadyFetch } });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

type Sub = { endpoint: string; p256dh: string; auth: string };
type Item = { id: string; title: string; body: string | null; link: string | null; subs: Sub[] | null; tokens: string[] | null };

// ---- Firebase Cloud Messaging (the Android app)
type ServiceAccount = { client_email: string; private_key: string; project_id: string };
const b64url = (b: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b as ArrayBuffer);
  let s = ""; bytes.forEach((x) => s += String.fromCharCode(x));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
async function fcmAccess(sa: ServiceAccount): Promise<string> {
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({
    iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
  }))}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(sig)}` }),
  });
  const body = await res.json();
  if (!res.ok || !body.access_token) throw new Error(`Firebase sign-in: ${body.error_description ?? body.error ?? res.status}`);
  return body.access_token;
}
function serviceAccount(): ServiceAccount | null {
  try {
    const sa = JSON.parse(Deno.env.get("FCM_SERVICE_ACCOUNT") ?? "");
    return sa?.client_email && sa?.private_key && sa?.project_id ? sa : null;
  } catch { return null; }
}

Deno.serve(async (req) => {
  const secret = req.headers.get("x-cron-secret");
  if (!secret) return json({ error: "not authorized" }, 403);

  const { data: keys } = await db.from("sc_private_settings").select("key, value").in("key", ["vapid_public", "vapid_private"]);
  const pub = keys?.find((k) => k.key === "vapid_public")?.value;
  const priv = keys?.find((k) => k.key === "vapid_private")?.value;
  const web = !!(pub && priv);
  if (web) webpush.setVapidDetails("mailto:hello@static-cuts.com", pub!, priv!);
  const sa = serviceAccount();
  // Neither set up yet: nothing to do (not a failure).
  if (!web && !sa) return json({ ok: true, skipped: "push keys aren't set up" });
  let access: string | null = null;
  let fcmError: string | null = null;
  if (sa) { try { access = await fcmAccess(sa); } catch (e: any) { fcmError = String(e?.message ?? e); } }

  const { data: items, error } = await db.rpc("sc_push_next", { p_secret: secret, p_limit: 50 });
  if (error) return json({ error: error.message }, 403);

  let sent = 0, phoneSent = 0;
  const gone: string[] = [], phoneGone: string[] = [];
  for (const it of (items ?? []) as Item[]) {
    const payload = JSON.stringify({
      title: it.title,
      body: it.body ?? "",
      url: it.link ? new URL(it.link, "https://static-cuts.com").toString() : "https://static-cuts.com/notifications",
    });
    for (const s of web ? it.subs ?? [] : []) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 60 * 60 * 24 });
        sent++;
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) gone.push(s.endpoint);
      }
    }
    // The Android app: a data message, shown by the app itself.
    for (const token of access && sa ? it.tokens ?? [] : []) {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa!.project_id}/messages:send`, {
        method: "POST",
        headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
        body: JSON.stringify({ message: { token, android: { priority: "HIGH", ttl: "86400s" },
          data: { id: String(it.id ?? ""), title: it.title, body: it.body ?? "", url: it.link ?? "/notifications" } } }),
      });
      if (res.ok) { phoneSent++; await res.body?.cancel(); continue; }
      const err = await res.json().catch(() => null);
      const code = JSON.stringify(err?.error?.details ?? "");
      if (res.status === 404 || /UNREGISTERED|INVALID_ARGUMENT/.test(code)) phoneGone.push(token);
      else fcmError = `Firebase: ${err?.error?.message ?? res.status}`;
    }
  }
  if (phoneGone.length) await db.rpc("sc_phone_push_failed", { p_secret: secret, p_tokens: phoneGone });
  if (gone.length) await db.rpc("sc_push_failed", { p_secret: secret, p_endpoints: gone });
  return json({ ok: true, notifications: (items ?? []).length, sent, phone_sent: phoneSent, phones_off: phoneGone.length,
    fcm: sa ? (fcmError ?? "ready") : "not set up" });
});
