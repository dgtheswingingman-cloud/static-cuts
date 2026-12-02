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
//              With a song (owner asked 2 Dec): a Reel instead, the pictures
//              as a still video (reel.ts) with a song lent by Instagram's
//              music library (see pickAudio). Falls back to pictures.
//   TikTok     not yet (posts stay private until TikTok reviews the app).
//
// Never prints or returns a key.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { decode, Image } from "https://deno.land/x/imagescript@1.3.0/mod.ts";
import { glitchVideo, REEL_H, REEL_W, stillVideo } from "./reel.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const SITE = "https://static-cuts.com";
const SLIDE_V = "10";
const SLIDES: Record<string, { ig: number; x: number }> = {
  song_of_day: { ig: 1, x: 1 }, on_this_day: { ig: 1, x: 1 }, album_of_week: { ig: 2, x: 1 }, monthly: { ig: 3, x: 1 }, help_wanted: { ig: 1, x: 1 },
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

async function slide(id: string, f: "ig" | "x" | "tt", n: number): Promise<Uint8Array> {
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

async function waitReady(id: string, token: string, tries = 20) {
  for (let i = 0; i < tries; i++) {
    const d = await ig(`/${id}`, token, { fields: "status_code" }, "GET");
    if (d?.status_code === "FINISHED") return;
    if (d?.status_code === "ERROR" || d?.status_code === "EXPIRED") throw new Error(`Instagram couldn't use the picture (${d.status_code})`);
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error("Instagram took too long to take the picture");
}

// ---- Music (owner asked 2 Dec) ----------------------------------------------
// Instagram's Audio API lends a song from its own licensed library to a Reel;
// the site never handles any audio itself. We ask for the post's own song
// first (exact artist and title only). If Instagram doesn't have it (leaks
// and snippets never are), a random one of that artist's songs Instagram
// does have, and the caption names it so nobody thinks it's the leak. No
// match at all: the normal picture post, silent. Needs a Facebook-login
// token ("EAA…"); with an Instagram-login token posts stay pictures.
type Audio = { id: string; title: string; artist: string; exact: boolean };
const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .replace(/\s*[\[(](feat|ft|with|prod|v\d|snippet|remix|og|demo)[^\])]*[\])]/gi, "").replace(/[^a-z0-9]+/g, " ").trim();
const sameArtist = (display: string, artist: string) => {
  const d = ` ${norm(display)} `, a = norm(artist);
  return !!a && (d.trim() === a || d.includes(` ${a} `));
};

let audioNote = ""; // last search problem, for audio_test
async function igAudio(token: string, userId: string, q: string): Promise<any[]> {
  const d = await ig("/ig_audio", token, { audio_type: "music", user_id: userId, search_query: q }, "GET")
    .catch((e) => { audioNote = String((e as Error)?.message ?? e).slice(0, 300); return null; });
  const list = Array.isArray(d?.audio) ? d.audio : Array.isArray(d?.data) ? d.data : [];
  if (d && !list.length) audioNote = `no results for "${q}": ${JSON.stringify(d).slice(0, 200)}`;
  else if (list.length) audioNote = `"${q}": ` + list.slice(0, 5).map((a: any) => `${a?.title} / ${a?.display_artist}`).join("; ");
  return list;
}

// The post's song(s) and artist, from what the post was made from.
async function postSongs(postId: string): Promise<{ artist: string; titles: string[] }> {
  const { data } = await db.from("social_posts").select("kind, ref").eq("id", postId).maybeSingle();
  const r = (data?.ref ?? {}) as any;
  const list: any[] = r.songs ?? r.leaked ?? (r.title && r.artist && data?.kind === "song_of_day" ? [r] : []);
  const artist = String(r.artist ?? list[0]?.artist ?? "");
  const titles = data?.kind === "album_of_week"
    ? (r.highlights ?? []).map((h: any) => String(h?.title ?? h ?? ""))
    : list.filter((s) => !s.artist || norm(s.artist) === norm(artist)).map((s) => String(s.title ?? ""));
  return { artist, titles: titles.filter(Boolean).slice(0, 4) };
}

async function pickAudio(token: string, userId: string, postId: string): Promise<Audio | null> {
  if (!isFbToken(token)) return null;
  const { artist, titles } = await postSongs(postId);
  if (!artist) return null;
  for (const t of titles) {
    const hit = (await igAudio(token, userId, `${artist} ${t}`))
      .find((a) => a?.audio_id && sameArtist(String(a.display_artist ?? ""), artist) && norm(String(a.title ?? "")) === norm(t));
    if (hit) return { id: String(hit.audio_id), title: String(hit.title), artist: String(hit.display_artist), exact: true };
  }
  const theirs = (await igAudio(token, userId, artist)).filter((a) => a?.audio_id && sameArtist(String(a.display_artist ?? ""), artist));
  if (!theirs.length) return null;
  const pick = theirs[Math.floor(Math.random() * Math.min(theirs.length, 10))]; // among their most popular
  return { id: String(pick.audio_id), title: String(pick.title), artist: String(pick.display_artist), exact: false };
}

// ---- Genre sounds (owner asked 2 Dec) --------------------------------------
// Instagram doesn't let apps use our artists' own songs, so the daily Reels
// get a stock track from Instagram's library that suits the song's genre.
// Picked by hand from what the library has (its own search is too loose:
// "rock" brings up Christmas songs), found again by exact title and artist.
const GENRE_SOUNDS: Record<string, [string, string][]> = {
  rap: [["No Limit", "Maxsickboy"], ["Memphis Tires (Instrumental)", "Company Money"], ["Big Leagues (Instrumental)", "Mike Floss"],
        ["Dark (Slowed)", "Tony Dark Eyes"], ["Climb", "Maxsickboy"], ["Legendary", "LAVLO"], ["In My Bag", "Mazbou Q"], ["Drift Skunk", "Company Money"]],
  rock: [["Never Surrender (Instrumental)", "Destroyer Creator"], ["Punk Power!", "TrackTribe"], ["Fuzzy Garage", "Ethan Schreiber"],
         ["Grunge Town", "Ecklectic Music"], ["Rock Out", "Ecklectic Music"], ["Metal To The Pedal", "Global Genius"], ["Kickstand", "Lance Taber"]],
  electronic: [["Masquerade", "Company Money"], ["Shizuka", "Adam Griffith, Austin Woodward"], ["Euphoria Rave (Instrumental)", "bbox"],
               ["Stillness", "Daria Novo"], ["Electronic", "erloom"]],
  rnb: [["Rings", "Otis McDonald"], ["Understory", "Ross Lara"], ["I Got You (Instrumental)", "Maile"], ["Candy", "Mike Floss"]],
};

function genreGroup(g: string): string {
  const x = g.toLowerCase();
  if (/hip.?hop|rap|trap|drill|grime/.test(x)) return "rap";
  if (/rock|metal|punk|grunge|hardcore/.test(x)) return "rock";
  if (/electronic|ambient|dance|house|techno|hyperpop|alternative/.test(x)) return "electronic";
  if (/r&b|rnb|soul|pop/.test(x)) return "rnb";
  return "rap";
}

// The post's song's genre, else the artist's most common one.
async function postGenre(postId: string): Promise<string> {
  const { data } = await db.from("social_posts").select("kind, ref").eq("id", postId).maybeSingle();
  const r = (data?.ref ?? {}) as any;
  const song = r.songs?.[0] ?? r.leaked?.[0] ?? r;
  if (song?.id) {
    const { data: t } = await db.from("tracks").select("genre, artist_id").eq("id", song.id).maybeSingle();
    if (t?.genre) return genreGroup(t.genre);
    const aid = t?.artist_id ?? song.artist_id ?? r.artist_id;
    if (aid) {
      const { data: g } = await db.from("tracks").select("genre").eq("artist_id", aid).not("genre", "is", null).limit(200);
      const count: Record<string, number> = {};
      for (const x of (g ?? []) as any[]) { const k = genreGroup(x.genre); count[k] = (count[k] ?? 0) + 1; }
      const best = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
      if (best) return best[0];
    }
  }
  return "rap";
}

async function genreAudio(token: string, userId: string, postId: string): Promise<Audio | null> {
  if (!isFbToken(token)) return null;
  const pool = [...(GENRE_SOUNDS[await postGenre(postId)] ?? GENRE_SOUNDS.rap)].sort(() => Math.random() - 0.5);
  for (const [title, artist] of pool.slice(0, 4)) {
    const hit = (await igAudio(token, userId, `${title} ${artist}`))
      .find((a) => a?.audio_id && norm(String(a.title ?? "")) === norm(title) && norm(String(a.display_artist ?? "")) === norm(artist));
    if (hit) return { id: String(hit.audio_id), title: String(hit.title), artist: String(hit.display_artist), exact: false };
  }
  return null;
}

// Full-screen 9:16 frame from the tall (TikTok) picture: fitted to the
// height, with a darkened, zoomed copy of itself filling the thin sides.
async function reelFrame(p: Due): Promise<Image> {
  const tall = await decode(await slide(p.id, "tt", 1)) as Image;
  const bg = tall.clone().resize(REEL_W, Image.RESIZE_AUTO);
  bg.crop(0, Math.max(0, Math.round((bg.height - REEL_H) / 2)), REEL_W, Math.min(REEL_H, bg.height));
  const px = bg.bitmap;
  for (let i = 0; i < px.length; i += 4) { px[i] = px[i] * 0.3; px[i + 1] = px[i + 1] * 0.3; px[i + 2] = px[i + 2] * 0.3; }
  const canvas = new Image(REEL_W, REEL_H).fill(Image.rgbaToColor(7, 7, 7, 255));
  canvas.composite(bg, 0, 0);
  const fg = tall.resize(Image.RESIZE_AUTO, REEL_H);
  canvas.composite(fg, Math.round((REEL_W - fg.width) / 2), 0);
  return canvas;
}

// The post's pictures, centred on the site's dark background, as a 9:16 video.
async function reelUrl(p: Due, n: number): Promise<string> {
  const frames: Uint8Array[] = [];
  if (ALWAYS_REEL.has(p.kind)) {
    const frame = await reelFrame(p);
    // The same full-screen frame is the Reel's cover.
    const { error: ce } = await db.storage.from("social").upload(`${p.post_date}-${p.kind}-${p.id.slice(0, 8)}-v${SLIDE_V}-reel.jpg`,
      await frame.encodeJPEG(88), { contentType: "image/jpeg", upsert: true });
    if (ce) throw new Error(`cover upload: ${ce.message}`);
    const video = glitchVideo(new Uint8Array(frame.bitmap.buffer), 15, 0, REEL_H);
    return await saveVideo(p, video);
  }
  for (let i = 1; i <= n; i++) {
    const pic = await decode(await slide(p.id, "ig", i)) as Image;
    const canvas = new Image(REEL_W, REEL_H).fill(Image.rgbaToColor(7, 7, 7, 255));
    canvas.composite(pic.resize(REEL_W, Image.RESIZE_AUTO), 0, Math.round((REEL_H - Math.round(pic.height * REEL_W / pic.width)) / 2));
    frames.push(new Uint8Array(canvas.bitmap.buffer));
  }
  // One picture: a little glitch movement over it. Several: shown in turn.
  const top = Math.round((REEL_H - 1350) / 2);
  const video = n === 1 ? glitchVideo(frames[0], 15, top, 1350) : stillVideo(frames, Math.max(5, Math.round(15 / n)));
  return await saveVideo(p, video);
}

async function saveVideo(p: Due, video: Uint8Array): Promise<string> {
  const path = `${p.post_date}-${p.kind}-${p.id.slice(0, 8)}-v${SLIDE_V}.mp4`;
  const { error } = await db.storage.from("social").upload(path, video, { contentType: "video/mp4", upsert: true });
  if (error) throw new Error(`video upload: ${error.message}`);
  return db.storage.from("social").getPublicUrl(path).data.publicUrl;
}

const soundLine = (a: Audio) => `🎵 ${a.exact ? "" : "Sound: "}${a.title} – ${a.artist}`;

async function reelContainer(p: Due, token: string, userId: string, a: Audio | null): Promise<string> {
  const n = SLIDES[p.kind]?.ig ?? 1;
  const video = await reelUrl(p, n);
  const cover = ALWAYS_REEL.has(p.kind)
    ? db.storage.from("social").getPublicUrl(`${p.post_date}-${p.kind}-${p.id.slice(0, 8)}-v${SLIDE_V}-reel.jpg`).data.publicUrl
    : await toJpegUrl(await slide(p.id, "ig", 1), `${p.post_date}-${p.kind}-${p.id.slice(0, 8)}-v${SLIDE_V}-1`);
  const tags = p.caption.lastIndexOf("\n\n#");
  const caption = !a ? p.caption
    : tags >= 0 ? `${p.caption.slice(0, tags)}\n\n${soundLine(a)}${p.caption.slice(tags)}` : `${p.caption}\n\n${soundLine(a)}`;
  const params: Record<string, string> = { media_type: "REELS", video_url: video, cover_url: cover, share_to_feed: "true", caption };
  if (a) params.audio_configuration = JSON.stringify({ audio_id: a.id, audio_volume: 100, video_volume: 0 });
  const id = (await ig(`/${userId}/media`, token, params)).id;
  await waitReady(id, token, 60);
  return id;
}

// Owner (2 Dec): the one-picture daily posts go out as full-screen Reels with
// the glitch movement and a genre sound (Reels can't get music added after
// posting). The others are Reels only when Instagram has a song for them.
const ALWAYS_REEL = new Set(["song_of_day", "on_this_day"]);

async function postInstagram(p: Due, token: string, userId: string): Promise<string> {
  // A Reel. If anything about the Reel fails, the picture post still goes out.
  let a = await pickAudio(token, userId, p.id).catch(() => null);
  if (!a && ALWAYS_REEL.has(p.kind)) a = await genreAudio(token, userId, p.id).catch(() => null);
  if (a || ALWAYS_REEL.has(p.kind)) {
    try {
      const creation = await reelContainer(p, token, userId, a);
      return String((await ig(`/${userId}/media_publish`, token, { creation_id: creation })).id ?? "");
    } catch (e) {
      console.log(`reel failed, posting pictures: ${String((e as Error)?.message ?? e).slice(0, 300)}`);
    }
  }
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
  const ask = await req.json().catch(() => ({})) as { post_now?: string; delete_media?: string; audio_test?: string; reel_test?: string };
  // { "audio_test": "<post id>" } which song a post would get; posts nothing.
  // { "reel_test": "<post id>" } also makes the Reel and has Instagram check
  // it, without publishing it (unpublished drafts expire after a day).
  if (ask.audio_test || ask.reel_test) {
    const token = await igToken();
    const uid = (await setting("ig_user_id")) ?? "";
    const pid = (ask.audio_test || ask.reel_test)!;
    try {
      const fb = isFbToken(token);
      const { data: k } = await db.from("social_posts").select("kind").eq("id", pid).maybeSingle();
      let a = await pickAudio(token, uid, pid);
      if (!a && ALWAYS_REEL.has(String(k?.kind))) a = await genreAudio(token, uid, pid);
      const songs = { ...(await postSongs(pid)), genre: await postGenre(pid) };
      if (!ask.reel_test) return json({ ok: true, facebook_token: fb, songs, audio: a, search: audioNote });
      const { data: row } = await db.from("social_posts").select("id,kind,post_date,captions").eq("id", pid).maybeSingle();
      const p: Due = { id: row!.id, kind: row!.kind, post_date: row!.post_date, caption: (row!.captions as Record<string, string>)?.instagram ?? "" };
      const started = Date.now();
      const id = await reelContainer(p, token, uid, a);
      const preview = db.storage.from("social").getPublicUrl(`${p.post_date}-${p.kind}-${p.id.slice(0, 8)}-v${SLIDE_V}-reel.jpg`).data.publicUrl;
      return json({ ok: true, facebook_token: fb, audio: a, draft_ready: !!id, seconds: Math.round((Date.now() - started) / 1000), preview });
    } catch (e) {
      return json({ ok: false, error: String((e as Error)?.message ?? e).slice(0, 500) }, 500);
    }
  }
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
