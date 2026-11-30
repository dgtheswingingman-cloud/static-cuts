// Supabase Edge Function: owner-notify
//
// Alarms and the Monday round-up for the site's owner (owner_alerts, see
// 20261130103000_owner_alerts.sql). Run every 10 minutes by NIX's scheduler
// (nix_tasks 'owner-notify', with x-cron-secret):
//   1. checks the site answers (static-cuts.com/api/version, twice) and raises
//      or clears the "site down" alarm,
//   2. runs sc_owner_alerts_scan() (failing jobs, NIX's PC offline, Monday
//      round-up),
//   3. sends anything unsent: a private message from the Static-Cuts Discord
//      bot to the owner's linked Discord (DISCORD_BOT_TOKEN), and an email
//      through Resend (RESEND_API_KEY; from ALERTS_FROM or
//      "Static-Cuts <alerts@static-cuts.com>") to the owner's account email.
// A channel that isn't set up yet is skipped; the message is kept and goes
// out once it is (for up to 3 days). Contact details are read server-side and
// never returned.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const BOT_TOKEN = Deno.env.get("DISCORD_BOT_TOKEN") ?? "";
const RESEND_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const FROM = Deno.env.get("ALERTS_FROM") ?? "Static-Cuts <alerts@static-cuts.com>";
const SITE = "https://static-cuts.com";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

type Alert = { id: number; kind: string; title: string; body: string | null; link: string | null; need_discord: boolean; need_email: boolean };

async function siteUp(): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(`${SITE}/api/version`, { signal: AbortSignal.timeout(15000), headers: { "User-Agent": "static-cuts-owner-notify" } });
      if (r.ok) return true;
    } catch { /* try again */ }
    await new Promise((r) => setTimeout(r, 20000));
  }
  return false;
}

function icon(kind: string) {
  return kind === "alarm" ? "🚨" : kind === "fixed" ? "✅" : "📬";
}

async function sendDiscord(userId: string, a: Alert): Promise<boolean> {
  if (!BOT_TOKEN || !userId) return false;
  const h = { Authorization: `Bot ${BOT_TOKEN}`, "Content-Type": "application/json" };
  const ch = await fetch("https://discord.com/api/v10/users/@me/channels", { method: "POST", headers: h, body: JSON.stringify({ recipient_id: userId }) });
  if (!ch.ok) return false;
  const { id } = await ch.json();
  const text = [`${icon(a.kind)} **${a.title}**`, a.body ?? "", a.link ?? ""].filter(Boolean).join("\n\n");
  const msg = await fetch(`https://discord.com/api/v10/channels/${id}/messages`, {
    method: "POST", headers: h, body: JSON.stringify({ content: text.slice(0, 1990), allowed_mentions: { parse: [] } }),
  });
  return msg.ok;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function sendEmail(to: string, a: Alert): Promise<boolean> {
  if (!RESEND_KEY || !to) return false;
  const paras = (a.body ?? "").split(/\n\n+/).map((p) => `<p style="margin:0 0 12px">${esc(p)}</p>`).join("");
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#111">
    <h2 style="font-size:18px;margin:0 0 12px">${icon(a.kind)} ${esc(a.title)}</h2>${paras}
    ${a.link ? `<p><a href="${esc(a.link)}">${esc(a.link)}</a></p>` : ""}
    <p style="color:#777;font-size:12px;margin-top:24px">Sent by Static-Cuts// to the site's owner.</p></div>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: FROM, to: [to],
      subject: `${a.kind === "weekly" ? "" : a.kind === "fixed" ? "Fixed: " : "Alarm: "}${a.title}`,
      text: [a.body ?? "", a.link ?? ""].filter(Boolean).join("\n\n") || a.title,
      html,
    }),
  });
  return r.ok;
}

Deno.serve(async (req) => {
  const given = req.headers.get("x-cron-secret");
  const { data: s } = await db.from("sc_private_settings").select("value").eq("key", "cron_secret").maybeSingle();
  if (!given || !s?.value || given !== s.value) return json({ error: "not authorized" }, 403);

  // 1. Is the site answering?
  const up = await siteUp();
  if (up) await db.rpc("sc_owner_alarm_clear", { p_key: "site-down", p_title: "The site is back up" });
  else await db.rpc("sc_owner_alarm", {
    p_key: "site-down", p_title: "The site isn't answering",
    p_body: "static-cuts.com didn't respond twice in a row. Check Vercel for a failed deployment or an outage.",
    p_link: "https://vercel.com/dg-1e46/static-cuts",
  });

  // 2. The other checks.
  const { data: scan, error: scanErr } = await db.rpc("sc_owner_alerts_scan");
  if (scanErr) return json({ error: scanErr.message }, 500);

  // 3. Send.
  const { data: pending } = await db.rpc("sc_owner_alerts_pending");
  const list = (pending ?? []) as Alert[];
  if (!list.length) return json({ ok: true, site_up: up, scan, sent: 0, idle: true });
  const { data: who } = await db.rpc("sc_owner_contact");
  const discordId = (who as any)?.discord_id ?? "";
  const email = (who as any)?.email ?? "";
  let sent = 0;
  // Nothing to send through yet: keep everything for when a channel is set up.
  if (!(BOT_TOKEN && discordId) && !(RESEND_KEY && email)) {
    return json({ ok: true, site_up: up, scan, waiting: list.length, sent: 0, channels: { discord: false, email: false } });
  }
  for (const a of list) {
    const d = a.need_discord ? await sendDiscord(discordId, a) : false;
    const e = a.need_email ? await sendEmail(email, a) : false;
    await db.rpc("sc_owner_alerts_mark", { p_id: a.id, p_discord: d, p_email: e });
    if (d || e) sent++;
  }
  return json({
    ok: true, site_up: up, scan, waiting: list.length, sent,
    channels: { discord: !!(BOT_TOKEN && discordId), email: !!(RESEND_KEY && email) },
  });
});
