"use client";

// Songs found by the Genius and Last.fm imports, waiting for a look before
// they're added. Spotify imports don't come here: official songs are added
// straight away. Approved songs go into the undo history as one batch.

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "../../AuthProvider";
import { useIsModerator } from "../../useIsAdmin";
import NoAccess, { UndoHistoryLink } from "../../components/NoAccess";
import { NixNote, useNixNotes } from "../../nix/NixNote";
import { ModPage, ModToolbar, ModTabs, ModRow, ModButton, ModTag, ModBulkBar, ModNotice, ModLoading, ModEmpty, ModSection, ModStats } from "../../components/Mod";

type Suggestion = {
  id: string;
  artist_id: string;
  artist_name: string;
  source: string;
  title: string;
  status_guess: string;
  url: string | null;
  album: string | null;
  release_date: string | null;
  main_artist_name: string | null;
  extra: { plays?: number; spotify_checked?: string; listen_url?: string; listeners?: number; playcount?: number; pageviews?: number; featuring?: string | null; already_on_page?: string; length_sec?: number; producers?: string } | null;
  created_at?: string;
  version_of?: string | null;
  decided_at?: string | null;
};

const SOURCE_NAMES: Record<string, string> = { genius: "Genius", lastfm: "Last.fm", spotify: "Spotify", sheet: "Community sheet", local: "Someone's music files", plays: "Played on phones" };
const SOURCE_SHORT: Record<string, string> = { genius: "Genius", lastfm: "Last.fm", spotify: "Spotify", sheet: "Sheet", local: "Local Cuts", plays: "Phone plays" };
const SOURCE_ICON: Record<string, string> = { genius: "G", lastfm: "♫", spotify: "◉", sheet: "▦", local: "▤", plays: "▶" };
const SOURCE_TINT: Record<string, string> = { genius: "#F5B841", lastfm: "#FF3355", spotify: "#22C55E", sheet: "#8B7CF6", local: "#22D3EE", plays: "#FB7185" };
// A server-side "approve all" / "dismiss all" (import_bulk_jobs).
type BulkJob = { id: number; kind: "approve" | "dismiss"; total: number; done: number; added: number; skipped: number; failed: number;
  label: string | null; created_at: string; finished_at: string | null; cancelled: boolean; error: string | null };
type Stats = { waiting: number; added_today: number; dismissed_today: number; added_week: number; by_source: Record<string, number> };
type Sort = "popular" | "newest" | "az";

