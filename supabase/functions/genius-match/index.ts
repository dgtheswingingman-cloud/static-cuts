// Supabase Edge Function: genius-match
//
// NIX finds songs on Genius that the exact-title check (genius-credits)
// missed, so their empty credits can be filled from a real source (see
// 20261201080000_nix_genius_match.sql). Every 3 minutes while NIX is online:
//
//   1. Save what NIX finished (sc_nix_ai_collect 'genius-match').
//   2. Take the next songs (sc_genius_match_next), search Genius, keep only
//      results by the song's own artist (Genius artist id or exact name,
//      main or featured).
//   3. No results by the artist: noted as none. One result whose title is
//      the same once tags are removed: matched straight away. Otherwise the
//      song and its few results go to NIX, which picks one or says none.
//   4. NIX's pick must be one it was offered and share most of the title's
//      words; anything else is thrown out.
//
// A match sets the song's Genius id; genius-credits then fills only the empty
// fields from that page. NIX offline: nothing is searched (Genius calls are
// only spent when NIX can answer).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const KIND = "genius-match";
const PER_RUN = 10;      // songs searched per run
const PER_JOB = 6;       // songs per NIX prompt
const GAP = 1500;        // ms between Genius calls
const pause = (ms = GAP) => new Promise((r) => setTimeout(r, ms));

type Song = { track_id: string; title: string; artist_id: string; artist: string; genius_artist_id: string | null; status: string | null; notes: string };
type Hit = { id: number; title: string; artist: string; featured: string[]; date: string | null; url: string };
type Out = { track_id: string; outcome: string; genius_song_id?: number | null; url?: string | null; note?: string | null };

// Lower-case letters and digits only.
const flat = (s: string) => (s || "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "");
// Title without the usual tags: anything in brackets, "feat. …", "prod. …",
// "V2", "snippet", "OG", "CDQ", "unreleased".
function base(s: string) {
  return flat((s || "")
    .replace(/[([{][^)\]}]*[)\]}]/g, " ")
    .replace(/\s+(feat|ft|prod)\.?\s.*$/i, " ")
    .replace(/\b(v\d+|snippet|og|cdq|hq|lq|unreleased|leak(ed)?)\b/gi, " "));
}
const TAG = /^\s*(feat|ft|prod|with|v\d+|snippet|og|cdq|hq|lq|unreleased|leak(ed)?|demo|clean|explicit)\b/i;
function tagless(s: string) {
  return base((s || "").replace(/[([{]([^)\]}]*)[)\]}]/g, (m, inner) => (TAG.test(inner) ? " " : ` ${inner} `)));
}
const words = (s: string) => new Set((s || "").toLowerCase().replace(/[([{][^)\]}]*[)\]}]/g, " ").split(/[^\p{L}\p{N}']+/u).filter((w) => w.length > 1));
function overlap(a: string, b: string) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}
// Words that make a different recording, not the same song.
const DIFFERENT = /\b(remix|rmx|live|acoustic|instrumental|a ?cappella|sped ?up|slowed|reverb|cover|translation|traducci|übersetzung|tradu)/i;

// "Song" by Main feat. A, B: the checker needs the featured artists too (3 Dec:
// Claude saw only the page address, which names the main artist, and marked
// right matches wrong when our artist was the featured one).
const who = (h: Hit) => `${h.artist}${h.featured.length ? ` feat. ${h.featured.join(", ")}` : ""}`;

class Stop extends Error {}
let seenRaw = 0, seenByArtist = 0; // Genius results seen for the current song (for the note)

async function ticket() {
  const { data: p } = await db.from("sc_private_settings").select("value").eq("key", "genius_pause_until").maybeSingle();
  if (p?.value && Date.parse(p.value) > Date.now()) throw new Stop("Genius has asked us to pause");
  const { data, error } = await db.rpc("sc_api_allow", { p_service: "genius", p_want: 1 });
  if (!error && data !== 1) throw new Stop("Genius allowance used up for now");
}

async function search(q: string, token: string): Promise<any[]> {
  await ticket();
  const res = await fetch(`https://api.genius.com/search?per_page=10&q=${encodeURIComponent(q)}`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 429) {
    const wait = parseInt(res.headers.get("Retry-After") || "600", 10);
    await db.from("sc_private_settings").upsert({ key: "genius_pause_until", value: new Date(Date.now() + Math.max(wait, 600) * 1000).toISOString() }, { onConflict: "key" });
    throw new Stop("Genius asked to slow down");
  }
  if (!res.ok) throw new Stop(`Genius search failed (${res.status})`);
  const hits = ((await res.json())?.response?.hits ?? []).map((h: any) => h.result).filter(Boolean);
  seenRaw += hits.length;
  return hits;
}

// Genius results by this artist (main or featured), best first.
async function candidates(s: Song, token: string): Promise<Hit[]> {
  const artistId = s.genius_artist_id && /^\d+$/.test(s.genius_artist_id) ? Number(s.genius_artist_id) : null;
  // Also Genius's joint artists ("Bladee & Ecco2K", "Bladee, Thaiboy Digital").
  const named = (name: string) => flat(name) === flat(s.artist) ||
    (name || "").split(/\s*(?:&|,|\+|\s+x\s+|\s+and\s+)\s*/i).some((part) => flat(part) === flat(s.artist));
  const byArtist = (r: any) =>
    (artistId && (r.primary_artist?.id === artistId || (r.featured_artists ?? []).some((a: any) => a.id === artistId))) ||
    named(r.primary_artist?.name) || (r.featured_artists ?? []).some((a: any) => named(a.name));
  const seen = new Map<number, any>();
  seenRaw = 0;
  const clean = s.title.replace(/[([{][^)\]}]*[)\]}]/g, " ").replace(/\s+(feat|ft|prod)\.?\s.*$/i, " ").replace(/\s+/g, " ").trim();
  for (const q of [`${clean} ${s.artist}`, clean]) {
    for (const r of await search(q, token)) if (byArtist(r) && !seen.has(r.id)) seen.set(r.id, r);
    await pause();
    if (seen.size >= 3) break;
  }
  seenByArtist = seen.size;
  const c = [...seen.values()].map((r) => {
    const d = r.release_date_components;
    return {
      id: r.id, title: String(r.title ?? ""), artist: String(r.primary_artist?.name ?? ""),
      featured: (r.featured_artists ?? []).map((a: any) => String(a.name)),
      date: d?.year ? [d.year, d.month, d.day].filter(Boolean).map((x: number) => String(x).padStart(2, "0")).join("-") : null,
      url: String(r.url ?? ""),
    } as Hit;
  });
  // Results that are clearly a different recording (remix, live…) when our
  // title isn't, or that share no words with our title, aren't offered.
  return c.filter((h) => (DIFFERENT.test(h.title) === DIFFERENT.test(s.title)) && overlap(s.title, h.title) >= 0.5)
    .sort((a, b) => overlap(s.title, b.title) - overlap(s.title, a.title)).slice(0, 5);
}

