"use client";
import "../styles/local.css";
import Switch from "../settings/Switch";

// Local Cuts: drop your music folder in, get a tidy zip out, ready for
// Spotify Local Files. One run, no setup:
//   1. every file's details are read on your computer (nothing uploaded)
//   2. each is matched to its song in the archive; Claude looks at the ones
//      that don't match cleanly (premium)
//   3. what well-tagged files know that the archive doesn't is sent to the
//      archive as suggestions (reviewed before anything changes)
//   4. every song the archive has gets its details from the archive, even if
//      it was well tagged (3 Dec: "songs should still be compared to the
//      archive and updated if the info doesn't match"); songs that already
//      match exactly are left alone. Details:  title with
//      features, artist, album (or "Unreleased <year>"), year, track number,
//      cover art (600×600, shared across an unreleased year), the song's Static-Cuts code (hidden; next time the file
//      matches exactly, straight away), and a clean name
//   5. a tidy "Static-Cuts" folder (Artist / Album), written straight into a
//      folder you pick (Chrome, Edge, Opera) or as one zip
// Well-tagged songs that aren't on the site keep their own details. Originals are never touched and the music itself never leaves the
// computer. Step 3 ("help the archive") sends details and cover art from
// well-tagged files for review, and can be switched off. Before saving you
// can check every file, undo any of Claude's guesses and keep any file as it
// was. Saving the zip is premium; helping the archive is free.

import type React from "react";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useAuth } from "../AuthProvider";
import { useIsAdmin, useIsRealAdmin, usePersonalUser } from "../useIsAdmin";
import { AdminModePage } from "../components/AdminModeNote";
import { usePremium } from "../usePremium";
import { readDuration, readTags } from "./tags";
import { markStandIn, readCover, readDetails, type FileDetails } from "./details";
import { canTag, makeZip, safeName, tidiedCopy, withCode, type NewTags } from "./write";
import { canPickFolder, pickFolder, pickZipFile, ZipToDisk } from "./zip";
import { setLocalFile } from "./store";
import { autoKind, desktop, doneSet, inPlace, LibraryWriter, markDone, phoneWork, type Folders } from "./desktop";
import { thumb } from "@/lib/thumb";
import Missing from "../components/Missing";

const AUDIO = /\.(mp3|m4a|mp4|aac|flac|wav|ogg|oga|opus|webm|alac|aiff?)$/i;

type Clean = { title: string | null; artist: string | null; status: string | null; version: string | null; producers: string | null; featuring: string | null; note: string | null };
type Song = {
  key: string; file: File;
  title: string | null; artist: string | null; album: string | null; track: string | null; year: string | null; fromTags: boolean;
  duration: number | null; details: FileDetails | null;
  formatted: boolean;           // title, artist and cover in the file already
  track_id: string | null; artist_id: string | null; sure: boolean; guess: boolean; why: string | null;
  clean: Clean | null;          // Claude's tidy version, when it looked
  base_id?: string | null;      // a version the archive doesn't have: the song it's a version of
  folder_artist?: string | null; // nearest folder that's an artist on the site
  folder_artist_id?: string | null;
  code: string | null;          // Static-Cuts code already in the file (from an earlier run)
};
type Site = {
  id: string; title: string; artist: string; album: string | null; release_date: string | null; leak_date: string | null;
  track_number: number | null; featured_artists: string | null; producers: string | null; length_sec: number | null;
  cover_url: string | null; status: string | null; parent_album: string | null; parent_cover: string | null;
  credited_as?: string | null;  // released under another name of theirs
  display_cover?: string | null; // own art, else fans' pick, else a photo of the artist
  cover_is_photo?: boolean;       // display_cover is only the artist's photo
  code?: string | null;          // its Static-Cuts code, written into the tidied file
};
type Stage = "idle" | "reading" | "matching" | "claude" | "archive" | "ready" | "saving" | "saved";
// The last-resort cover: a black 600×600 card with the title and artist,
// made on the device.
async function madeCover(title: string | null | undefined, artist: string | null | undefined): Promise<NewTags["cover"] | null> {
  try {
    const c = document.createElement("canvas");
    c.width = 600; c.height = 600;
    const g = c.getContext("2d");
    if (!g) return null;
    g.fillStyle = "#0b0b0b"; g.fillRect(0, 0, 600, 600);
    g.fillStyle = "#f2efe8"; g.textBaseline = "top";
    const lines = (text: string, size: number, max: number) => {
      g.font = `700 ${size}px system-ui, sans-serif`;
      const out: string[] = [];
      let line = "";
      for (const w of text.split(/\s+/)) {
        const t = line ? `${line} ${w}` : w;
        if (g.measureText(t).width > 520 && line) { out.push(line); line = w; } else line = t;
      }
      if (line) out.push(line);
      return out.slice(0, max);
    };
    let y = 60;
    for (const l of lines((title || "").toUpperCase(), 54, 5)) { g.font = "700 54px system-ui, sans-serif"; g.fillText(l, 40, y); y += 62; }
    g.fillStyle = "#9a978f";
    for (const l of lines(artist || "", 34, 2)) { g.font = "500 34px system-ui, sans-serif"; g.fillText(l, 40, y + 14); y += 42; }
    g.font = "700 22px system-ui, sans-serif"; g.fillStyle = "#5b5953"; g.fillText("STATIC-CUTS//", 40, 540);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.9));
    return blob ? { mime: "image/jpeg", data: markStandIn(new Uint8Array(await blob.arrayBuffer())) } : null;
  } catch { return null; }
}

type Out = { song: Song; path: string; tags: NewTags | null; coverUrl: string | null; kind: "tidied" | "kept" | "claude" | "unsorted" | "asis";
  byFolder?: boolean; // "claude" kind, but named from its artist folder
  ownCover?: boolean; // the file's own picture comes first; coverUrl is the fallback
  realArt?: boolean;  // coverUrl is the song's real art (not a stand-in like the artist's photo)
  code?: string | null }; // kept files: the code to add (nothing else changes)

const plain = (s: string | null | undefined) => (s ?? "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "");
// The song a version belongs to: "Off The Grid [12.07.20 Ye Voc]" and
// "Mr. Miyagi (V24)" -> "Off The Grid", "Mr. Miyagi". Features stay out of it.
const baseTitle = (t: string) => {
  let b = t.replace(/\s*[([]\s*(feat|ft|featuring|with|prod)\b.*$/i, "").trim();
  for (let i = 0; i < 3; i++) b = b.replace(/\s*[([][^()[\]]*[)\]]\s*$/, "").trim();
  return b;
};
// A file's title as the archive would write it: no leading track number
// ("2.safehouse", "02. Teddy Picker") and no "(prod. ...)".
const matchTitle = (t: string | null) => (t ?? "")
  .replace(/^[^\p{L}\p{N}([]+/u, "") // tracker markers in front: ✨ ⭐ 🏆 🥇 🗑️
  .replace(/^\s*\d{1,2}\s*\.\s*(?=\p{L})/u, "")
  .replace(/\s*[([]\s*prod\b[^)\]]*[)\]]/gi, "")
  .replace(/\s+(?:produced by|prod\.? by|prod\.)\s+.+$/i, "") // "you & me produced by horse head"
  .replace(/\s*\(\d\)\s*$/, "") // the "(1)" a browser adds to a second download
  .replace(/[\s☆★⭐✨🌟🏆🥇]+$/u, "") // tracker stars at the end: "G6 ☆☆☆☆☆"
  .replace(/\s{2,}/g, " ").trim();
// The folders a file sits in, nearest first, not counting the top folder
// that was picked: "Music/Playboi Carti/Die Lit/song.mp3" -> ["Die Lit",
// "Playboi Carti"]. The nearest one that's an artist on the site stands in
// for the artist when the file's tags don't say. Generic names never count,
// even if an artist with that name turns up later.
// A file's path inside the folder you picked ("Music/Playboi Carti/x.mp3").
// The folder picker fills webkitRelativePath; a dragged-in folder doesn't,
// so the path from the drop is kept here instead.
const dropPaths = new WeakMap<File, string>();
const pathOf = (f: File) => f.webkitRelativePath || dropPaths.get(f) || f.name;
const GENERIC_FOLDER = /^(music|my music|songs?|downloads?|desktop|documents|new folder.*|untitled.*|misc.*|z-?misc|other|old|new|temp|tmp|backup.*|playlists?|local files|spotify|itunes|apple music|phone|ipod|mp3s?|flac|wav|m4a|audio|leaks?|leaked|unreleased|released|snippets?|singles?|albums?|eps?|mixtapes?|demos?|features?|feats?|remix(es)?|instrumentals?|live|bootlegs?|collection|archive|library|rap|hip ?hop|trap|rock|pop|r&b|various( artists)?|unknown( artist)?|va|compilations?|(19|20)\d\d(s)?)$/i;
const foldersOf = (f: File) => {
  const parts = pathOf(f).split("/").slice(1, -1).map((p) => p.trim()).filter(Boolean);
  return parts.reverse().filter((p) => !GENERIC_FOLDER.test(p));
};
// Claude's clean title with its version in the archive's style: "Song [V2]".
const cleanTitle = (s: { clean: Clean | null }) => (s.clean!.version && !s.clean!.title!.toLowerCase().includes(s.clean!.version.toLowerCase())
  ? `${s.clean!.title} [${s.clean!.version}]` : s.clean!.title!);
const tidyKey = (s: string | null) => plain((s ?? "").replace(/\s*[([]\s*(feat|ft|featuring|with|prod)\b[^)\]]*[)\]]/gi, ""));
function firstArtist(s: string | null) {
  return (s ?? "").split(/\s*(?:,|&|\bx\b|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|;|\/)\s*/i)[0]?.trim() || null;
}
const ext = (name: string) => (name.match(/\.[a-z0-9]{2,5}$/i)?.[0] ?? "").toLowerCase();
const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);

// Every cover written into a file the same way: a 600×600 JPEG, cropped to a
// square from the middle. Covers come from many sites in every size and
// format (WebP, huge PNGs, wide photos), and some players show WebP as no
// art at all. null if the browser can't read the picture (the original is
// used then).
const COVER = 600;
async function squareJpeg(blob: Blob): Promise<{ mime: string; data: Uint8Array } | null> {
  try {
    const img = await createImageBitmap(blob);
    const side = Math.min(img.width, img.height);
    if (!side) return null;
    const size = Math.min(COVER, side);
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
    img.close();
    const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.9));
    return out ? { mime: "image/jpeg", data: new Uint8Array(await out.arrayBuffer()) } : null;
  } catch {
    return null;
  }
}

// Files from a dropped folder (folders inside it too).
async function filesFromDrop(items: DataTransferItemList): Promise<File[]> {
  type Entry = { isFile: boolean; isDirectory: boolean; fullPath?: string; file?: (ok: (f: File) => void, no: () => void) => void; createReader?: () => { readEntries: (ok: (e: Entry[]) => void, no: () => void) => void } };
  const out: File[] = [];
  async function walk(e: Entry): Promise<void> {
    if (e.isFile && e.file) {
      const f = await new Promise<File | null>((ok) => e.file!(ok, () => ok(null)));
      if (f) { if (e.fullPath) dropPaths.set(f, e.fullPath.replace(/^\/+/, "")); out.push(f); }
      return;
    }
    if (e.isDirectory && e.createReader) {
      const r = e.createReader();
      for (;;) {
        const batch = await new Promise<Entry[]>((ok) => r.readEntries(ok, () => ok([])));
        if (batch.length === 0) break;
        for (const c of batch) await walk(c);
      }
    }
  }
  const roots = Array.from(items).map((i) => (i as unknown as { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry?.()).filter(Boolean) as Entry[];
  for (const r of roots) await walk(r);
  return out;
}

// Run a list of jobs a few at a time.
async function pool<T>(list: T[], n: number, job: (t: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) { const i = next++; await job(list[i], i); }
  }));
}