export default function ImportReviewPage() {
  const { user, loading: authLoading } = useAuth();
  const isRealAdmin = useIsModerator();
  const [items, setItems] = useState<Suggestion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Waiting songs, or ones dismissed before (kept so mistakes can be undone).
  const [view, setView] = useState<"waiting" | "dismissed">("waiting");
  const [artistFilter, setArtistFilter] = useState("");
  const [limit, setLimit] = useState(300);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("popular");
  const [stats, setStats] = useState<Stats | null>(null);
  // "All" means every waiting song matching the filter and search, not just
  // the ones this page loaded (it loads at most 1,000).
  const [allCount, setAllCount] = useState<number | null>(null);
  const [job, setJob] = useState<BulkJob | null>(null);
  const jobRunning = !!job && !job.finished_at && !job.cancelled;

  // Every artist with waiting songs and how many (from the server, not just
  // the songs loaded here).
  const [artistCounts, setArtistCounts] = useState<[string, number][] | null>(null);

  async function load(which = view, artist = artistFilter) {
    // Waiting: the most played 1,000 (of everything, or of one artist).
    const { data, error: err } = which === "waiting"
      ? await supabase.rpc("admin_import_suggestions_by", { p_artist: artist || null, p_limit: 1000 })
      : await supabase.rpc("admin_dismissed_import_suggestions", { p_limit: 5000 });
    if (which === "waiting") {
      supabase.rpc("admin_import_artist_counts").then(({ data: ac }) => { if (ac) setArtistCounts(ac as [string, number][]); });
    }
    if (err) { setError(err.message); setItems([]); return; }
    setError(null);
    setItems((data as Suggestion[]) ?? []);
    setSelected(new Set());
    supabase.rpc("admin_import_stats").then(({ data: st }) => { if (st) setStats(st as Stats); });
  }

  useEffect(() => {
    if (isRealAdmin) load();
  }, [isRealAdmin]);

  // How many "all" is, from the server, as the filter and search change.
  useEffect(() => {
    if (!isRealAdmin || view !== "waiting") return;
    setAllCount(null);
    const t = setTimeout(() => {
      supabase.rpc("admin_import_bulk_count", { p_artist: artistFilter || null, p_search: q.trim() || null })
        .then(({ data }) => setAllCount(typeof data === "number" ? data : null));
    }, 400);
    return () => clearTimeout(t);
  }, [isRealAdmin, view, artistFilter, q, items]);

  // A running "all" job: check on it every few seconds (and whenever the page
  // comes back into view; phones pause timers in the background), and
  // reload the list when it ends.
  useEffect(() => {
    if (!isRealAdmin) return;
    let stop = false;
    let wasRunning = false;
    let last = 0;
    async function tick() {
      if (stop) return;
      last = Date.now();
      const { data } = await supabase.rpc("admin_import_bulk_status");
      if (stop) return;
      const j = (data as BulkJob | null) ?? null;
      setJob(j);
      const running = !!j && !j.finished_at && !j.cancelled;
      if (wasRunning && !running) load();
      wasRunning = running;
    }
    tick();
    const every = setInterval(() => { if (Date.now() - last > (wasRunning ? 5000 : 30000)) tick(); }, 2500);
    const wake = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    return () => { stop = true; clearInterval(every); document.removeEventListener("visibilitychange", wake); window.removeEventListener("focus", wake); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRealAdmin]);

  async function startAll(kind: "approve" | "dismiss") {
    setBusy(true);
    setMessage(null);
    const { data, error: err } = await supabase.rpc("admin_import_bulk_start", { p_kind: kind, p_artist: artistFilter || null, p_search: q.trim() || null });
    setBusy(false);
    if (err) { setMessage(err.message); return; }
    const total = (data as { total?: number } | null)?.total ?? 0;
    if (!total) { setMessage("Nothing waiting matches."); return; }
    const { data: st } = await supabase.rpc("admin_import_bulk_status");
    setJob((st as BulkJob | null) ?? null);
  }
  async function cancelAll() {
    await supabase.rpc("admin_import_bulk_cancel");
    const { data: st } = await supabase.rpc("admin_import_bulk_status");
    setJob((st as BulkJob | null) ?? null);
    load();
  }

  const popularity = (s: Suggestion) => s.extra?.listeners ?? s.extra?.pageviews ?? -1;
  // Waiting: most popular first. Dismissed: most recently dismissed first.
  const artists = useMemo(() => {
    const n: Record<string, number> = {};
    (items ?? []).forEach((s) => { n[s.artist_name] = (n[s.artist_name] ?? 0) + 1; });
    return Object.entries(n).sort((a, b) => b[1] - a[1]);
  }, [items]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (items ?? []).filter((s) => (!artistFilter || s.artist_name === artistFilter) &&
      (!needle || [s.title, s.artist_name, s.album, s.main_artist_name, s.extra?.featuring, s.extra?.producers]
        .some((x) => x && x.toLowerCase().includes(needle))));
    if (sort === "az") return [...list].sort((a, b) => a.title.localeCompare(b.title));
    if (sort === "newest") return [...list].sort((a, b) => (b.decided_at ?? b.created_at ?? "").localeCompare(a.decided_at ?? a.created_at ?? ""));
    return view === "dismissed" ? list
      : [...list].sort((a, b) => popularity(b) - popularity(a) || a.title.localeCompare(b.title));
  }, [items, view, artistFilter, q, sort]);
  const groups = useMemo(() => {
    const out: Record<string, Suggestion[]> = {};
    shown.slice(0, limit).forEach((s) => {
      const k = `${s.artist_name} · ${SOURCE_NAMES[s.source] ?? s.source}`;
      (out[k] = out[k] || []).push(s);
    });
    return out;
  }, [shown, limit]);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function switchView(v: "waiting" | "dismissed") {
    if (v === view) return;
    setView(v); setItems(null); setMessage(null); setSelected(new Set()); setArtistFilter(""); setLimit(300);
    load(v, "");
  }

  async function run(kind: "approve" | "dismiss" | "restore", ids: string[]) {
    if (ids.length === 0) return;
    setBusy(true);
    setMessage(null);
    let done = 0;
    let skipped = 0; // approve: already on the site, so not added again
    let problem: string | null = null;
    // Small batches: big artists (Kanye, Carti) take longer to check for
    // duplicates, and each call has an 8-second limit.
    // A batch that still runs over the limit is tried again in smaller
    // pieces (20 → 5 → 1); a single song that's still too slow is left
    // waiting and counted, and the rest carry on.
    const size = kind === "approve" ? 20 : 100;
    const queue: string[][] = [];
    for (let i = 0; i < ids.length; i += size) queue.push(ids.slice(i, i + size));
    let handled = 0;
    let tooSlow = 0;
    while (queue.length) {
      const chunk = queue.shift()!;
      if (ids.length > size) setMessage(`${kind === "approve" ? "Adding" : kind === "restore" ? "Restoring" : "Dismissing"}… ${handled} of ${ids.length}`);
      const { data, error: err } = kind === "approve"
        ? await supabase.rpc("admin_apply_import_suggestions", { p_ids: chunk, p_status: null })
        : kind === "restore"
        ? await supabase.rpc("admin_restore_import_suggestions", { p_ids: chunk })
        : await supabase.rpc("admin_dismiss_import_suggestions", { p_ids: chunk });
      if (err && /statement timeout|canceling statement/i.test(err.message)) {
        if (chunk.length > 1) {
          const step = chunk.length > 5 ? 5 : 1;
          const parts: string[][] = [];
          for (let j = 0; j < chunk.length; j += step) parts.push(chunk.slice(j, j + step));
          queue.unshift(...parts);
        } else {
          tooSlow++;
          handled++;
        }
        continue;
      }
      if (err) { problem = err.message; break; }
      const n = (data as number) ?? 0;
      done += n;
      handled += chunk.length;
      if (kind === "approve") skipped += Math.max(0, chunk.length - n);
    }
    const slowNote = tooSlow > 0 ? ` ${tooSlow} song${tooSlow === 1 ? " was" : "s were"} too slow to check and ${tooSlow === 1 ? "is" : "are"} still waiting; try again later.` : "";
    setBusy(false);
    const summary = kind === "approve"
      ? `${done} song${done === 1 ? "" : "s"} added.` +
        (skipped > 0 ? ` ${skipped} ${skipped === 1 ? "was" : "were"} already on the site (same song, maybe written slightly differently), so ${skipped === 1 ? "it wasn't" : "they weren't"} added again. ${skipped === 1 ? "It's" : "They're"} under "dismissed", marked "already on the site".` : "") +
        (done > 0 ? " You can reverse this from the undo history." : "")
      : kind === "restore"
      ? `${done} put back on the waiting list.`
      : `${done} dismissed. They won't be suggested again (they're kept under "dismissed" if you change your mind).`;
    setMessage(problem ? `Stopped after ${done}: ${problem}` : summary + slowNote);
    load();
  }

  // NIX's verdict (and Claude's check) on the suggestions on screen.
  const nix = useNixNotes("imports", view === "waiting" ? shown.slice(0, Math.min(limit, 500)).map((s) => s.id) : []);

  if (!isRealAdmin) return <NoAccess loading={authLoading} who="moderators" />;
  const selectedHere = shown.filter((s) => selected.has(s.id)).map((s) => s.id);
  // Dismissed because they're already on the site: restoring them would only
  // see them dismissed again on approval, so "restore all" leaves them out.
  const restorable = shown.filter((s) => !s.extra?.already_on_page);

  return (
    <ModPage
      title="Imported songs"
      intro={<>
        Songs the Genius, Last.fm and spreadsheet imports, and people&apos;s own music files (Local Cuts), found that aren&apos;t on the page yet. Genius often lists unreleased songs;
        Last.fm titles come from what people play, so leaks show up. Added songs are filed under their main song
        automatically when they&apos;re a version, and can be reversed from the <UndoHistoryLink />.
      </>}
    >
      <ModStats items={[
        { label: "Waiting", n: stats?.waiting ?? (view === "waiting" ? items?.length ?? null : null), icon: "⧗", tint: "#FF3355", hot: (stats?.waiting ?? 0) > 0 },
        { label: "Added today", n: stats?.added_today ?? null, icon: "✓", tint: "#22C55E" },
        { label: "Dismissed today", n: stats?.dismissed_today ?? null, icon: "✕", tint: "#FF3355" },
        ...Object.entries(stats?.by_source ?? {}).sort((a, b) => b[1] - a[1]).map(([src, n]) => (
          { label: `Waiting from ${SOURCE_SHORT[src] ?? src}`, n, icon: SOURCE_ICON[src] ?? "•", tint: SOURCE_TINT[src] })),
      ]} />

      <ModToolbar
        sticky
        right={items && items.length > 0 ? (
          <>
            <select className="sort-select" aria-label="Artist" value={artistFilter}
              onChange={(e) => {
                const a = e.target.value;
                setArtistFilter(a); setSelected(new Set()); setLimit(300);
                if (view === "waiting") { setItems(null); load("waiting", a); }
              }}>
              <option value="">Artist: all ({(view === "waiting" ? stats?.waiting ?? items.length : items.length).toLocaleString()})</option>
              {(view === "waiting" && artistCounts ? artistCounts : artists).map(([a, n]) => <option key={a} value={a}>{a} ({n.toLocaleString()})</option>)}
            </select>
            <select className="sort-select" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="popular">{view === "dismissed" ? "Sort: as dismissed" : "Sort: most played"}</option>
              <option value="newest">Sort: newest first</option>
              <option value="az">Sort: A–Z</option>
            </select>
          </>
        ) : undefined}
      >
        <ModTabs value={view} onChange={switchView} tabs={[
          { key: "waiting", label: "waiting", count: view === "waiting" ? stats?.waiting ?? items?.length ?? null : null },
          { key: "dismissed", label: "dismissed", count: view === "dismissed" ? items?.length ?? null : null },
        ]} />
        {items && items.length > 0 && (
          <div className="mod-search">
            <input className="search-input" type="search" placeholder="Search songs, artists, albums…" value={q}
              onChange={(e) => { setQ(e.target.value); setLimit(300); }} aria-label="Search imports" />
          </div>
        )}
      </ModToolbar>

      {items && items.length > 0 && (
        <div className="mod-sub-bar">
          <>
            <ModButton onClick={() => setSelected(new Set(shown.map((s) => s.id)))}>select all ({shown.length.toLocaleString()})</ModButton>
            {view === "waiting" ? (
              <>
                <ModButton kind="approve" busy={busy} disabled={!allCount || jobRunning}
                  confirm={`Approve all ${(allCount ?? 0).toLocaleString()} waiting songs${artistFilter ? ` by ${artistFilter}` : ""}${q.trim() ? ` matching "${q.trim()}"` : ""}? It runs on the server, so you can leave this page. Songs already on the site are skipped, and it can all be undone from the undo history.`}
                  onClick={() => startAll("approve")}>approve all{allCount != null ? ` (${allCount.toLocaleString()})` : ""}</ModButton>
                <ModButton kind="danger" busy={busy} disabled={!allCount || jobRunning}
                  confirm={`Dismiss all ${(allCount ?? 0).toLocaleString()} waiting songs${artistFilter ? ` by ${artistFilter}` : ""}${q.trim() ? ` matching "${q.trim()}"` : ""}? They won't be suggested again (you can bring them back from "dismissed").`}
                  onClick={() => startAll("dismiss")}>dismiss all{allCount != null ? ` (${allCount.toLocaleString()})` : ""}</ModButton>
              </>
            ) : (
              <ModButton busy={busy} disabled={restorable.length === 0}
                confirm={`Put all ${restorable.length} dismissed songs back on the waiting list?${restorable.length < shown.length ? ` (${shown.length - restorable.length} already on the site are left out.)` : ""}`}
                onClick={() => run("restore", restorable.map((s) => s.id))}>restore all ({restorable.length.toLocaleString()})</ModButton>
            )}
          </>
          <span className="grow" />
          {q && <span className="comment-meta">{shown.length.toLocaleString()} match{shown.length === 1 ? "" : "es"}</span>}
        </div>
      )}

      <ModBulkBar count={selectedHere.length} onClear={() => setSelected(new Set())}>
        {view === "waiting" ? (
          <>
            <ModButton kind="approve" busy={busy} onClick={() => run("approve", selectedHere)}>approve</ModButton>
            <ModButton kind="dismiss" busy={busy} onClick={() => run("dismiss", selectedHere)}>dismiss</ModButton>
          </>
        ) : (
          <ModButton kind="approve" busy={busy} onClick={() => run("restore", selectedHere)}>restore</ModButton>
        )}
      </ModBulkBar>

      {message && <ModNotice onClose={() => setMessage(null)}>{message}</ModNotice>}
      {job && (jobRunning || (job.finished_at && Date.now() - Date.parse(job.finished_at) < 6 * 3600_000)) && (
        <ModNotice kind={jobRunning ? undefined : "done"}>
          {jobRunning ? (
            <>
              {job.kind === "approve" ? "Approving" : "Dismissing"} all in the background: {job.done.toLocaleString()} of {job.total.toLocaleString()}
              {" "}({Math.floor((100 * job.done) / Math.max(1, job.total))}%). You can leave this page.
              {job.kind === "approve" && job.done > 0 && <> {job.added.toLocaleString()} added, {job.skipped.toLocaleString()} already on the site.</>}
              {" "}<button className="inline-link-btn" onClick={cancelAll}>stop</button>
            </>
          ) : (
            <>
              {job.cancelled ? "Stopped" : "Finished"}: {job.kind === "approve"
                ? `${job.added.toLocaleString()} songs added, ${job.skipped.toLocaleString()} already on the site`
                : `${job.added.toLocaleString()} dismissed`}
              {job.failed > 0 ? `, ${job.failed.toLocaleString()} couldn't be done (still waiting)` : ""}.
              {job.kind === "approve" && job.added > 0 && <> You can undo it from the <UndoHistoryLink />.</>}
            </>
          )}
        </ModNotice>
      )}
      {error && <ModNotice kind="error">Couldn&apos;t load imports: {error}</ModNotice>}
      {items === null && <ModLoading />}
      {items && items.length === 0 && !error && (
        <ModEmpty>{view === "waiting" ? "Nothing waiting. New imports will show up here." : "Nothing dismissed."}</ModEmpty>
      )}

      {Object.keys(groups).map((g) => (
        <div key={g}>
          <ModSection right={
            <button className="mod-link" onClick={() => setSelected((prev) => { const n = new Set(prev); groups[g].forEach((s) => n.add(s.id)); return n; })}>select these</button>
          }>{g} ({groups[g].length})</ModSection>
          {groups[g].map((s) => (
            <ModRow
              key={s.id}
              check={{ checked: selected.has(s.id), onChange: () => toggle(s.id) }}
              title={s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a> : s.title}
              meta={<>
                <span className={`mod-src ${s.source}`}>{SOURCE_SHORT[s.source] ?? s.source}</span>
                {s.status_guess !== "unconfirmed" && <ModTag>{s.status_guess}</ModTag>}
                {s.version_of && <ModTag kind="warn">possible version of “{s.version_of}”</ModTag>}
                {s.main_artist_name && <span>feature on {s.main_artist_name}&apos;s song</span>}
                {s.extra?.featuring && <span>feat. {s.extra.featuring}</span>}
                {s.extra?.producers && <span>prod. {s.extra.producers}</span>}
                {s.extra?.length_sec != null && <span>{Math.floor(s.extra.length_sec / 60)}:{String(s.extra.length_sec % 60).padStart(2, "0")}</span>}
                {s.album && <span>{s.album}</span>}
                {s.release_date && <span>{s.release_date}</span>}
                {view === "dismissed" && s.extra?.already_on_page && (
                  <ModTag>{s.extra.already_on_page === "yes" ? "already on the site" : `already on the site as “${s.extra.already_on_page}”`}</ModTag>
                )}
                {view === "dismissed" && s.decided_at && <span>dismissed {new Date(s.decided_at).toLocaleDateString("en-GB")}</span>}
                {/* Songs people played that aren't on the site (4 Dec): checked on Spotify once. */}
                {s.source === "plays" && s.extra?.plays != null && <span>played {s.extra.plays.toLocaleString("en-GB")} time{s.extra.plays === 1 ? "" : "s"}</span>}
                {s.source === "plays" && s.extra?.spotify_checked && (s.extra.listen_url
                  ? <ModTag kind="good">on Spotify</ModTag>
                  : <ModTag kind="warn">not on Spotify: a local file, maybe a leak</ModTag>)}
                {s.extra?.listeners != null && <span>{s.extra.listeners.toLocaleString("en-GB")} listeners</span>}
                {s.extra?.pageviews != null && <span>{s.extra.pageviews.toLocaleString("en-GB")} views</span>}
              </>}
              actions={view === "waiting" ? <>
                <ModButton kind="approve" busy={busy} onClick={() => run("approve", [s.id])}>approve</ModButton>
                <ModButton kind="dismiss" busy={busy} onClick={() => run("dismiss", [s.id])}>dismiss</ModButton>
              </> : !s.extra?.already_on_page ? (
                <ModButton busy={busy} onClick={() => run("restore", [s.id])}>restore</ModButton>
              ) : undefined}
            >{view === "waiting" && <NixNote n={nix[s.id]} />}</ModRow>
          ))}
        </div>
      ))}
      {shown.length > limit && (
        <div style={{ marginTop: 14 }}>
          <ModButton onClick={() => setLimit(limit + 300)}>show 300 more ({(shown.length - limit).toLocaleString()} left)</ModButton>
        </div>
      )}
      {view === "waiting" && shown.length <= limit && items && allCount != null && allCount > items.length && !q.trim() && (
        <p className="empty-state" style={{ marginTop: 14 }}>
          These are the {items.length.toLocaleString()} most played of {allCount.toLocaleString()}. Approve all and dismiss all cover all {allCount.toLocaleString()}; the rest show here as these are done.
        </p>
      )}
    </ModPage>
  );
}
