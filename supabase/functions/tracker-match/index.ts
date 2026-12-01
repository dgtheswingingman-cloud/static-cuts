// Supabase Edge Function: tracker-match
//
// NIX matches community-tracker rows to our songs when the titles differ, so
// leaked / snippet songs get their leak date and era from the tracker, and
// bare "unconfirmed" songs get their status too (see
// 20261201090000_nix_tracker_match.sql). Every 2 minutes while NIX is online:
//
//   1. Save what NIX finished (sc_nix_ai_collect 'tracker-match'): a picked
//      row fills only the song's empty leak date / era (sc_tracker_match_save).
//   2. Take the next songs with their closest tracker rows by the same artist
//      (sc_tracker_match_next) and ask NIX which row is the same song, or none.
//
// NIX's pick must be one of the rows it was offered. NIX offline: nothing new
// is queued.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const KIND = "tracker-match";
const PER_JOB = 6;
const L = "abcde";

type Row = { source_id: string; row_n: number; title: string; era: string | null; leak_date: string | null; status: string | null; notes: string | null; tracker: string | null };
type Song = { track_id: string; title: string; artist: string; status: string; notes: string; need_leak: boolean; need_era: boolean; rows: Row[] };

function prompt(songs: Song[]) {
  const blocks = songs.map((s, i) => [
    `${i + 1}. OUR SONG: "${s.title}" by ${s.artist} (${s.status})${s.notes ? `\n   Our notes: ${s.notes.replace(/\s+/g, " ").slice(0, 180)}` : ""}`,
    ...s.rows.map((r, j) => `   ${L[j]}) "${r.title}"${r.status ? ` | ${r.status}` : ""}${r.era ? ` | era: ${r.era}` : ""}${r.leak_date ? ` | leaked: ${r.leak_date}` : ""}${r.notes ? ` | notes: ${r.notes.replace(/\s+/g, " ").slice(0, 140)}` : ""}`),
  ].join("\n"));
  return [
    "You match songs in a music archive to rows of a fan-made tracker spreadsheet for the same artist.",
    "For each numbered song, pick the tracker row that is THE SAME SONG, or none.",
    "Same song: the same track even if one title has tags like [V2], (prod. X), (feat. X), snippet, OG, CDQ, an alternate name in brackets, or small spelling differences.",
    "NOT the same song: a different song that shares a word, a remix, a different version when both versions exist, or a row that is only similar.",
    "Songs marked (unconfirmed) are titles we know nothing else about; a picked row also tells us whether the song leaked or was released, so be just as strict.",
    "If you are not sure, answer none. A wrong match is much worse than none.",
    "",
    blocks.join("\n\n"),
    "",
    'Reply with JSON only, one answer per numbered song: {"answers":[{"n":<song number>,"pick":"<letter, or none>"}]}',
  ].join("\n");
}

function readAnswers(output: string, songs: { track_id: string; rows: { source_id: string; row_n: number; title: string }[] }[]) {
  let parsed: any = null;
  try { parsed = JSON.parse(output); } catch {
    const m = output.match(/\{[\s\S]*\}/);
    if (m) try { parsed = JSON.parse(m[0]); } catch { /* unreadable */ }
  }
  const answers: any[] = Array.isArray(parsed?.answers) ? parsed.answers : Array.isArray(parsed) ? parsed : [];
  const out: Record<string, unknown>[] = [];
  songs.forEach((s, i) => {
    const a = answers.find((x) => Number(x?.n) === i + 1);
    if (!a) return; // unanswered: asked again later
    const j = L.indexOf(String(a.pick ?? "").trim().toLowerCase());
    const r = j >= 0 ? s.rows[j] : undefined;
    out.push(r
      ? { track_id: s.track_id, outcome: "nix", source_id: r.source_id, row_n: r.row_n, note: `NIX: tracker row "${r.title}"` }
      : { track_id: s.track_id, outcome: "nix-none", note: "NIX: none of the rows" });
  });
  return out;
}

Deno.serve(async (req) => {
  const secret = req.headers.get("x-cron-secret");
  if (!secret) return json({ error: "not authorized" }, 403);

  let answered = 0, filled = 0;
  const { data: got } = await db.rpc("sc_nix_ai_collect", { p_secret: secret, p_kind: KIND });
  for (const j of (got ?? []) as { payload: any; output: string | null; error: string | null }[]) {
    if (j.error || !j.output) continue;
    const items = readAnswers(j.output, j.payload?.songs ?? []);
    if (!items.length) continue;
    const { data } = await db.rpc("sc_tracker_match_save", { p_secret: secret, p_items: items });
    answered += items.length;
    filled += (data as any)?.filled ?? 0;
  }

  const { data: ai } = await db.rpc("sc_nix_ai_state", { p_secret: secret, p_kind: KIND });
  if (!ai?.online) return json({ ok: true, answered, filled, skipped: "NIX is offline" });
  if ((ai?.waiting ?? 0) >= 2) return json({ ok: true, answered, filled, waiting_for_nix: ai.waiting });

  const { data: next, error } = await db.rpc("sc_tracker_match_next", { p_secret: secret, p_limit: 12 });
  if (error) return json({ error: error.message }, 500);
  const songs = (next ?? []) as Song[];
  if (songs.length) {
    // Marked as waiting so they aren't sent twice.
    await db.rpc("sc_tracker_match_save", { p_secret: secret, p_items: songs.map((s) => ({ track_id: s.track_id, outcome: "pending", note: "Waiting for NIX" })) });
  }
  for (let i = 0; i < songs.length; i += PER_JOB) {
    const chunk = songs.slice(i, i + PER_JOB);
    await db.rpc("sc_nix_ai_enqueue", {
      p_secret: secret, p_kind: KIND, p_prompt: prompt(chunk), p_json: true,
      p_payload: { songs: chunk.map((s) => ({ track_id: s.track_id, rows: s.rows.map((r) => ({ source_id: r.source_id, row_n: r.row_n, title: r.title })) })) },
    });
  }
  return json({ ok: true, answered, filled, sent_to_nix: songs.length });
});
