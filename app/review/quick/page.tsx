"use client";
import "../../styles/review-quick.css";

// Quick review: one question at a time with big buttons, made for a phone.
// Facts NIX found in song notes (featuring, producers, leak dates...) and
// possible duplicates. Every answer is the same action as on the full review
// pages, and can be undone from the undo history.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useAuth } from "../../AuthProvider";
import { useIsModerator } from "../../useIsAdmin";
import NoAccess from "../../components/NoAccess";
import { NixNote, useNixNotes } from "../../nix/NixNote";

type Fact = {
  id: number; track_id: string; title: string; artist_id: string; artist: string | null; status: string | null;
  field: string; current: string | null; suggested: string; note: string | null; corrected: string | null;
  check: "agree" | "corrected" | "disagree" | "unsure" | null; check_note: string | null;
};
type Copy = { track_id: string; artist_id: string; artist_name: string; title: string; status: string; release_date: string | null; versions: number };
type Group = { group_id: string; tracks: Copy[] };
type Mode = "facts" | "duplicates";

const FIELD: Record<string, string> = {
  leak_date: "Leak date", producers: "Producers", featured_artists: "Featuring", aliases: "Also known as",
  album: "Era", title: "Title", release_status: "Status",
};
const PILES = ["agree", "corrected", "unsure", "disagree", "unchecked"];