function prompt(items: { s: Song; c: Hit[] }[]) {
  const L = "abcde";
  const blocks = items.map(({ s, c }, i) => [
    `${i + 1}. OUR SONG: "${s.title}" by ${s.artist}${s.status ? ` (${s.status})` : ""}${s.notes ? `\n   Notes: ${s.notes.replace(/\s+/g, " ").slice(0, 200)}` : ""}`,
    ...c.map((h, j) => `   ${L[j]}) "${h.title}" by ${h.artist}${h.featured.length ? ` feat. ${h.featured.join(", ")}` : ""}${h.date ? ` (${h.date})` : ""}`),
  ].join("\n"));
  return [
    "You match songs from a music archive to their Genius pages.",
    "For each numbered song, pick the Genius result that is THE SAME SONG, or none.",
    "Same song: the same track even if our title has tags like [V2], (prod. X), snippet, OG, CDQ, feat. X, or small spelling differences.",
    "NOT the same song: a remix, live version, cover, a different song that shares words, or a different song by the same artist.",
    "If you are not sure, answer none. A wrong match is much worse than none.",
    "",
    blocks.join("\n\n"),
    "",
    'Reply with JSON only, one answer per numbered song: {"answers":[{"n":<song number>,"pick":"<letter, or none>"}]}',
  ].join("\n");
}

function readAnswers(output: string, payload: { items: { track_id: string; title: string; c: Hit[] }[] }): Out[] {
  let parsed: any = null;
  try { parsed = JSON.parse(output); } catch {
    const m = output.match(/\{[\s\S]*\}/);
    if (m) try { parsed = JSON.parse(m[0]); } catch { /* unreadable */ }
  }
  const answers: any[] = Array.isArray(parsed?.answers) ? parsed.answers : Array.isArray(parsed) ? parsed : [];
  const out: Out[] = [];
  payload.items.forEach((it, i) => {
    const a = answers.find((x) => Number(x?.n) === i + 1);
    if (!a) return; // unanswered: tried again later
    const pick = String(a.pick ?? "").trim().toLowerCase();
    const j = "abcde".indexOf(pick);
    const h = j >= 0 ? it.c[j] : undefined;
    if (!h) { out.push({ track_id: it.track_id, outcome: "nix-none", note: "NIX: none of the results" }); return; }
    // Safety: still by the artist (it was offered) and shares most words.
    if (overlap(it.title, h.title) < 0.5) { out.push({ track_id: it.track_id, outcome: "nix-none", note: `NIX picked "${h.title}" but the titles don't match` }); return; }
    out.push({ track_id: it.track_id, outcome: "nix", genius_song_id: h.id, url: h.url, note: `NIX: "${h.title}" by ${who(h)}` });
  });
  return out;
}