function FolderIcon({ big }: { big?: boolean }) {
  const z = big ? 64 : 20;
  return (
    <svg viewBox="0 0 24 24" width={z} height={z} aria-hidden="true" className={big ? "lc2-folder-icon" : undefined}>
      <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l2 2h8.8A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

export default function LocalCutsPage() {
  const { loading } = useAuth();
  const user = usePersonalUser();
  const isAdmin = useIsAdmin();
  const isRealAdmin = useIsRealAdmin();
  const { premium } = usePremium();
  const [stage, setStage] = useState<Stage>("idle");
  const [done, setDone] = useState(0);
  const [total, setTotal] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [songs, setSongs] = useState<Song[]>([]);
  const [plan, setPlan] = useState<Out[]>([]);
  const [sent, setSent] = useState<{ details: number; songs: number; covers: number; problem: string | null } | null>(null);
  const [claudeNote, setClaudeNote] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [folderOk, setFolderOk] = useState(false);
  useEffect(() => { setFolderOk(canPickFolder()); }, []);
  const [collected, setCollected] = useState<string | null>(null);
  const [hover, setHover] = useState(false);
  // Help the archive: send what well-tagged files know (details, cover art)
  // for review. On unless switched off; remembered on this device.
  const [share, setShareState] = useState(true);
  useEffect(() => { try { if (localStorage.getItem("local_share") === "off") setShareState(false); } catch { /* fine */ } }, []);
  const setShare = (v: boolean) => { setShareState(v); try { localStorage.setItem("local_share", v ? "on" : "off"); } catch { /* fine */ } };
  // Files to copy exactly as they were (chosen in the full list), and
  // Claude's guesses that were turned down.
  const [asIs, setAsIs] = useState<Set<string>>(() => new Set());
  const [undone, setUndone] = useState(0);
  const [q, setQ] = useState("");
  const [canStream, setCanStream] = useState(true);
  useEffect(() => { setCanStream(typeof window !== "undefined" && "showSaveFilePicker" in window); }, []);
  const site = useRef(new Map<string, Site>());
  // Artist photos, the cover for songs that aren't on the site.
  const photos = useRef(new Map<string, string>());
  // How titles are written: "Title [Version] (Feat. X)" by default.
  const [featStyle, setFeatStyleState] = useState<"Feat." | "feat." | "none">(() => {
    try { const v = typeof window !== "undefined" ? localStorage.getItem("local_feat_style") : null; return v === "feat." || v === "none" ? v : "Feat."; } catch { return "Feat."; }
  });

  const busy = !["idle", "ready", "saved"].includes(stage);
  const step = (s: Stage, n: number) => { setStage(s); setDone(0); setTotal(n); };

  // ------------------------------------------------------------ the run

  // Returns what each file becomes (null if nothing ran), so the desktop app
  // can save it straight away without the review step.
  async function run(picked: File[]): Promise<Out[] | null> {
    if (!user || busy) return null;
    const list = picked.filter((f) => AUDIO.test(f.name) || f.type.startsWith("audio/"));
    if (list.length === 0) { setNote("There's no music in that folder (MP3, FLAC, M4A, WAV, OGG…)."); return null; }
    setNote(null); setSent(null); setSaved(null); setCollected(null); setClaudeNote(null); setPlan([]);
    batchErr.current = false;
    setAsIs(new Set()); setUndone(0); setQ("");
    site.current = new Map();
    photos.current = new Map();

    // 1. Read every file's details.
    step("reading", list.length);
    const read: Song[] = new Array(list.length);
    let n = 0;
    await pool(list, 6, async (f, i) => {
      const t = await readTags(f);
      const d = await readDetails(f, firstArtist(t.artist)).catch(() => null);
      const duration = await readDuration(f);
      read[i] = {
        key: `${pathOf(f)}|${f.size}`, file: f,
        title: t.title, artist: t.artist, album: t.album, track: t.track, year: t.year, fromTags: t.from === "tags",
        duration, details: d,
        formatted: t.from === "tags" && !!t.title && !!t.artist && !!d?.hasCover,
        track_id: null, artist_id: null, sure: false, guess: false, why: null, clean: null, code: t.code ?? null,
      };
      setDone(++n);
    });

    // 2. Match to the archive. Files Local Cuts tidied before carry the
    // song's Static-Cuts code: those match exactly, straight away.
    step("matching", read.length);
    const withCode = read.filter((s) => s.code);
    for (let i = 0; i < withCode.length; i += 200) {
      const part = withCode.slice(i, i + 200);
      const { data, error } = await supabase.from("track_codes").select("track_id, code").in("code", part.map((s) => s.code!));
      if (error) batchErr.current = true;
      const byCode = new Map(((data as { track_id: string; code: string }[] | null) ?? []).map((r) => [r.code, r.track_id]));
      part.forEach((s) => { const id = byCode.get(s.code!); if (id) { s.track_id = id; s.sure = true; } });
    }
    // Files with no artist in their tags: which of their folders is an artist
    // on the site (one look-up for every folder name).
    // Also checked in the same look-up: the tag artist, and the left side of
    // titles like "Playboi Carti - Menage" (files whose artist tag is whoever
    // uploaded them: "joshbeast", "HypeDucky", "Author").
    const dash = /^(.+?)\s+[-–—]\s+(.+)$/;
    const leftOf = (t: string | null) => { const m = (t ?? "").match(dash); return m ? [m[1].trim(), m[2].trim()] as const : null; };
    const names = [...new Set(read.flatMap((s) => [...foldersOf(s.file), firstArtist(s.artist), ...(leftOf(s.title) ?? [])].filter((x): x is string => !!x)))];
    const isArtist = new Map<string, string>();
    for (let i = 0; i < names.length; i += 300) {
      const { data, error } = await supabase.rpc("rpc_match_my_songs", { p_items: names.slice(i, i + 300).map((n) => ({ artist: n, title: "" })), p_artist_id: null });
      if (error) { batchErr.current = true; setNote(`Some folders couldn't be checked against the archive (${error.message}). Run the folder again in a minute.`); }
      ((data as { artist_in: string; artist_id: string | null }[] | null) ?? []).forEach((r) => { if (r.artist_id) isArtist.set(r.artist_in, r.artist_id); });
    }
    for (const s of read) {
      s.folder_artist = foldersOf(s.file).find((n) => isArtist.has(n)) ?? null;
      s.folder_artist_id = s.folder_artist ? isArtist.get(s.folder_artist) ?? null : null;
      // "Playboi Carti - Menage" by "joshbeast": the artist is in the title.
      // Not well formatted, whatever the tags say; matched as Carti's "Menage".
      const lr = leftOf(s.title);
      const tag = firstArtist(s.artist);
      const free = (a: string) => !tag || !isArtist.has(tag) || tag.toLowerCase() === a.toLowerCase();
      if (lr && isArtist.has(lr[0]) && free(lr[0])) {
        s.artist = lr[0]; s.title = lr[1]; s.formatted = false;
      } else if (lr && !isArtist.has(lr[0]) && isArtist.has(lr[1]) && free(lr[1])) {
        // The other way round: "Scream - Black Flag".
        s.artist = lr[1]; s.title = lr[0]; s.formatted = false;
      }
    }
    for (let i = 0; i < read.length; i += 200) {
      const batch = read.slice(i, i + 200);
      const { data, error } = await supabase.rpc("rpc_match_my_songs", {
        p_items: batch.map((s) => ({ artist: firstArtist(s.artist) ?? s.folder_artist ?? "", title: s.title ?? "" })), p_artist_id: null,
      });
      if (error) { batchErr.current = true; setNote(`Some songs couldn't be checked against the archive (${error.message}). Run the folder again in a minute.`); }
      if (!error) {
        const rows = (data as { track_id: string | null; title: string | null; artist_id: string | null }[]) ?? [];
        batch.forEach((s, j) => {
          const r = rows[j];
          if (s.sure || !(s.artist || s.folder_artist) || !r) return; // matched by its code already
          if (!s.artist && !r.artist_id) return;
          s.artist_id = r.artist_id;
          // No artist in the tags, but the folder's name is an artist on the site.
          if (!s.artist && r.artist_id) s.artist = s.folder_artist ?? null;
          if (r.track_id) { s.track_id = r.track_id; s.sure = tidyKey(r.title) === tidyKey(s.title); }
        });
      }
      setDone(Math.min(i + 200, read.length));
    }
    // Files that didn't match as they are get a few more tries, first exact
    // match wins: the title cleaned up (tracker markers, track numbers,
    // "(prod. ...)"), the file's name when it differs from the tag title
    // ("HOMICIDE55555 [V1]" vs "pbc HOMICIDE55555 8.29.23"), and both again
    // with the folder's artist (a K Suave song filed under Playboi Carti).
    const stem = (f: File) => f.name.replace(/\.[^.]+$/, "").replace(/_+/g, " ").replace(/\s{2,}/g, " ").trim();
    const tries: { s: Song; artist: string; title: string; byFolder: boolean }[] = [];
    for (const s of read) {
      if (s.sure) continue;
      // "K Suave - Perky97 [V1]", "4 RAWS - EsDeeKid ft. X": each side of the dash too.
      const sides = stem(s.file).split(/\s+[-–—]\s+/).filter((x) => x.length >= 2);
      const titles = [...new Set([matchTitle(s.title), matchTitle(stem(s.file)), ...(sides.length === 2 ? sides.map(matchTitle) : [])]
        .filter((t) => t.length >= 2))];
      const tagArtist = firstArtist(s.artist);
      const artists: [string, boolean][] = [];
      if (tagArtist) artists.push([tagArtist, false]);
      if (s.folder_artist && s.folder_artist.toLowerCase() !== (tagArtist ?? "").toLowerCase()) artists.push([s.folder_artist, true]);
      for (const [artist, byFolder] of artists) for (const title of titles) {
        if (!byFolder && title === s.title) continue; // already tried as it is
        tries.push({ s, artist, title, byFolder });
      }
    }
    for (let i = 0; i < tries.length; i += 300) {
      const batch = tries.slice(i, i + 300);
      const { data, error } = await supabase.rpc("rpc_match_my_songs", { p_items: batch.map((x) => ({ artist: x.artist, title: x.title })), p_artist_id: null });
      if (error) { batchErr.current = true; setNote(`Some songs couldn't be checked against the archive (${error.message}). Run the folder again in a minute.`); break; }
      const rows = (data as { track_id: string | null; title: string | null; artist_id: string | null }[]) ?? [];
      batch.forEach((x, j) => {
        const r = rows[j];
        if (x.s.sure || !r?.track_id || tidyKey(r.title) !== tidyKey(x.title)) return;
        x.s.track_id = r.track_id; x.s.artist_id = r.artist_id ?? x.s.artist_id; x.s.sure = true;
        if (!x.s.artist) x.s.artist = x.artist;
      });
    }

    // 3. Claude looks at the ones that didn't match cleanly (premium).
    const unsure = read.filter((s) => !s.sure && (s.title || s.file.name));
    if (premium && unsure.length) {
      step("claude", unsure.length);
      let looked = 0, stopped: string | null = null, skipped = 0, found = 0;
      const batches: Song[][] = [];
      for (let i = 0; i < unsure.length; i += 25) batches.push(unsure.slice(i, i + 25));
      await pool(batches, 3, async (b) => {
        if (stopped) return;
        const { data, error } = await supabase.functions.invoke("local-ai", {
          body: { items: b.map((s) => ({ ref: s.key, title: s.title ?? "", artist: s.artist ?? "", file_name: pathOf(s.file).split("/").slice(1).join("/") || s.file.name, length: s.duration })) },
        });
        if (error) {
          let msg = error.message, status = 0;
          try { const ctx = (error as { context?: Response }).context; status = ctx?.status ?? 0; const j = ctx ? await ctx.json() : null; if (j?.error) msg = j.error; } catch { /* keep */ }
          batchErr.current = true;
          if ([401, 403, 429].includes(status)) stopped = msg; else skipped += b.length;
        } else {
          type R = { ref: string; track_id: string | null; artist_id: string | null; confidence: string | null; why: string | null; clean: Clean };
          const byKey = new Map(((data as { results?: R[] } | null)?.results ?? []).map((r) => [r.ref, r]));
          for (const s of b) {
            const r = byKey.get(s.key);
            if (!r) continue;
            s.clean = r.clean; s.why = r.why;
            if (r.artist_id) s.artist_id = r.artist_id;
            if (r.track_id && (r.confidence === "high" || r.confidence === "medium")) {
              s.track_id = r.track_id; s.sure = true; s.guess = r.confidence === "medium"; found++;
            } else {
              s.track_id = null; s.sure = false;
            }
          }
        }
        looked += b.length;
        setDone(looked);
      });
      setClaudeNote([
        `Claude identified ${found} more`,
        skipped ? `${skipped} couldn't be checked this time` : null,
        stopped ? `stopped early: ${stopped}` : null,
      ].filter(Boolean).join("; ") + ".");
    }
    // Files Claude cleaned up (a proper artist and title from messy tags or a
    // file name) get one more look in the archive with the clean names, so
    // they're tidied with the archive's details, cover and code, not just
    // Claude's guess. Only exact title matches count.
    const cleaned = read.filter((s) => !s.sure && s.clean?.title && (s.clean.artist || s.artist));
    for (let i = 0; i < cleaned.length; i += 200) {
      const batch = cleaned.slice(i, i + 200);
      const { data, error } = await supabase.rpc("rpc_match_my_songs", {
        p_items: batch.map((s) => ({ artist: s.clean!.artist || firstArtist(s.artist) || "", title: cleanTitle(s) })), p_artist_id: null,
      });
      if (error) break;
      const rows = (data as { track_id: string | null; title: string | null; artist_id: string | null }[]) ?? [];
      batch.forEach((s, j) => {
        const r = rows[j];
        if (r?.track_id && tidyKey(r.title) === tidyKey(cleanTitle(s))) {
          s.track_id = r.track_id; s.artist_id = r.artist_id ?? s.artist_id; s.sure = true;
        }
      });
    }
    for (const s of read) if (!s.sure) s.track_id = null;

    // Versions the archive doesn't have, of songs it does ("We Did It Kid
    // [REF 2_15_24]" when it knows "We Did It Kid"): find the song, so the
    // file is filed under its era with its cover, keeping its own title.
    const loose = read.filter((s) => !s.track_id && !s.formatted).map((s) => {
      const title = s.clean?.title ? cleanTitle(s) : matchTitle(s.title);
      const artist = s.clean?.artist || firstArtist(s.artist);
      const base = title ? baseTitle(title) : "";
      return { s, artist, base, ok: !!artist && !!base && base.toLowerCase() !== (title ?? "").toLowerCase() };
    }).filter((x) => x.ok);
    for (let i = 0; i < loose.length; i += 200) {
      const batch = loose.slice(i, i + 200);
      const { data, error } = await supabase.rpc("rpc_match_my_songs", {
        p_items: batch.map((x) => ({ artist: x.artist, title: x.base })), p_artist_id: null,
      });
      if (error) break;
      const rows = (data as { track_id: string | null; title: string | null; artist_id: string | null }[]) ?? [];
      batch.forEach((x, j) => {
        const r = rows[j];
        if (r?.track_id && tidyKey(r.title) === tidyKey(x.base)) { x.s.base_id = r.track_id; x.s.artist_id = x.s.artist_id ?? r.artist_id; }
      });
    }

    // The archive's details for every matched song.
    const ids = [...new Set(read.flatMap((s) => [s.track_id, s.base_id]).filter((x): x is string => !!x))];
    for (let i = 0; i < ids.length; i += 200) {
      // artists!artist_id: songs also link to artists through "appears on",
      // so the main artist has to be named or the whole query fails.
      const { data, error } = await supabase.from("tracks")
        .select("id, title, album, release_date, leak_date, track_number, featured_artists, producers, length_sec, cover_url, release_status, parent_track_id, credited_as, artists!artist_id(name)")
        .in("id", ids.slice(i, i + 200));
      if (error) { batchErr.current = true; setNote(`Couldn't load the archive's details for your matched songs (${error.message}), so they're filed as they are. Try again in a minute.`); }
      type Row = Omit<Site, "artist" | "status" | "parent_album" | "parent_cover"> & { release_status: string | null; parent_track_id: string | null; artists: { name: string } | null };
      const rows = (data as Row[] | null) ?? [];
      const parents = [...new Set(rows.map((r) => r.parent_track_id).filter(Boolean))] as string[];
      const pm = new Map<string, { album: string | null; cover_url: string | null }>();
      if (parents.length) {
        const { data: pd } = await supabase.from("tracks").select("id, album, cover_url").in("id", parents);
        ((pd as { id: string; album: string | null; cover_url: string | null }[] | null) ?? []).forEach((p) => pm.set(p.id, p));
      }
      // The picture each song shows on the site: its own art, else the fans'
      // pick, else a photo of the artist (so every file gets a cover).
      const { data: cv } = await supabase.rpc("rpc_track_covers", { p_ids: rows.map((r) => r.id) });
      const covers = new Map(((cv as { id: string; url: string | null }[] | null) ?? []).map((c) => [c.id, c.url]));
      const photoOnly = new Set(((cv as { id: string; kind?: string | null }[] | null) ?? []).filter((c) => c.kind === "artist").map((c) => c.id));
      const { data: cd } = await supabase.from("track_codes").select("track_id, code").in("track_id", rows.map((r) => r.id));
      const codes = new Map(((cd as { track_id: string; code: string }[] | null) ?? []).map((c) => [c.track_id, c.code]));
      rows.forEach((r) => site.current.set(r.id, {
        ...r, artist: r.artists?.name ?? "", status: r.release_status,
        parent_album: r.parent_track_id ? pm.get(r.parent_track_id)?.album ?? null : null,
        parent_cover: r.parent_track_id ? pm.get(r.parent_track_id)?.cover_url ?? null : null,
        display_cover: covers.get(r.id) ?? null,
        cover_is_photo: photoOnly.has(r.id),
        code: codes.get(r.id) ?? null,
      }));
    }
    // Songs that aren't on the site get their artist's photo as the cover
    // (the same fallback the site's own songs use).
    const aids = [...new Set(read.filter((s) => !s.track_id).flatMap((s) => [s.artist_id, s.folder_artist_id]).filter((x): x is string => !!x))];
    for (let i = 0; i < aids.length; i += 200) {
      const { data } = await supabase.from("artists").select("id, image_url").in("id", aids.slice(i, i + 200));
      ((data as { id: string; image_url: string | null }[] | null) ?? []).forEach((a) => { if (a.image_url) photos.current.set(a.id, a.image_url); });
    }
    read.forEach((s) => { if (s.track_id) setLocalFile(s.track_id, s.file); });

    // 4. Well-formatted files help the archive (sent for review), unless
    // that's switched off.
    if (share) await helpArchive(read);

    // 5. What each file becomes.
    setSongs(read);
    const built = buildPlan(read);
    setPlan(built);
    setStage("ready");
    return built;
  }

  async function helpArchive(read: Song[]) {
    const formatted = read.filter((s) => s.formatted);
    // Files that aren't well formatted but Claude worked out (an artist that's
    // on the site, a clean title and version) and that the archive doesn't
    // have: suggested as new songs / versions too. They go to Import review,
    // which skips anything the archive already has.
    // Versions of a song the archive knows (found by its name) count too.
    const worked = read.filter((s) => !s.formatted && !s.track_id && s.artist_id && (s.clean?.title || (s.base_id && s.fromTags && s.title)));
    const extra = worked.map((s) => ({
      artist_id: s.artist_id, title: s.clean?.title ? cleanTitle(s) : s.title, status: s.clean?.status ?? null,
      featuring: s.clean?.featuring ?? null, producers: s.clean?.producers ?? null, length_sec: s.duration,
      notes: [s.clean ? "From a listener's file, identified by Claude." : "From a listener's file.", s.clean?.note].filter(Boolean).join(" "),
    }));
    if (formatted.length === 0 && extra.length === 0) { setSent({ details: 0, songs: 0, covers: 0, problem: null }); return; }
    step("archive", formatted.length);
    const gaps: Record<string, unknown>[] = [];
    const coverFor: Song[] = [];
    const news: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    for (const s of formatted) {
      const d = s.details;
      // Only songs matched for certain: a guess could be the wrong song.
      if (s.guess) continue;
      if (s.track_id) {
        const t = site.current.get(s.track_id);
        if (!t || seen.has(t.id) || !d) continue;
        seen.add(t.id);
        const g: Record<string, unknown> = { track_id: t.id };
        if (!t.album && d.album) g.album = d.album;
        if (!t.release_date && d.date) g.release_date = d.date;
        if (t.track_number == null && d.track) g.track_number = d.track;
        if (!t.featured_artists && d.featuring) g.featured_artists = d.featuring;
        if (!t.producers && d.producers) g.producers = d.producers;
        if (!t.length_sec && s.duration) g.length_sec = s.duration;
        if (!t.cover_url && d.hasCover) coverFor.push(s);
        if (Object.keys(g).length > 1 || (!t.cover_url && d.hasCover)) gaps.push(g);
      } else if (s.artist_id && s.title) {
        news.push({
          artist_id: s.artist_id, title: s.title, album: d?.album ?? s.album, release_date: d?.date ?? null,
          featuring: d?.featuring ?? null, producers: d?.producers ?? null, length_sec: s.duration,
        });
      }
    }
    news.push(...extra);
    let covers = 0, details = 0, added = 0, problem: string | null = null, n = 0;
    // Covers: shrunk here, uploaded, then sent as a link with the rest.
    await pool(coverFor, 4, async (s) => {
      const blob = await readCover(s.file);
      if (blob && user) {
        const path = `local/${user.id}/${crypto.randomUUID()}.jpg`;
        const { error } = await supabase.storage.from("covers").upload(path, blob, { contentType: "image/jpeg", upsert: false });
        const g = gaps.find((x) => x.track_id === s.track_id);
        if (!error && g) { g.cover_url = supabase.storage.from("covers").getPublicUrl(path).data.publicUrl; covers++; }
      }
      setDone(++n);
    });
    const real = gaps.filter((g) => Object.keys(g).length > 1);
    for (let i = 0; i < real.length && !problem; i += 100) {
      const { data, error } = await supabase.rpc("rpc_local_suggest_details", { p_items: real.slice(i, i + 100) });
      if (error) problem = error.message; else details += (data as { sent: number }).sent;
    }
    for (let i = 0; i < news.length && !problem; i += 200) {
      const { data, error } = await supabase.rpc("rpc_local_suggest_songs", { p_items: news.slice(i, i + 200) });
      if (error) problem = error.message; else added += (data as { suggested: number }).suggested;
    }
    setDone(formatted.length);
    runShared.current += details + added + covers;
    setSent({ details, songs: added, covers, problem });
  }

  function setFeatStyle(v: "Feat." | "feat." | "none") {
    setFeatStyleState(v);
    try { localStorage.setItem("local_feat_style", v); } catch { /* fine */ }
  }
  // Re-name everything when the style changes or a file is set to "as it was".
  useEffect(() => {
    if (songs.length) setPlan(buildPlan(songs));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [featStyle, asIs]);

  // "Not this song": one of Claude's guesses turned down. The file is planned
  // again as if it hadn't matched (its folder's artist, or Unsorted).
  function rejectGuess(key: string) {
    const next = songs.map((s) => (s.key === key ? { ...s, track_id: null, sure: false, guess: false } : s));
    setSongs(next);
    setPlan(buildPlan(next));
    setUndone((n) => n + 1);
  }
  function toggleAsIs(key: string) {
    setAsIs((prev) => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  }

  function buildPlan(read: Song[]): Out[] {
    const used = new Set<string>();
    const unique = (p: string) => {
      let q = p;
      for (let k = 2; used.has(q.toLowerCase()); k++) q = p.replace(/(\.[^./]+)?$/, (e) => ` (${k})${e}`);
      used.add(q.toLowerCase());
      return q;
    };
    const place = (artist: string, album: string, title: string, file: File) =>
      unique(`${safeName(artist)}/${safeName(album)}/${safeName(`${artist} - ${title}`)}${ext(file.name)}`);
    const out = read.map((s): Out => {
      // Chosen in the full list: copied exactly as it was, in its old folders.
      if (asIs.has(s.key)) {
        const rel = pathOf(s.file).split("/").slice(1).join("/") || s.file.name;
        return { song: s, path: unique(`Kept as it was/${rel.split("/").map((x) => safeName(x)).join("/")}`), tags: null, coverUrl: null, kind: "asis" };
      }
      const t = s.track_id ? site.current.get(s.track_id) : undefined;
      if (s.formatted && !t) {
        // Not on the site but well tagged: kept exactly as it is, just filed.
        const artist = firstArtist(s.artist) || "Unknown Artist";
        const album = s.album || "Singles";
        return { song: s, path: place(artist, album, s.title!, s.file), tags: null, coverUrl: null, kind: "kept" };
      }
      if (t) {
        // "Title [Version] (Feat. X)": the version tag is already part of the
        // title here; features added in the chosen style.
        const feat = t.featured_artists && featStyle !== "none" && !/\b(feat|ft)\b/i.test(t.title) ? ` (${featStyle} ${t.featured_artists})` : "";
        const date = t.release_date ?? t.leak_date;
        const year = date?.slice(0, 4) ?? null;
        const unreleased = t.status && t.status !== "released";
        // The era is the album; unreleased songs with no era go under
        // "Unreleased <year>" (or plain "Unreleased" with no date).
        const album = t.album || t.parent_album || (unreleased ? (year ? `Unreleased ${year}` : "Unreleased") : "Singles");
        const title = t.title + feat;
        // Songs released under another of their names keep that name.
        const artist = t.credited_as || t.artist;
        return {
          // A picture already in the file stays (3 Dec: only the archive's own
          // art or a stand-in would replace it, and those aren't better).
          song: s, path: place(t.artist, album, title, s.file), kind: "tidied", coverUrl: t.display_cover ?? t.cover_url ?? t.parent_cover, ownCover: !!s.details?.hasCover,
          realArt: !!(t.cover_url || t.parent_cover || (t.display_cover && !t.cover_is_photo)),
          tags: { title, artist, album, albumArtist: t.artist, track: t.track_number ? String(t.track_number) : null, year, code: t.code ?? null },
        };
      }
      const b = s.base_id ? site.current.get(s.base_id) : undefined;
      if (b) {
        // A version the archive doesn't have: its own title, the song's era,
        // artist and cover (no code: that belongs to the song, not this file).
        const own = s.clean?.title ? cleanTitle(s) : s.title!;
        const feat = s.clean?.featuring && featStyle !== "none" && !/\b(feat|ft)\b/i.test(own) ? ` (${featStyle} ${s.clean.featuring})` : "";
        const unreleased = b.status && b.status !== "released";
        const album = b.album || b.parent_album || (unreleased ? "Unreleased" : "Singles");
        const title = own + feat;
        return {
          song: s, path: place(b.artist, album, title, s.file), kind: "tidied", coverUrl: b.display_cover ?? b.cover_url ?? b.parent_cover, ownCover: !!s.details?.hasCover,
          realArt: !!(b.cover_url || b.parent_cover || (b.display_cover && !b.cover_is_photo)),
          tags: { title, artist: b.credited_as || b.artist, album, albumArtist: b.artist, track: null, year: null },
        };
      }
      const c = s.clean;
      if (c?.title && (c.artist || s.artist)) {
        const artist = c.artist || firstArtist(s.artist)!;
        const title = c.version && !c.title.toLowerCase().includes(c.version.toLowerCase()) ? `${c.title} [${c.version}]` : c.title;
        const album = c.status === "released" ? "Singles" : "Unreleased";
        return { song: s, path: place(artist, album, title, s.file), kind: "claude", coverUrl: (s.artist_id && photos.current.get(s.artist_id)) || null, ownCover: !!s.details?.hasCover,
          tags: { title: c.featuring && featStyle !== "none" && !/\b(feat|ft)\b\.?/i.test(title) ? `${title} (${featStyle} ${c.featuring})` : title, artist, album, albumArtist: artist, track: null, year: null } };
      }
      // Not found anywhere, but it sits in an artist's folder: filed under
      // that artist as "Unreleased" with a tidied title and the artist's
      // photo, instead of being left as it was.
      const named = matchTitle(s.title) || matchTitle(s.file.name.replace(/\.[^.]+$/, "").replace(/_+/g, " "));
      if (s.folder_artist && named && !s.formatted) {
        const artist = s.folder_artist;
        return { song: s, path: place(artist, "Unreleased", named, s.file), kind: "claude", byFolder: true,
          coverUrl: (s.folder_artist_id && photos.current.get(s.folder_artist_id)) || null, ownCover: !!s.details?.hasCover,
          tags: { title: named, artist, album: "Unreleased", albumArtist: artist, track: null, year: null } };
      }
      return { song: s, path: unique(`Unsorted/${safeName(s.file.name.replace(/\.[^.]+$/, ""))}${ext(s.file.name)}`), tags: null, coverUrl: null, kind: "unsorted" };
    });
    // Era art: in an "Unreleased <year>" folder, songs with no art of their
    // own share the one cover most of that year's songs have, instead of
    // each getting a different fallback picture.
    const groups = new Map<string, Out[]>();
    for (const o of out) {
      if (o.kind !== "tidied" || !o.tags?.album || !/^Unreleased \d{4}$/.test(o.tags.album)) continue;
      const k = `${o.tags.albumArtist ?? o.tags.artist}|${o.tags.album}`.toLowerCase();
      groups.set(k, [...(groups.get(k) ?? []), o]);
    }
    for (const list of groups.values()) {
      const own = (o: Out) => (o.song.track_id ? site.current.get(o.song.track_id)?.cover_url : null) ?? null;
      const tally = new Map<string, number>();
      for (const o of list) { const c = own(o); if (c) tally.set(c, (tally.get(c) ?? 0) + 1); }
      const era = [...tally.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      if (!era) continue;
      for (const o of list) if (!own(o) && o.coverUrl) o.coverUrl = era;
    }
    return out;
  }

  // --------------------------------------------------------------- saving

  async function coverBytes(url: string | null, cache: Map<string, NewTags["cover"]>, standIn = false): Promise<NewTags["cover"]> {
    if (!url) return null;
    if (standIn) {
      const c = await coverBytes(url, cache);
      return c ? { ...c, data: markStandIn(c.data) } : null;
    }
    if (cache.has(url)) return cache.get(url)!;
    try {
      const res = await fetch(`/api/img?u=${encodeURIComponent(url)}`);
      if (!res.ok) throw new Error();
      const raw = await res.blob();
      // Always a clean JPEG; a picture that won't decode isn't used at all.
      const c = await squareJpeg(raw);
      if (!c) throw new Error();
      cache.set(url, c);
      return c;
    } catch { cache.set(url, null); return null; }
  }
  async function blobFor(o: Out, cache: Map<string, NewTags["cover"]>): Promise<Blob> {
    if (!o.tags && o.code && canTag(o.song.file.name)) return withCode(o.song.file, o.code);
    if (!o.tags || !canTag(o.song.file.name)) return o.song.file;
    // Every tidied song gets a cover (3 Dec): the archive's art (or the
    // artist's photo); if there's none or it won't download, and the file
    // has no usable picture of its own, a plain card with its title and artist.
    // The picture is always written out fresh (3 Dec: relying on the writer to
    // carry an old picture across lost covers it couldn't read). A picture
    // already in the file comes first if asked (read and re-saved as a clean
    // JPEG), then the archive's, then the file's own anyway, then a made one.
    const own = async (): Promise<NewTags["cover"]> => {
      if (!o.song.details?.hasCover) return null;
      try {
        const b = await readCover(o.song.file);
        return b ? { mime: "image/jpeg", data: new Uint8Array(await b.arrayBuffer()) } : null;
      } catch { return null; }
    };
    let cover: NewTags["cover"] = o.ownCover ? await own() : null;
    if (!cover) cover = (await coverBytes(o.coverUrl, cache, !o.realArt)) ?? null;
    if (!cover && !o.ownCover) cover = await own();
    if (!cover) cover = await madeCover(o.tags.title, o.tags.artist);
    return tidiedCopy(o.song.file, { ...o.tags, cover });
  }
  function changesCsv(list: Out[] = plan) {
    const q = (v: string | null | undefined) => `"${(v ?? "").replace(/"/g, '""')}"`;
    const what = { tidied: "details from the archive", kept: "not on the site, well tagged: kept its own details", claude: "not on the site: tidied by Claude", unsorted: "couldn't be identified: kept as it was", asis: "you chose to keep it as it was" };
    return new Blob([["original file,new file,what happened,title,artist,album",
      ...list.map((o) => [pathOf(o.song.file).replace(/^watched\//, ""), o.path.split("/").pop() || o.path, o.byFolder ? "not on the site: named from its artist folder" : what[o.kind], o.tags?.title ?? o.song.title, o.tags?.artist ?? o.song.artist, o.tags?.album ?? o.song.album].map(q).join(","))].join("\n")], { type: "text/csv" });
  }

  // Straight into a folder the person picks (no zip to build or unzip).
  async function saveFolder() {
    if (!premium || plan.length === 0) return;
    const out = await pickFolder();
    if (!out) return; // cancelled
    step("saving", plan.length);
    setFinishing(false);
    const cache = new Map<string, NewTags["cover"]>();
    let failed = 0;
    try {
      let n = 0;
      await pool(plan, 4, async (o) => {
        try { await out.add(`Static-Cuts/${o.path}`, await blobFor(o, cache)); } catch { failed++; }
        setDone(++n);
      });
      await out.add("Static-Cuts/Static-Cuts changes.csv", changesCsv());
      setSaved(`Saved ${plan.length - failed} songs into a "Static-Cuts" folder${failed ? ` (${failed} couldn't be read and were left out)` : ""}. Add that folder in Spotify: Settings → Your Library → Show Local Files → Add a source.`);
    } catch (e) {
      setSaved(`Saving stopped: ${String((e as Error)?.message ?? e)}. Your original files are fine; try again.`);
    }
    setStage("saved");
  }

  // ------------------------------------------------------- desktop app
  // In the Static-Cuts desktop app: new songs in the watched folder are read,
  // matched and tidied like a dropped folder, then written straight into the
  // library folder (no review step; every batch also gets a changes list).
  // Premium only, like saving. The Android app does the same (kind
  // "android"): no tray or start-up there, and it has its own updates.
  const [desk, setDesk] = useState(false);
  const [kind, setKind] = useState<"windows" | "android" | null>(null);
  useEffect(() => { const k = autoKind(); setKind(k); setDesk(k !== null); }, []);
  const onPhone = kind === "android";
  const [folders, setFolders] = useState<Folders | null>(null);
  // Phone app: fix songs where they are, or make tidy copies (owner, 2 Dec).
  // "Fix them where they are": the Android app, and the Windows app since 3 Dec.
  const replaceMode = folders?.mode === "replace";
  // One way of working (3 Dec): songs are fixed where they are, so Spotify
  // shows one tidy copy of each. Only older desktop apps still make copies.
  useEffect(() => {
    if (folders && folders.mode !== "replace" && inPlace.can()) inPlace.setMode("replace").then(setFolders).catch(() => {});
  }, [folders]);
  const deskReady = !!folders?.watch && (replaceMode || !!folders?.library);
  const [deskErr, setDeskErr] = useState<string | null>(null);
  const queue = useRef<string[]>([]);
  // This run's songs (for the phone's progress notification): how many were
  // queued in all, and how many batches have finished.
  const runTotal = useRef(0);
  const runDone = useRef(0);
  // One run, however many batches of 200 (3 Dec: the count said 9,100 for a
  // 2,984-song folder, and each batch looked like the end): every song counted
  // once, songs fixed this run (renamed, so the watcher sees them as "new")
  // not queued again, and the totals for the one message at the end.
  const runSeen = useRef(new Set<string>());
  const fixedRels = useRef(new Set<string>());
  const runPlan = useRef<Out[]>([]);
  const runFixed = useRef(0);
  const runFailed = useRef(0);
  const runSkipped = useRef(0);
  const runFull = useRef(false); // Go (the whole folder) rather than new songs arriving
  const runShared = useRef(0);  // details, songs and covers sent to the archive this run
  // The one progress bar (3 Dec: "link the folder, press go, it tells you when it's done").
  const [prog, setProg] = useState<{ done: number; total: number } | null>(null);
  // The finished run: when, and how many of each (shown as the Summary card).
  const [lastRun, setLastRun] = useState<{ when: string; rows: [string, number][] } | null>(null);
  // Every song a run changed, for "See what changed" (the whole run, not just the last batch).
  const runChanges = useRef<{ from: string; to: string; what: string }[]>([]);
  const [changes, setChanges] = useState<{ from: string; to: string; what: string }[]>([]);
  const [showAllChanges, setShowAllChanges] = useState(false);
  const [showChanges, setShowChanges] = useState(false);
  const runSame = useRef(0);    // fixing: already had everything
  const runMissing = useRef(0); // fixing: not on the site, left as it was
  const runUnchecked = useRef(0); // fixing: couldn't be checked (connection), tried again next run
  // Something failed while checking this batch against the archive (3 Dec
  // test: a moment's lost connection made songs look "not on Static-Cuts"
  // and they were never looked at again).
  const batchErr = useRef(false);
  // A file that already says exactly what the archive would write (title,
  // artist, album, year, track, code, a cover and a tidy name) is left alone.
  function complete(o: Out, rel: string, name: string) {
    const s = o.song, t = o.tags;
    if (!t || !s.fromTags) return false;
    if (!s.details?.hasCover && !(s.details?.standInCover && !o.realArt)) return false;
    const eq = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim() === (b ?? "").trim();
    const num = (x: string | null | undefined) => (x ?? "").match(/\d+/)?.[0]?.replace(/^0+/, "") ?? "";
    return eq(s.title, t.title) && eq(s.artist, t.artist) && eq(s.album, t.album)
      && (!t.year || (s.year ?? "").slice(0, 4) === t.year)
      && (!t.track || num(s.track) === num(t.track))
      && (!t.code || s.code === t.code)
      && rel.split("/").pop() === name;
  }
  function enqueue(rels: string[]) {
    const fresh = rels.filter((r) => !runSeen.current.has(r) && !fixedRels.current.has(r));
    fresh.forEach((r) => runSeen.current.add(r));
    queue.current.push(...fresh);
    runTotal.current = runSeen.current.size;
    setQueued(queue.current.length);
    return fresh.length;
  }
  const [queued, setQueued] = useState(0);
  const [tick, setTick] = useState(0); // bumped after each batch so the next one starts
  const working = useRef(false);
  const [autostart, setAutostart] = useState(false);
  const [update, setUpdate] = useState<string | null>(null);
  const [appVer, setAppVer] = useState<string | null>(null);
  const [updMsg, setUpdMsg] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  async function checkForUpdate() {
    setChecking(true); setUpdMsg(null);
    try {
      const v = await desktop.checkUpdate();
      if (v) setUpdate(v); else setUpdMsg("You're on the newest version.");
    } catch (e) { setUpdMsg((e as Error).message); }
    setChecking(false);
  }
  useEffect(() => {
    if (!desk) return;
    desktop.appVersion().then(setAppVer);
    desktop.folders().then(setFolders).catch((e) => setDeskErr(String(e)));
    if (autoKind() === "android") return;
    desktop.autostart().then(setAutostart).catch(() => {});
    desktop.updateReady().then(setUpdate);
    let off: (() => void) | undefined;
    desktop.onUpdateReady((v) => setUpdate(v)).then((f) => { off = f; }).catch(() => {});
    return () => off?.();
  }, [desk]);
  useEffect(() => {
    if (!desk) return;
    let off: (() => void) | undefined;
    desktop.onNewFiles((rels) => { enqueue(rels); }).then((f) => { off = f; });
    return () => off?.();
  }, [desk]);
  async function chooseFolder(which: "watch" | "library") {
    try { setFolders(await desktop.choose(which)); setDeskErr(null); } catch (e) { setDeskErr(String(e)); }
  }
  // "Tidy what's already in the folder": everything in the watched folder
  // (and its sub-folders). Songs tidied before are skipped unless `again`.
  const again = useRef(false);
  const [deskMsg, setDeskMsg] = useState<string | null>(null);
  async function tidyExisting(redo = false) {
    setDeskErr(null);
    setDeskMsg("Looking through the folder…");
    try {
      const rels = await desktop.list();
      if (rels.length === 0) {
        setDeskMsg(`No music files in ${folders?.watch ?? "the folder"} or its sub-folders (MP3, FLAC, M4A, WAV, OGG…).`);
        return;
      }
      again.current = redo;
      runFull.current = true;
      openRun(true);
      setDeskMsg(`Found ${rels.length.toLocaleString("en-GB")} song${rels.length === 1 ? "" : "s"}${redo ? "" : ". Skipping any tidied before"}…`);
      enqueue(rels);
    } catch (e) { setDeskErr(String(e)); setDeskMsg(null); }
  }
  async function autoTidy() {
    working.current = true;
    const title = replaceMode ? "Fixing your songs" : "Tidying your songs";
    phoneWork.start(title, runDone.current, runTotal.current);
    setProg({ done: runDone.current, total: runTotal.current });
    try {
      // Batch after batch until nothing's waiting (songs that arrive
      // meanwhile join in), so it's one job with one ending.
      do {
        const before = queue.current.length;
        await tidyBatch();
        runDone.current += Math.max(0, before - queue.current.length);
        phoneWork.progress(title, runDone.current, runTotal.current);
        setProg({ done: runDone.current, total: runTotal.current });
        // Keep the summary line current, including batches with nothing to change.
        if (queue.current.length > 0) carryOn(replaceMode ? "Fixed" : "Tidied", runDone.current);
      } while (queue.current.length > 0);
    } catch (e) {
      // Whatever went wrong, the watcher carries on with the next songs.
      setDeskErr(`A batch stopped: ${String((e as Error)?.message ?? e)}. Your originals are fine; those songs are tried again next time they change, or with "Tidy what's already in the folder".`);
      setStage("idle");
    } finally {
      working.current = false;
      setQueued(queue.current.length);
      if (queue.current.length === 0) {
        // All done: the phone can sleep again, and the next run starts fresh.
        // Only a whole-folder run (Go) counts as finishing the folder: new
        // songs done on their own mustn't forget an unfinished Go (3 Dec).
        if (runFull.current) openRun(false);
        setProg(null);
        phoneWork.stop();
        runTotal.current = 0;
        runDone.current = 0;
        runSeen.current = new Set();
        runPlan.current = [];
        runFixed.current = 0;
        runFailed.current = 0;
        runSkipped.current = 0;
        runSame.current = 0;
        runMissing.current = 0;
        runUnchecked.current = 0;
        runShared.current = 0;
        runChanges.current = [];
        runFull.current = false;
      }
      setTick((t) => t + 1);
    }
  }
  // A run that hasn't finished is remembered, so if the phone stops the page
  // part way (screen off, app closed), it carries on by itself next time the
  // page is open. Songs already done are skipped, so nothing is done twice.
  const RUN_KEY = "local_run_open";
  function openRun(on: boolean) {
    try { if (on) localStorage.setItem(RUN_KEY, "1"); else localStorage.removeItem(RUN_KEY); } catch { /* fine */ }
  }
  useEffect(() => {
    const carryOnIfStopped = () => {
      let open = false;
      try { open = localStorage.getItem(RUN_KEY) === "1"; } catch { /* fine */ }
      // Not while a Go is already running; if only new songs are being done,
      // the rest of the folder joins in (songs are never queued twice).
      if (!open || runFull.current || !desk || !deskReady || !premium || !user) return;
      if (document.visibilityState !== "visible") return;
      setDeskMsg("It stopped part way last time; carrying on where it left off…");
      tidyExisting(false);
    };
    carryOnIfStopped();
    document.addEventListener("visibilitychange", carryOnIfStopped);
    return () => document.removeEventListener("visibilitychange", carryOnIfStopped);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desk, deskReady, premium, user]);
  // Between batches: how far the whole run has got.
  function carryOn(verb: string, checked: number) {
    setDeskMsg(`${checked.toLocaleString("en-GB")} of ${runTotal.current.toLocaleString("en-GB")} checked: ${summary(verb)}. Carrying on…`);
  }
  // The phone's notification follows the batch as it goes.
  useEffect(() => {
    if (working.current && runTotal.current > 0 && stage === "saving")
      setProg({ done: Math.min(runTotal.current, runDone.current + done), total: runTotal.current });
    if (working.current && runTotal.current > 0 && (stage === "saving" || stage === "reading" || stage === "matching"))
      phoneWork.progress(replaceMode ? "Fixing your songs" : "Tidying your songs",
        Math.min(runTotal.current, runDone.current + (stage === "saving" ? done : 0)), runTotal.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, done]);
  async function tidyBatch() {
    const rels = [...new Set(queue.current.splice(0, 200))];
    setQueued(queue.current.length);
    const already = again.current ? new Set<string>() : doneSet(replaceMode);
    const files: File[] = [];
    const keys: string[] = [];
    let skipped = 0;
    for (const rel of rels) {
      try {
        const f = await desktop.file(rel);
        const k = `${rel}|${f.size}`;
        if (already.has(k)) { skipped++; continue; }
        dropPaths.set(f, `watched/${rel}`);
        files.push(f);
        keys.push(k);
      } catch { /* moved, deleted or still locked: picked up again if it changes */ }
    }
    runSkipped.current += skipped;
    if (queue.current.length === 0) again.current = false;
    if (files.length === 0) {
      if (queue.current.length > 0) return; // more batches to come
      if (runFixed.current + runFailed.current + runSame.current + runMissing.current + runUnchecked.current + runSkipped.current > 0) { finish(); return; }
      {
        setDeskMsg("Those files couldn't be read (moved, deleted or still in use).");
      }
      return;
    }
    const p = await run(files);
    // Couldn't start (shouldn't happen mid-run): put them back for the next go.
    if (!p) { queue.current.unshift(...rels); setQueued(queue.current.length); throw new Error("the page was busy"); }
    if (p && replaceMode) {
      // Fixed where they are: each tidied file replaces its original.
      const cache = new Map<string, NewTags["cover"]>();
      let failed = 0, n = 0, fixed = 0;
      const doneKeys: string[] = [];
      step("saving", p.length);
      await pool(p, 2, async (o) => {
        try {
          const rel = (dropPaths.get(o.song.file) ?? "").replace(/^watched\//, "");
          if (!rel) return;
          const name = o.path.split("/").pop() || o.song.file.name;
          // Not on the site (or kept as it was by choice): left alone, and
          // looked at again next run in case the archive has it by then.
          if (!o.tags) {
            // Every song gets a cover (3 Dec): one left as it was but with no
            // picture gets just a cover added (its own details are kept).
            const s0 = o.song;
            if (!s0.details?.hasCover && !s0.details?.standInCover && canTag(s0.file.name)) {
              const keepName = rel.split("/").pop() || s0.file.name;
              const title = s0.title || s0.file.name.replace(/\.[^.]+$/, "");
              const photo = s0.artist_id ? photos.current.get(s0.artist_id) ?? null : null;
              const cover = (await coverBytes(photo, cache, true)) ?? await madeCover(title, s0.artist);
              const now = await inPlace.replace(rel, keepName, await tidiedCopy(s0.file, {
                title, artist: s0.artist ?? "", album: s0.album ?? null, albumArtist: null,
                track: s0.track ?? null, year: s0.year?.slice(0, 4) ?? null, code: s0.code ?? null, cover }));
              if (!batchErr.current) { doneKeys.push(`${now.rel}|${now.size}`); markDone([`${now.rel}|${now.size}`], true); }
              if (runChanges.current.length < 5000) runChanges.current.push({ from: keepName, to: `${title}${s0.artist ? ` · ${s0.artist}` : ""}`, what: "Cover added (not on Static-Cuts yet)" });
              fixedRels.current.add(now.rel);
            } else if ((s0.details?.hasCover || s0.details?.standInCover) && !batchErr.current) doneKeys.push(`${rel}|${s0.file.size}`);
            if (batchErr.current) runUnchecked.current++; else runMissing.current++;
            return;
          }
          // Already has everything the archive would write: left alone.
          if (complete(o, rel, name)) { runSame.current++; doneKeys.push(`${rel}|${o.song.file.size}`); return; }
          const now = await inPlace.replace(rel, name, await blobFor(o, cache));
          fixed++;
          if (runChanges.current.length < 5000) runChanges.current.push({
            from: rel.split("/").pop() || rel, to: `${o.tags.title} · ${o.tags.artist}`,
            what: o.kind === "claude" ? "Identified by Claude" : o.song.track_id ? "Details and cover from Static-Cuts" : "Tidied" });
          doneKeys.push(`${now.rel}|${now.size}`);
          // Straight away, so the folder watcher doesn't send the fixed file back.
          markDone([`${now.rel}|${now.size}`], true);
          fixedRels.current.add(now.rel);
        } catch { failed++; } finally { setDone(++n); }
      });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      try { await inPlace.writeWatch(`Static-Cuts changes/${stamp}.csv`, changesCsv(p)); } catch { /* the songs are fixed either way */ }
      markDone(doneKeys, true);
      runFixed.current += fixed;
      runFailed.current += failed;
      runPlan.current.push(...p);
      if (queue.current.length > 0) { carryOn("Fixed", runDone.current + rels.length); return; }
      finish();
      return;
    }
    if (p) {
      const out = new LibraryWriter();
      const cache = new Map<string, NewTags["cover"]>();
      let failed = 0;
      let n = 0;
      step("saving", p.length);
      await pool(p, 4, async (o) => {
        try { await out.add(`Static-Cuts/${o.path}`, await blobFor(o, cache)); } catch { failed++; }
        setDone(++n);
      });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      try { await out.add(`Static-Cuts/Static-Cuts changes/${stamp}.csv`, changesCsv(p)); } catch { /* the songs are saved either way */ }
      markDone(keys);
      runFixed.current += p.length - failed;
      runFailed.current += failed;
      runPlan.current.push(...p);
      if (queue.current.length > 0) { carryOn("Tidied", runDone.current + rels.length); return; }
      finish();
    }
  }
  // What a run did, in one line.
  function summary(verb: string) {
    const f = (n: number) => n.toLocaleString("en-GB");
    const ok = runSame.current + runSkipped.current;
    return [
      `${verb.toLowerCase()} ${f(runFixed.current)}`,
      ok ? `${f(ok)} already had everything` : null,
      runMissing.current ? `${f(runMissing.current)} not on Static-Cuts yet (kept their own details)` : null,
      runUnchecked.current ? `${f(runUnchecked.current)} couldn't be checked (connection trouble): press Go again to finish them` : null,
      runFailed.current ? `${f(runFailed.current)} couldn't be saved` : null,
      runShared.current ? `${f(runShared.current)} details sent to improve Static-Cuts` : null,
    ].filter(Boolean).join(", ");
  }
  // The end of a run: one message, one notification, the whole run's tiles.
  function finish() {
    if (runFull.current) openRun(false);
    const fixed = runFixed.current, failed = runFailed.current;
    desktop.tidied(fixed, failed);
    const when = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    const all = summary(replaceMode ? "Fixed" : "Tidied");
    const line = `${when}: ${all.charAt(0).toUpperCase()}${all.slice(1)}`;
    if (runPlan.current.length) setPlan(runPlan.current);
    setSaved(replaceMode
      ? `${line}. What changed is listed in the "Static-Cuts changes" folder.`
      : `${line}. They're in the "Static-Cuts" folder inside your library folder.`);
    setDeskMsg(null);
    const rows: [string, number][] = [
      [replaceMode ? "Fixed" : "Tidied", fixed],
      ["Already had everything", runSame.current + runSkipped.current],
      ["Not on Static-Cuts yet", runMissing.current],
      ["Couldn't be checked (press Go again)", runUnchecked.current],
      ["Couldn't be saved", failed],
      ["Details sent to improve Static-Cuts", runShared.current],
    ];
    setLastRun({ when, rows: rows.filter(([k, n], i) => i === 0 || n > 0 || k.startsWith("Already")) });
    setChanges(runChanges.current.slice());
    setShowChanges(false);
    setShowAllChanges(false);
    setStage("saved");
  }
  useEffect(() => {
    if (desk && queued > 0 && !busy && premium && user && deskReady && !working.current) autoTidy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desk, queued, tick, busy, premium, user, folders]);

  async function saveZip() {
    if (!premium || plan.length === 0) return;
    const date = new Date().toISOString().slice(0, 10);
    const out = await pickZipFile(`Static-Cuts ${date}.zip`);
    if (out === null) return; // cancelled
    step("saving", plan.length);
    setFinishing(false);
    const cache = new Map<string, NewTags["cover"]>();
    let failed = 0;
    try {
      if (out === "unsupported") {
        // Browsers that can't save straight to disk: built in memory.
        const entries: { path: string; blob: Blob }[] = [];
        for (let i = 0; i < plan.length; i++) {
          try { entries.push({ path: `Static-Cuts/${plan[i].path}`, blob: await blobFor(plan[i], cache) }); } catch { failed++; }
          setDone(i + 1);
        }
        entries.push({ path: "Static-Cuts/Static-Cuts changes.csv", blob: changesCsv() });
        const zip = await makeZip(entries);
        const a = document.createElement("a");
        a.href = URL.createObjectURL(zip); a.download = `Static-Cuts ${date}.zip`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      } else {
        const zip = new ZipToDisk(out);
        for (let i = 0; i < plan.length; i++) {
          try { await zip.add(`Static-Cuts/${plan[i].path}`, await blobFor(plan[i], cache)); } catch { failed++; }
          setDone(i + 1);
        }
        await zip.add("Static-Cuts/Static-Cuts changes.csv", changesCsv());
        setFinishing(true);
        await zip.finish();
      }
      setSaved(`Saved ${plan.length - failed} songs${failed ? ` (${failed} couldn't be read and were left out)` : ""}. Unzip it, then add the "Static-Cuts" folder in Spotify: Settings → Your Library → Show Local Files → Add a source.`);
    } catch (e) {
      setSaved(`Saving stopped: ${String((e as Error)?.message ?? e)}. Your original files are fine; try again.`);
    }
    setStage("saved");
  }

  async function collectAll() {
    const ids = [...new Set(songs.filter((s) => s.track_id).map((s) => s.track_id!))];
    if (!ids.length) return;
    const { error } = await supabase.rpc("rpc_collect_many", { p_track_ids: ids });
    setCollected(error ? error.message : `Added ${ids.length} songs to your collection.`);
  }

  // ----------------------------------------------------------------- page

  if (isAdmin) return <AdminModePage title="Local Cuts" />;

  const count = (k: Out["kind"]) => plan.filter((o) => o.kind === k).length;
  const guesses = plan.filter((o) => o.song.guess);
  const unsorted = plan.filter((o) => o.kind === "unsorted");
  const untaggable = plan.filter((o) => o.tags && !canTag(o.song.file.name)).length;
  const size = plan.reduce((t, o) => t + o.song.file.size, 0);
  const label: Record<Stage, string> = {
    idle: "", reading: "Reading your files", matching: "Matching them to the archive", claude: "Claude is looking at the unsure ones",
    archive: "Sharing what your files know with the archive", ready: "", saving: "Writing your zip", saved: "",
  };

  const ORDER: Stage[] = ["reading", "matching", "claude", "archive"];
  const STEPS: [Stage, string, string, string][] = [
    ["reading", "Read", "Reading files", "Each file's title, artist, album and art, read on your computer."],
    ["matching", "Match", "Matching to the archive", "Finding each file's song on Static-Cuts."],
    ["claude", "Check", "Claude checking the unsure ones", "A closer look at files that didn't match cleanly."],
    ["archive", "Share", "Helping the archive", share ? "What your well-tagged files know, sent for review." : "Switched off: nothing is sent."],
  ];
  const at = ORDER.indexOf(stage);
  const pct = total ? Math.round((done / total) * 100) : 0;
  const preview = plan.filter((o) => (o.kind === "tidied" || o.kind === "claude") && o.tags).slice(0, 6);
  const fileName = (o: Out) => o.song.file.webkitRelativePath?.split("/").pop() || o.song.file.name;
  const newName = (o: Out) => o.path.split("/").pop() ?? o.path;
  const styles: ["Feat." | "feat." | "none", string][] = [
    ["Feat.", "Shoota [Extended] (Feat. Lil Uzi Vert)"],
    ["feat.", "Shoota [Extended] (feat. Lil Uzi Vert)"],
    ["none", "Shoota [Extended]"],
  ];
  const results = (stage === "ready" || stage === "saved") && plan.length > 0;
  const goBlock = (
    <>
      <button className="lc2-go" disabled={!deskReady || busy} onClick={() => { setLastRun(null); tidyExisting(false); }}>
        <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M6 4l14 8-14 8z" fill="currentColor" /></svg>Go//
      </button>
      {!lastRun && <p className="lc2-cap">Gives every song the right title, artist, album, cover and file name from Static-Cuts. Songs that already have everything are left alone, and new songs are done automatically.</p>}
    </>
  );

  return (
    <div className="wrap lc-page">
      <h1 className="detail-name page-title lc-title">Local Cuts</h1>
      <p className="lc-lead">
        {desk ? "Fix the songs in your Spotify local files."
          : busy ? "Working through your folder." : results ? "Your folder has been read, matched and tidied. Here's how it went."
          : "Drop in your own music folder and get back a tidy copy, ready for Spotify Local Files."}
      </p>
      {!(desk && user) && <div className="lc-promise"><span className="lc-sl" style={{ color: "#22C55E" }}>//</span> Your music is never uploaded. Originals never touched.</div>}
      {!desk && (
        <div className="lc-promise"><span className="lc-sl" style={{ color: "#22D3EE" }}>//</span> Want it automatic? The <Link className="text-link" href="/desktop">desktop app</Link> tidies new songs as they land (Windows, premium).</div>
      )}

      {desk && user && (
        <div className="lc-desk lc2">
          {update && (
            <div className="lc-desk-update">
              <span>Version {update} of the app is ready.</span>
              <button className="lc-second" disabled={busy} onClick={() => desktop.installUpdate().catch((e) => setDeskErr(String(e)))}>Restart to update</button>
            </div>
          )}
          {premium && !folders?.watch ? (
            <div className="lc2-empty">
              <FolderIcon big />
              <b>No folder chosen yet</b>
              <p>Pick the folder Spotify uses for your local files.</p>
              <button className="lc2-btn lc2-accent" disabled={busy} onClick={() => chooseFolder("watch")}><FolderIcon /> Choose folder</button>
            </div>
          ) : premium && (
            <>
              <div className={`lc2-chip ${prog ? "is-run" : lastRun ? "is-done" : ""}`}>
                <i aria-hidden="true" />{prog ? "Running" : lastRun ? "Done" : deskReady ? "Ready" : "Getting ready"}
              </div>
              <div className="lc2-folder">
                <div className="lc2-label">Your music folder//</div>
                <div className="lc2-path-row">
                  <div className="lc2-path"><FolderIcon /><span>{folders?.watch}</span></div>
                  <button className="lc2-btn" disabled={busy || !!prog} onClick={() => chooseFolder("watch")}>Change</button>
                </div>
                {/* Older desktop apps can't fix songs in place: they still make tidy copies. */}
                {!inPlace.can() && <div className="lc2-path-row">
                  <div className="lc2-path"><FolderIcon /><span>{folders?.library ?? "Where the tidy copies go"}</span></div>
                  <button className="lc2-btn" disabled={busy || !!prog} onClick={() => chooseFolder("library")}>{folders?.library ? "Change" : "Choose"}</button>
                </div>}
              </div>
            </>
          )}

          {!premium ? (
            <div className="lc2-lock">
              <span className="lc2-lock-tag">Premium feature//</span>
              <b>Upgrade to use Local Cuts</b>
              <p>Your local files matched to the archive, with the right titles, artists, covers and release details.</p>
              <Link className="lc2-btn lc2-accent" href="/premium">Go premium//</Link>
            </div>
          ) : prog ? (
            <div className="lc2-run">
              <b className="lc2-big">{runFull.current ? "Working through your songs" : "Doing new and changed songs"}</b>
              <div className="lc2-count">{prog.done.toLocaleString("en-GB")} <small>of</small> {prog.total.toLocaleString("en-GB")}</div>
              <div className="lc2-bar"><span style={{ width: `${prog.total ? Math.round((prog.done / prog.total) * 100) : 0}%` }} /></div>
              <p>{!onPhone ? "If it gets stopped, it picks up where it left off next time the app is open."
                : phoneWork.background() ? "You can leave the app or lock your phone. Progress is in your notifications."
                : "Keep the app open while it works. Update the app to let it keep going in the background."}</p>
            </div>
          ) : folders?.watch && !lastRun ? goBlock : null}

          {lastRun && !prog && (
            <>
              <div className="lc2-done">
                <span className="lc2-tick" aria-hidden="true"><svg viewBox="0 0 24 24" width="30" height="30"><path d="M4 12.5l5 5L20 6" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg></span>
                <div><b>Done//</b><p>Your songs have been checked and updated at {lastRun.when}.</p></div>
              </div>
              <div className="lc2-card">
                <h3>Summary//</h3>
                {lastRun.rows.map(([k, n]) => <div key={k} className="lc2-sum"><span>{k}</span><b>{n.toLocaleString("en-GB")}</b></div>)}
              </div>
              {changes.length > 0 && (
                <div className="lc2-card">
                  <button className="lc2-card-head" onClick={() => setShowChanges((v) => !v)} aria-expanded={showChanges}>
                    <h3>See what changed//</h3><span aria-hidden="true">{showChanges ? "▴" : "▾"}</span>
                  </button>
                  {showChanges && <>
                    {(showAllChanges ? changes : changes.slice(0, 40)).map((c, i) => (
                      <div key={i} className="lc2-change"><b>{c.from} <span aria-hidden="true">→</span> {c.to}</b><span>{c.what}</span></div>
                    ))}
                    {!showAllChanges && changes.length > 40 && <button className="inline-link-btn lc2-more" onClick={() => setShowAllChanges(true)}>Show all {changes.length.toLocaleString("en-GB")}</button>}
                  </>}
                </div>
              )}
            </>
          )}
          {premium && lastRun && !prog && folders?.watch && goBlock}
          {deskMsg && !prog && !lastRun && <p className="lc-desk-msg">{deskMsg}</p>}
          {deskErr && <p className="lc-desk-err">{deskErr}</p>}

          <div className="lc2-info">
            <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z M8.5 12l2.5 2.5 4.5-5" fill="none" stroke="#22C55E" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" /></svg>
            <span>Your music is never uploaded. Only the details and covers inside your files are changed, never the sound.</span>
          </div>
          {onPhone && <div className="lc2-info lc2-tip">
            <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#1DB954" /><path d="M7 9.5c3.5-1 7-.7 10 1M7.5 12.5c3-.8 6-.5 8.5.9M8 15.3c2.4-.6 4.8-.4 6.8.7" fill="none" stroke="#070707" strokeWidth="1.6" strokeLinecap="round" /></svg>
            <span><b>Tip//</b> In Spotify, turn on Settings → Local files → Show audio files from this device.</span>
          </div>}
          {!onPhone && <div className="lc-share">
            <span><b>Start with Windows</b>: open quietly in the tray when your computer starts, so new music is always tidied.</span>
            <Switch on={autostart} label="Start with Windows"
              onChange={async () => { try { setAutostart(await desktop.setAutostart(!autostart)); } catch (err) { setDeskErr(String(err)); } }} />
          </div>}
          {!onPhone && <p className="lc-desk-ver">
            App version {appVer ?? "(an older one)"} ·{" "}
            <button className="inline-link-btn" disabled={checking} onClick={checkForUpdate}>{checking ? "Checking…" : "Check for updates"}</button>
            {updMsg && <> · {updMsg}{/static-cuts\.com\/desktop/.test(updMsg) && <> <Link className="text-link" href="/desktop">Get it</Link></>}</>}
          </p>}
          {isRealAdmin && !onPhone && (
            <p className="lc-desk-nix">NIX on this PC (free AI for NIX&apos;s jobs): switch on Admin mode, then <Link className="text-link" href="/control?tab=nix&view=ai">Control room → NIX</Link>. Once it&apos;s on it keeps running with Admin mode off.</p>
          )}
        </div>
      )}

      {!loading && !user && (
        <div className="lc-note-box">
          <span className="lc-sl" style={{ color: "#22D3EE" }}>//</span>
          <span><Link href="/login?next=/local" className="text-link">Log in</Link> to use Local Cuts: tidy your folder and add matches to your collection.</span>
        </div>
      )}

      {/* ---------------------------------------------------------------- drop */}
      {desk && !onPhone && user && (stage === "idle" || stage === "ready" || stage === "saved") && !results && (
        <p className="lc-desk-or">Or tidy a folder once, by hand (like on the website):</p>
      )}
      {/* In the phone app the folders above do it (a phone can't hand over a whole folder here). */}
      {(stage === "idle" || stage === "ready" || stage === "saved") && user && !results && !onPhone && (
        <label className={`lc-drop ${hover ? "is-over" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setHover(true); }}
          onDragLeave={() => setHover(false)}
          onDrop={async (e) => { e.preventDefault(); setHover(false); run(await filesFromDrop(e.dataTransfer.items)); }}>
          <input type="file" multiple hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; run(f); }}
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)} />
          <svg className="lc-folder" viewBox="0 0 64 52" aria-hidden><path d="M3 8a4 4 0 0 1 4-4h16l6 6h28a4 4 0 0 1 4 4v30a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z" /></svg>
          <span className="lc-drop-big">Drop your music folder here</span>
          <span className="lc-drop-sub">or click to choose one</span>
        </label>
      )}
      {(stage === "idle" || stage === "ready" || stage === "saved") && user && !results && (
        <div className="lc-share">
          <span><b>Help the archive</b>: send what your well-tagged files know that Static-Cuts doesn&apos;t (song details and cover art) as suggestions, checked before anything changes. Your music itself is never sent.</span>
          <Switch on={share} label="Help the archive" onChange={() => setShare(!share)} />
        </div>
      )}
      {note && <div className="lc-note-box warn"><span className="lc-sl" style={{ color: "#F5B841" }}>//</span><span>{note}</span></div>}

      {stage === "idle" && !desk && (
        <>
          <h2 className="lc-h">How it works</h2>
          <div className="lc-how">
            {[["Read", "#22C55E", "Reads each file's details (title, artist, album, art) on your computer."],
              ["Match", "#8B7CF6", "Finds each song in the Static-Cuts archive and fills in what's missing."],
              ["Tidy", "#22D3EE", "Fixes titles (with features), artist, album (or “Unreleased 2019” and so on), year, track number and cover art."],
              ["Save", "#F5B841", "Gives you a clean copy in Artist / Album folders, ready for Local Files."]].map(([t, c, d], i) => (
              <div key={t} className="lc-how-card">
                <div className="lc-how-top"><span className="lc-how-n">0{i + 1}</span><b>{t}</b><span className="lc-sl" style={{ color: c }}>//</span></div>
                <p>{d}</p>
              </div>
            ))}
          </div>
          {premium === false && user && (
            <p className="lc-small"><span className="lc-sl" style={{ color: "#F5B841" }}>//</span> Not premium? You can still run a folder, see how it matches and help fill gaps in the archive. Saving the tidy copy is premium. <Link href="/premium" className="text-link">Get premium</Link></p>
          )}
        </>
      )}

      {/* ------------------------------------------------------------- working */}
      {busy && stage !== "saving" && !prog && (
        <section className="lc-box lc-work">
          <div className="lc-work-head">
            <h2 className="lc-h in">Processing your folder</h2>
            <span className="lc-count">{done.toLocaleString("en-GB")} <small>of</small> {total.toLocaleString("en-GB")}</span>
          </div>
          <div className="lc-bar"><span style={{ width: `${pct}%` }} /></div>
          <div className="lc-steps">
            {STEPS.map(([k, short, title, blurb], i) => (
              <div key={k} className={`lc-step ${i < at ? "done" : i === at ? "on" : ""}`}>
                <span className="lc-step-mark" aria-hidden>{i < at ? "✓" : i === at ? <span className="lc-spin" /> : String(i + 1).padStart(2, "0")}</span>
                <div>
                  <b>{title}</b>
                  <p>{i === at ? `${label[stage]}… ${pct}%` : blurb}</p>
                </div>
                <span className="lc-step-short">{short}</span>
              </div>
            ))}
          </div>
        </section>
      )}
      {stage === "saving" && !prog && (
        <section className="lc-box lc-work">
          <div className="lc-work-head">
            <h2 className="lc-h in">{replaceMode ? "Fixing your songs" : "Saving your tidy copy"}</h2>
            <span className="lc-count">{done.toLocaleString("en-GB")} <small>of</small> {total.toLocaleString("en-GB")}</span>
          </div>
          <div className="lc-bar"><span style={{ width: `${pct}%` }} /></div>
          <p className="lc-small">{finishing
            ? "Every song's written. Finishing the zip: your browser is moving it into place, which can take a few minutes for a big library. Keep this tab open."
            : `${gb(size)} in all. Keep this tab open until it finishes.`}
            {/* Folders are done 200 songs at a time (3 Dec: "why is it saying 200?"). */}
            {runTotal.current > total && <> Big folders are done 200 songs at a time: {Math.min(runTotal.current, runDone.current + done).toLocaleString("en-GB")} of {runTotal.current.toLocaleString("en-GB")} checked in all, carried on automatically.</>}</p>
        </section>
      )}

      {/* ------------------------------------------------------------- results */}
      {results && !desk && (
        <>
          {stage === "saved" && saved && (
            <section className={`lc-box lc-saved ${saved.startsWith("Saving stopped") ? "bad" : ""}`}>
              <svg className="lc-folder" viewBox="0 0 64 52" aria-hidden><path d="M3 8a4 4 0 0 1 4-4h16l6 6h28a4 4 0 0 1 4 4v30a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4z" /></svg>
              <h2 className="lc-saved-big">{saved.startsWith("Saving stopped") ? "Saving stopped" : saved.includes("right where they are") ? "Songs fixed" : "Tidy copy saved"}</h2>
              <p>{saved}</p>
            </section>
          )}

          <div className="lc-tiles">
            <div className="lc-tile" style={{ "--c": "#22C55E" } as React.CSSProperties}><span>Tidied from the archive</span><b>{count("tidied").toLocaleString("en-GB")}</b></div>
            <div className="lc-tile" style={{ "--c": "#22D3EE" } as React.CSSProperties}><span>Not on the site (kept their details)</span><b>{count("kept").toLocaleString("en-GB")}</b></div>
            <div className="lc-tile" style={{ "--c": "#8B7CF6" } as React.CSSProperties}><span>Not on the site (tidied)</span><b>{count("claude").toLocaleString("en-GB")}</b></div>
            <div className="lc-tile" style={{ "--c": "#F5B841" } as React.CSSProperties}><span>Couldn&apos;t be identified</span><b>{unsorted.length.toLocaleString("en-GB")}</b></div>
          </div>

          {sent && (sent.details > 0 || sent.songs > 0 || sent.problem) && (
            <p className="lc-small">
              <span className="lc-sl" style={{ color: "#F5B841" }}>//</span> Helped the archive:{" "}
              {sent.details > 0 && <>details for {sent.details} song{sent.details === 1 ? "" : "s"}{sent.covers ? ` (${sent.covers} with cover art)` : ""}</>}
              {sent.details > 0 && sent.songs > 0 && " and "}
              {sent.songs > 0 && <>{sent.songs} song{sent.songs === 1 ? "" : "s"} the site didn&apos;t have</>}
              {(sent.details > 0 || sent.songs > 0) && ", sent for review. Thanks!"}
              {sent.problem && <> (stopped: {sent.problem})</>}
            </p>
          )}
          {claudeNote && <p className="lc-small">{claudeNote}</p>}
          <Missing trackIds={songs.flatMap((s) => (s.track_id ? [s.track_id] : []))} premium={!!premium} />

          <section className="lc-box">
            <div className="lc-box-head"><h2 className="lc-h in">Song name style</h2><span className="lc-small">How features are written in your tidy copy.</span></div>
            <div className="lc-radios" role="radiogroup" aria-label="How song names are written">
              {styles.map(([v, ex]) => (
                <button key={v} role="radio" aria-checked={featStyle === v} className={`lc-radio ${featStyle === v ? "on" : ""}`} onClick={() => setFeatStyle(v)}>
                  <span className="lc-dot" aria-hidden />{ex}
                </button>
              ))}
            </div>
          </section>

          {premium && !folderOk && !canStream && size > 2e9 && (
            <div className="lc-note-box warn"><span className="lc-sl" style={{ color: "#F5B841" }}>//</span>
              <span>This browser builds the whole zip in memory, and {gb(size)} may be too much for it (the tab can crash). For a library this size, use Chrome or Edge, which save straight to disk, or run the folder in smaller parts.</span></div>
          )}
          <div className="lc-actions">
            {premium && folderOk ? (
              <>
                <button className="lc-save" disabled={busy} onClick={saveFolder}>Save tidy copy to a folder ({gb(size)})</button>
                <button className="lc-second" disabled={busy} onClick={saveZip}>Save as a zip instead</button>
              </>
            ) : (
              <button className="lc-save" disabled={!premium || busy} onClick={saveZip}>
                {premium ? `Save tidy copy (${gb(size)})` : "Save tidy copy (premium)"}
              </button>
            )}
            {premium && songs.some((s) => s.track_id) && !collected && (
              <button className="lc-second" onClick={collectAll}>+ Add matched songs to my collection</button>
            )}
            <label className="lc-second">
              <input type="file" multiple hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; run(f); }}
                {...({ webkitdirectory: "", directory: "" } as Record<string, string>)} />
              Drop another folder
            </label>
          </div>
          {premium === false && (
            <p className="lc-small"><span className="lc-sl" style={{ color: "#F5B841" }}>//</span> Saving the tidy copy is premium.{unsorted.length > 0 ? " With premium, Claude also looks at the files that couldn't be identified." : ""} <Link href="/premium" className="text-link">Get premium</Link></p>
          )}
          {collected && <p className="lc-small">{collected}</p>}

          {preview.length > 0 && (
            <section className="lc-box">
              <div className="lc-box-head"><h2 className="lc-h in">Tidied files</h2><span className="lc-small">A few examples, before and after.</span></div>
              <div className="lc-preview">
                {preview.map((o) => (
                  <div key={o.song.key} className="lc-pv">
                    {o.coverUrl
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={thumb(o.coverUrl)} alt="" loading="lazy" />
                      : <span className="lc-pv-blank">SC//</span>}
                    <div className="lc-pv-text">
                      <span className="lc-pv-k">Before</span>
                      <span className="lc-pv-old">{fileName(o)}</span>
                      <span className="lc-pv-k">→ After</span>
                      <span className="lc-pv-new">{newName(o)}</span>
                    </div>
                  </div>
                ))}
              </div>
              {untaggable > 0 && (
                <p className="lc-small"><span className="lc-sl" style={{ color: "#22D3EE" }}>//</span> {untaggable} file{untaggable === 1 ? " is" : "s are"} in a format whose details can&apos;t be rewritten (AIFF, WebM): renamed and filed, details as they were.</p>
              )}
            </section>
          )}

          {(guesses.length > 0 || undone > 0) && (
            <details className="lc-box lc-fold" open>
              <summary><h2 className="lc-h in">Check Claude&apos;s guesses</h2><span className="lc-small">{guesses.length} file{guesses.length === 1 ? "" : "s"} Claude wasn&apos;t sure about{undone ? ` · ${undone} set back` : ""}</span></summary>
              <p className="lc-small">These get the matched song&apos;s details when you save. If one&apos;s the wrong song, press <b>Not this song</b> and it&apos;s left out of the match.</p>
              <div className="lc-table lc-guess">
                <div className="lc-tr lc-th"><span>File in your folder</span><span /><span>Matched song</span><span>Why</span><span /></div>
                {guesses.map((o) => (
                  <div key={o.song.key} className="lc-tr">
                    <span className="lc-mono">{fileName(o)}</span><span className="lc-arrow">→</span>
                    <span><Link className="text-link" href={`/song/${o.song.track_id}`}>{o.tags?.title}</Link></span>
                    <span className="lc-why">{o.song.why ?? ""}</span>
                    <button className="lc-not" onClick={() => rejectGuess(o.song.key)}>Not this song</button>
                  </div>
                ))}
              </div>
            </details>
          )}
          {unsorted.length > 0 && (
            <details className="lc-box lc-fold">
              <summary><h2 className="lc-h in">Couldn&apos;t be identified</h2><span className="lc-small">{unsorted.length} file{unsorted.length === 1 ? "" : "s"}, kept as they were in &ldquo;Unsorted&rdquo;</span></summary>
              <div className="lc-table one">
                {unsorted.slice(0, 500).map((o) => (
                  <div key={o.song.key} className="lc-tr"><span className="lc-mono">{pathOf(o.song.file)}</span></div>
                ))}
                {unsorted.length > 500 && <div className="lc-tr"><span className="lc-small">…and {unsorted.length - 500} more (all listed in the changes file in the copy).</span></div>}
              </div>
            </details>
          )}

          <details className="lc-box lc-fold">
            <summary><h2 className="lc-h in">Every file</h2><span className="lc-small">{plan.length.toLocaleString("en-GB")} · what each one becomes{asIs.size ? ` · ${asIs.size} kept as they were` : ""}</span></summary>
            <p className="lc-small">Check before you save. <b>Keep as it was</b> copies a file exactly as it is, in its old folders, under &ldquo;Kept as it was&rdquo;.</p>
            <input className="st-input lc-search" placeholder="Find a file or song…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a file" />
            {(() => {
              const term = q.trim().toLowerCase();
              const KIND: Record<Out["kind"], string> = { tidied: "from the archive", kept: "already tidy", claude: "not on the site", unsorted: "couldn't identify", asis: "kept as it was" };
              const rows = (term ? plan.filter((o) => pathOf(o.song.file).toLowerCase().includes(term) || o.path.toLowerCase().includes(term)) : plan);
              return (
                <div className="lc-table lc-all">
                  {rows.slice(0, 200).map((o) => (
                    <div key={o.song.key} className={`lc-tr ${o.kind === "asis" ? "is-asis" : ""}`}>
                      <span className="lc-mono">{fileName(o)}</span><span className="lc-arrow">→</span>
                      <span className="lc-mono">{o.path}</span>
                      <span className="lc-kind">{KIND[o.kind]}{o.song.guess && o.kind !== "asis" ? " (Claude's guess)" : ""}</span>
                      <button className="lc-not" onClick={() => toggleAsIs(o.song.key)}>{o.kind === "asis" ? "Undo" : "Keep as it was"}</button>
                    </div>
                  ))}
                  {rows.length > 200 && <div className="lc-tr"><span className="lc-small">Showing 200 of {rows.length.toLocaleString("en-GB")}. Type above to find others.</span></div>}
                  {rows.length === 0 && <div className="lc-tr"><span className="lc-small">Nothing matches that.</span></div>}
                </div>
              );
            })()}
          </details>
        </>
      )}

      {!busy && (
        <p className="lc-small lc-foot">
          Local Cuts fixes the title (with features), artist, album (or &ldquo;Unreleased 2019&rdquo; and so on), year, track number, cover art and file name{desk && inPlace.can()
            ? ", right where each song is" : ", and sorts everything into Artist / Album folders"}. Every song is checked against Static-Cuts and updated wherever its details don&apos;t match;
          songs that already match exactly are left alone. Songs that aren&apos;t on Static-Cuts yet keep their own details.
        </p>
      )}
    </div>
  );
}