export default function QuickReviewPage() {
  const { loading: authLoading } = useAuth();
  const canModerate = useIsModerator();
  const [mode, setMode] = useState<Mode>("facts");
  const [facts, setFacts] = useState<Fact[] | null>(null);
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answered, setAnswered] = useState(0);
  const nix = useNixNotes("duplicates", (groups ?? []).slice(0, 3).map((g) => g.group_id));

  useEffect(() => {
    if (!canModerate) return;
    Promise.all(PILES.map((p) => supabase.rpc("admin_nix_suggestions", { p_kind: "notes", p_limit: 100, p_pile: p })))
      .then((res) => {
        const bad = res.find((r) => r.error);
        if (bad?.error) { setError(bad.error.message); return; }
        setFacts(res.flatMap((r) => ((r.data as { items?: Fact[] } | null)?.items ?? [])));
      });
    supabase.rpc("find_duplicate_groups", { p_artist_id: null, p_limit: 100, p_offset: 0 }).then(({ data, error: err }) => {
      if (err) { setError(err.message); return; }
      setGroups(((data as { groups?: Group[] } | null)?.groups ?? []).filter((g) => g.tracks.length >= 2));
    });
  }, [canModerate]);

  const fact = facts?.[0];
  const group = groups?.[0];
  // The released copy is kept (or the first one if none is released).
  const keep = useMemo(() => group ? (group.tracks.find((t) => t.status === "released") ?? group.tracks[0]) : null, [group]);

  function next() {
    setAnswered((n) => n + 1);
    if (mode === "facts") setFacts((f) => (f ?? []).slice(1));
    else setGroups((g) => (g ?? []).slice(1));
  }
  function skip() {
    if (mode === "facts") setFacts((f) => (f && f.length > 1 ? [...f.slice(1), f[0]] : f));
    else setGroups((g) => (g && g.length > 1 ? [...g.slice(1), g[0]] : g));
  }
  async function run(call: PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true);
    const { error: err } = await call;
    setBusy(false);
    if (err) { setError(err.message); return; }
    setError(null);
    next();
  }

  const decideFact = (accept: boolean) => fact && run(supabase.rpc("admin_nix_suggestions_decide", { p_ids: [fact.id], p_accept: accept }));
  const others = group && keep ? group.tracks.filter((t) => t.track_id !== keep.track_id).map((t) => t.track_id) : [];
  const merge = () => group && keep && run(supabase.rpc("admin_merge_duplicates", { p_survivor: keep.track_id, p_duplicates: others }));
  const link = () => group && keep && run(supabase.rpc("admin_link_as_version", {
    p_parent: keep.track_id, p_children: others, p_group: group.tracks.map((t) => t.track_id),
  }));
  const notSame = () => group && run(supabase.rpc("dismiss_duplicate_group", { p_track_ids: group.tracks.map((t) => t.track_id) }));

  if (!canModerate) return <NoAccess loading={authLoading} who="moderators" />;

  const left = mode === "facts" ? facts?.length : groups?.length;
  return (
    <main className="qr">
      <div className="qr-top">
        <Link href="/control" className="qr-back">← Control</Link>
        <div className="qr-modes" role="tablist">
          <button role="tab" aria-selected={mode === "facts"} onClick={() => setMode("facts")}>
            Facts{facts ? ` (${facts.length})` : ""}
          </button>
          <button role="tab" aria-selected={mode === "duplicates"} onClick={() => setMode("duplicates")}>
            Duplicates{groups ? ` (${groups.length}${groups.length === 100 ? "+" : ""})` : ""}
          </button>
        </div>
      </div>

      {error && <div className="qr-error">{error}</div>}
      {answered > 0 && <div className="qr-done">{answered} answered · undo any from the undo history</div>}

      {left === undefined && <div className="qr-empty">loading…</div>}
      {left === 0 && <div className="qr-empty">Nothing left here. Nice.</div>}

      {mode === "facts" && fact && (
        <section className="qr-card">
          <div className="qr-q">Is this right?</div>
          <h1 className="qr-title"><Link href={`/song/${fact.track_id}`}>{fact.title}</Link></h1>
          <div className="qr-sub">
            {fact.artist && <Link href={`/artist/${fact.artist_id}`}>{fact.artist}</Link>}
            {fact.status && <span className="qr-tag">{fact.status}</span>}
          </div>
          <div className="qr-answer">
            <span className="qr-label">{FIELD[fact.field] ?? fact.field}</span>
            <strong>{fact.corrected ?? fact.suggested}</strong>
            {fact.current && <span className="qr-was">now: {fact.current}</span>}
          </div>
          {fact.note && <blockquote className="qr-evidence">{fact.note}</blockquote>}
          {fact.check && (
            <div className={`qr-check qr-check-${fact.check}`}>
              Claude {fact.check === "agree" ? "agrees" : fact.check === "corrected" ? `corrected NIX's “${fact.suggested}”` : fact.check === "disagree" ? "disagrees" : "isn't sure"}
              {fact.check_note ? `: ${fact.check_note}` : ""}
            </div>
          )}
          <div className="qr-buttons">
            <button className="qr-yes" disabled={busy} onClick={() => decideFact(true)}>Yes</button>
            <button className="qr-no" disabled={busy} onClick={() => decideFact(false)}>No</button>
            <button className="qr-skip" disabled={busy} onClick={skip}>Skip</button>
          </div>
        </section>
      )}

      {mode === "duplicates" && group && keep && (
        <section className="qr-card">
          <div className="qr-q">Same song?</div>
          <ul className="qr-copies">
            {group.tracks.map((t) => (
              <li key={t.track_id} className={t.track_id === keep.track_id ? "qr-kept" : undefined}>
                <Link href={`/song/${t.track_id}`} className="qr-copy-title">{t.title}</Link>
                <span className="qr-copy-meta">
                  {t.artist_name} <span className="qr-tag">{t.status}</span>
                  {t.release_date && <> · {t.release_date}</>}
                  {t.versions > 0 && <> · {t.versions} version{t.versions === 1 ? "" : "s"}</>}
                  {t.track_id === keep.track_id && <> · <b>kept</b></>}
                </span>
              </li>
            ))}
          </ul>
          <NixNote n={nix[group.group_id]} />
          <div className="qr-buttons qr-buttons-4">
            <button className="qr-yes" disabled={busy} onClick={merge}>Same: merge</button>
            <button className="qr-mid" disabled={busy} onClick={link}>Keep both as versions</button>
            <button className="qr-no" disabled={busy} onClick={notSame}>Different songs</button>
            <button className="qr-skip" disabled={busy} onClick={skip}>Skip</button>
          </div>
          <p className="qr-help">
            <b>Keep both as versions</b> is for a leak and its release, or a demo and the final: both stay, under one song page.
          </p>
        </section>
      )}
    </main>
  );
}