Deno.serve(async (req) => {
  const secret = req.headers.get("x-cron-secret");
  if (!secret) return json({ error: "not authorized" }, 403);
  const token = Deno.env.get("GENIUS_ACCESS_TOKEN");
  if (!token) return json({ error: "GENIUS_ACCESS_TOKEN isn't set" }, 500);

  // 1. What NIX finished.
  let fromNix = 0, matched = 0;
  const { data: got } = await db.rpc("sc_nix_ai_collect", { p_secret: secret, p_kind: KIND });
  for (const j of (got ?? []) as { payload: any; output: string | null; error: string | null }[]) {
    if (j.error || !j.output) continue;
    const items = readAnswers(j.output, j.payload);
    if (!items.length) continue;
    const { data } = await db.rpc("sc_genius_match_save", { p_secret: secret, p_items: items });
    fromNix += items.length;
    matched += (data as any)?.matched ?? 0;
  }

  // 2. More, only while NIX can answer and isn't behind.
  const { data: ai } = await db.rpc("sc_nix_ai_state", { p_secret: secret, p_kind: KIND });
  if (!ai?.online) return json({ ok: true, from_nix: fromNix, matched, skipped: "NIX is offline" });
  if ((ai?.waiting ?? 0) >= 2) return json({ ok: true, from_nix: fromNix, matched, waiting_for_nix: ai.waiting });

  const { data: list, error } = await db.rpc("sc_genius_match_next", { p_secret: secret, p_limit: PER_RUN });
  if (error) return json({ error: error.message }, 403);
  const direct: Out[] = [];
  const forNix: { s: Song; c: Hit[] }[] = [];
  let stopped: string | null = null;
  const started = Date.now();
  for (const s of (list ?? []) as Song[]) {
    if (Date.now() - started > 60_000) break;
    let c: Hit[];
    try { c = await candidates(s, token); } catch (e) { stopped = String((e as Error)?.message ?? e); break; }
    if (!c.length) { direct.push({ track_id: s.track_id, outcome: "none", note: `No matching Genius results by this artist (${seenRaw} results, ${seenByArtist} by the artist, none with a close title)` }); continue; }
    // Straight away only when the titles match once tag brackets ("(feat. …)",
    // "[V2]", "(prod. …)") are removed; a real subtitle ("Carwash (Die By The
    // Sword)") goes to NIX instead.
    const same = c.filter((h) => tagless(h.title) && tagless(h.title) === tagless(s.title));
    if (same.length === 1) {
      direct.push({ track_id: s.track_id, outcome: "auto", genius_song_id: same[0].id, url: same[0].url, note: `Same title once tags are removed: "${same[0].title}" by ${who(same[0])}` });
      continue;
    }
    forNix.push({ s, c });
  }
  // Songs sent to NIX are marked as waiting, so they aren't searched again.
  const waiting = forNix.map(({ s }) => ({ track_id: s.track_id, outcome: "pending", note: "Waiting for NIX" }));
  if (direct.length || waiting.length) {
    const { data } = await db.rpc("sc_genius_match_save", { p_secret: secret, p_items: [...direct, ...waiting] });
    matched += (data as any)?.matched ?? 0;
  }
  for (let i = 0; i < forNix.length; i += PER_JOB) {
    const chunk = forNix.slice(i, i + PER_JOB);
    await db.rpc("sc_nix_ai_enqueue", {
      p_secret: secret, p_kind: KIND, p_prompt: prompt(chunk), p_json: true,
      p_payload: { items: chunk.map(({ s, c }) => ({ track_id: s.track_id, title: s.title, c })) },
    });
  }
  return json({ ok: true, from_nix: fromNix, matched, searched: direct.length + forNix.length, auto: direct.filter((d) => d.outcome === "auto").length, none: direct.filter((d) => d.outcome === "none").length, sent_to_nix: forNix.length, stopped });
});
