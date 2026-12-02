"use client";
import "../../styles/album.css";
import "../../styles/editions.css";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useParams, useRouter } from "next/navigation";
import InlinePlayer, { embedFor } from "../../components/InlinePlayer";
import Link from "next/link";
import DateDropdownPicker from "../../components/DateDropdownPicker";
import FeaturedArtistPicker from "../../components/FeaturedArtistPicker";
import ParentTrackPicker from "../../components/ParentTrackPicker";
import AlbumAutocomplete from "../../components/AlbumAutocomplete";
import { supabase } from "@/lib/supabase";
import { useAuth } from "../../AuthProvider";
import { useIsAdmin, useIsModerator, usePersonalUser } from "../../useIsAdmin";
import ArtistProfiles from "./ArtistProfiles";
import MergeArtist from "./MergeArtist";
import ArtistHero from "./ArtistHero";
import ArtistIntro from "./ArtistIntro";
import MostPlayed from "./MostPlayed";
import Physical from "./Physical";
import ComingUp from "./ComingUp";
import { dateOf, UNRELEASED, type Song as EraSong } from "@/lib/eras";
import { accentCss, type Rgb } from "@/lib/swatch";
import SimilarArtists from "./SimilarArtists";

import ImportPanel from "./ImportPanel";
import TrackComments from "./TrackComments";
import ArtistChangelog from "./ArtistChangelog";
import ShareButton from "../../components/ShareButton";
import { MyArtistCard } from "../../components/CollectionShare";
import Completeness from "./Completeness";
import ArtistAbout from "./ArtistAbout";
import ArtistCollabs from "./ArtistCollabs";
import ArtistEras from "./ArtistEras";
import AlertFilters from "./AlertFilters";
import ExportArtist from "./ExportArtist";
import ArtistPhotos from "./ArtistPhotos";
import AdminModeNote from "../../components/AdminModeNote";
import { likeOnSpotify } from "@/lib/spotifyLikes";
import { thumb } from "@/lib/thumb";

type Project = { id: string; title: string; kind: string; date: string | null; cover: string | null; songs: number | null; score: number | null; rated: number; editions?: { id: string; title: string; label: string }[] };
const genreSlug = (t: string) => t.toLowerCase().replace(/&/g, "n").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

type Track = {
  id: string;
  title: string;
  spotify_url: string | null;
  parent_track_id: string | null;
  is_featured: boolean;
  // What this page's artist did on someone else's song when it isn't a
  // feature: produced it, released it on their label, or wrote it.
  credit_role?: "producer" | "label" | "writer" | null;
  is_official: boolean;
  aliases: string | null;
  release_status?: string | null;
  // Heavy fields -- undefined until this track's letter group (or search
  // result) has actually been loaded on demand.
  has_audio?: boolean;
  track_number?: number | null;
  release_date?: string | null;
  producers?: string | null;
  featured_artists?: string | null;
  genre?: string | null;
  notes?: string | null;
  album?: string | null;
  source?: string | null;
  source_url?: string | null;
  // Client-only, not from DB: set when this track is shown here via a
  // cross-artist appearance rather than being native to this artist.
  isCrossAppearance?: boolean;
  homeArtistId?: string;
  homeArtistName?: string;
  // Only a title is known (no status, album, dates, credits or links):
  // listed in a "Missing info" section at the bottom (rpc_artist_tracks).
  bare?: boolean;
};
type Artist = { id: string; name: string; status: string | null };
type RoleFilter = "all" | "main" | "featured" | "credits";

const CREDIT_LABEL = { producer: "produced", label: "released", writer: "written" } as const;
type ReleaseFilter = "all" | "official" | "unreleased";
type CollectedFilter = "all" | "collected" | "uncollected";

function trackPasses(
  t: Track,
  owned: Set<string>,
  role: RoleFilter,
  release: ReleaseFilter,
  collected: CollectedFilter
) {
  if (role === "main" && t.is_featured) return false;
  if (role === "featured" && (!t.is_featured || t.credit_role)) return false;
  if (role === "credits" && !t.credit_role) return false;
  if (release === "official" && !t.is_official) return false;
  if (release === "unreleased" && t.is_official) return false;
  if (collected === "collected" && !owned.has(t.id)) return false;
  if (collected === "uncollected" && owned.has(t.id)) return false;
  return true;
}

// Tag shown on each track: its release status (rumored, teased, snippet,
// leaked, announced, released, removed), falling back to official/unreleased.
type LinkCandidate = {
  id: string;
  url: string;
  title: string | null;
  source_domain: string | null;
  source?: string | null;
  link_kind?: string | null;
  suggested_status?: string | null;
  album?: string | null;
  release_date?: string | null;
  notes?: string | null;
};

// Where imported songs came from, credited on each song (the services'
// terms ask for attribution).
const SOURCE_NAMES: Record<string, string> = { spotify: "Spotify", genius: "Genius", lastfm: "Last.fm", sheet: "community sheet" };
const SOURCE_HOMES: Record<string, string> = {
  spotify: "https://open.spotify.com",
  genius: "https://genius.com",
  lastfm: "https://www.last.fm",
};

type PanelTab = "info" | "comments" | "actions" | "links";

const RELEASE_STATUSES = ["unconfirmed", "rumored", "teased", "snippet", "leaked", "announced", "released", "removed"] as const;

// Opens ChatGPT with a short prompt; the connector's get_songs_needing_links
// tool returns the songs and the detailed instructions.
function chatGptLinksUrl(artistId: string, artistName: string) {
  const prompt =
    `Use the Static-Cuts connector to find listen links for ${artistName}'s songs: ` +
    `call get_songs_needing_links with artist_id "${artistId}" and follow its instructions.`;
  return `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`;
}

function releaseLabel(t: Track) {
  if (t.release_status) return t.release_status;
  return t.is_official ? "released" : "unconfirmed";
}

function letterOf(title: string) {
  return /[A-Za-z]/.test(title[0]) ? title[0].toUpperCase() : "#";
}

// children: the server's plain-text version of the page (page.tsx), shown
// until the artist has loaded.
export default function ArtistView({ children }: { children?: React.ReactNode }) {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const { loading: authLoading } = useAuth();
  const user = usePersonalUser();
  const isAdmin = useIsAdmin();
  // Moderators can edit, add, merge and delete songs; artist-level controls stay admin-only.
  const canModerate = useIsModerator();

  const [artist, setArtist] = useState<Artist | null>(null);
  const [checkRequested, setCheckRequested] = useState(false);
  const [trackCredits, setTrackCredits] = useState<Record<string, string>>({});
  // Real-or-fake vote totals for unreleased songs that have votes.
  const [authenticity, setAuthenticity] = useState<Record<string, { real: number; fake: number; disputed: boolean }>>({});
  const [importOpen, setImportOpen] = useState(false);
  const [profilesOpen, setProfilesOpen] = useState(false);
  // Nicknames (Ye for Kanye West): shown under the name, used when matching
  // imports and guest artists. The admin edits them.
  const [aliases, setAliases] = useState<string[]>([]);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [sameOpen, setSameOpen] = useState(false);
  // The page's own colour, from the artist's photo.
  const [artistColour, setArtistColour] = useState<Rgb | null>(null);
  // Their producer credits under their own name or an alias (self-producing artists).
  const [producerCredit, setProducerCredit] = useState<{ name: string; songs: number } | null>(null);
  useEffect(() => {
    let alive = true;
    setProducerCredit(null);
    supabase.rpc("rpc_artist_producer", { p_artist_id: id }).then(({ data }) => {
      const r = ((data as { name: string; songs: number }[]) ?? [])[0];
      if (alive && r && r.songs > 0) setProducerCredit(r);
    });
    return () => { alive = false; };
  }, [id]);
  const [aliasesOpen, setAliasesOpen] = useState(false);
  const [aliasDraft, setAliasDraft] = useState("");
  const [aliasError, setAliasError] = useState<string | null>(null);
  const [profileCount, setProfileCount] = useState(0);
  const [genreTags, setGenreTags] = useState<{ id: string; tag: string; vote_count: number; my_vote: boolean; weight: number }[]>([]);
  const [genreTagInput, setGenreTagInput] = useState("");
  const [genreTagsExpanded, setGenreTagsExpanded] = useState(false);
  const [genreTagBusy, setGenreTagBusy] = useState(false);
  const [tracks, setTracks] = useState<Track[] | null>(null);
  // Overview / songs / projects. Songs when a link jumps to one track.
  const [artistTab, setArtistTab] = useState<"overview" | "songs" | "projects" | "eras" | "collabs">("overview");
  const [projectList, setProjectList] = useState<Project[] | null>(null);
  useEffect(() => {
    setProjectList(null);
    supabase.rpc("rpc_artist_projects", { p_artist: id }).then(({ data }) => setProjectList((data as Project[] | null) ?? []));
  }, [id]);
  const [eraFocus, setEraFocus] = useState<string | null>(null);
  const [eraSongs, setEraSongs] = useState<EraSong[] | null>(null);
  // The overview only needs the 5 latest songs and the first year, so it gets
  // just those; the full eras list (over 1 MB for the biggest artists) loads
  // when the Eras tab is opened.
  const [latestSongs, setLatestSongs] = useState<{ since: string | null; latest: EraSong[] } | null>(null);
  useEffect(() => {
    setEraSongs(null);
    setLatestSongs(null);
    if (new URLSearchParams(window.location.search).get("highlight")) setArtistTab("songs");
    supabase.rpc("rpc_artist_latest", { p_artist: id }).then(({ data }) =>
      setLatestSongs((data as { since: string | null; latest: EraSong[] } | null) ?? { since: null, latest: [] }));
  }, [id]);
  useEffect(() => {
    if (artistTab !== "eras" || eraSongs) return;
    supabase.rpc("rpc_artist_eras", { p_artist: id }).then(({ data }) => setEraSongs((data as { songs: EraSong[] } | null)?.songs ?? []));
  }, [artistTab, eraSongs, id]);
  const [owned, setOwned] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("all");
  const [releaseFilter, setReleaseFilter] = useState<ReleaseFilter>("all");
  const [collectedFilter, setCollectedFilter] = useState<CollectedFilter>("all");
  const [openSubsFor, setOpenSubsFor] = useState<Set<string>>(new Set());

  function toggleSubsFor(trackId: string) {
    setOpenSubsFor((prev) => {
      const n = new Set(prev);
      if (n.has(trackId)) n.delete(trackId); else n.add(trackId);
      return n;
    });
  }
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [myRatings, setMyRatings] = useState<Record<string, number>>({});
  const [avgRatings, setAvgRatings] = useState<Record<string, { avg: number; count: number }>>({});
  const [openRatingId, setOpenRatingId] = useState<string | null>(null);
  const [openCommentsId, setOpenCommentsId] = useState<string | null>(null);
  const [openInfoId, setOpenInfoId] = useState<string | null>(null);
  // The "more" menu on a track row: contribution and admin actions, kept out
  // of the way for people who are just browsing.
  const [openMoreId, setOpenMoreId] = useState<string | null>(null);
  // One panel per song row (the "⋯" button), with tabs.
  const [panelTab, setPanelTab] = useState<PanelTab>("info");
  // Less-used page actions (request check, import songs, find links).
  const [headerMore, setHeaderMore] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  // Alerts for this artist: instant, a daily round-up, or off.
  const [followAlert, setFollowAlert] = useState<"instant" | "daily" | "off">("daily");
  const [alertMenu, setAlertMenu] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [openLetters, setOpenLetters] = useState<Set<string>>(new Set());
  const [showBare, setShowBare] = useState(false);
  const [bareLimit, setBareLimit] = useState(200);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    title: string; spotify_url: string; is_featured: boolean; is_official: boolean; has_audio: boolean; parent_track_id: string;
    aliases: string; track_number: string; release_date: string; producers: string; featured_artists: string; genre: string; notes: string; album: string;
    release_status: string;
  } | null>(null);
  const [addingTrack, setAddingTrack] = useState(false);
  const [newTrack, setNewTrack] = useState({
    title: "", spotify_url: "", is_featured: false, is_official: false, has_audio: true, parent_track_id: "", featured_artists_text: "",
    aliases: "", album: "", track_number: "", release_date: "", producers: "", genre: "", notes: "", release_status: "unconfirmed",
  });
  // Bumped after adding a track so the parent picker starts empty again.
  const [newTrackPickerKey, setNewTrackPickerKey] = useState(0);
  const [newTrackMainArtistSearch, setNewTrackMainArtistSearch] = useState("");
  const [newTrackMainArtistResults, setNewTrackMainArtistResults] = useState<{ id: string; name: string }[]>([]);
  const [newTrackMainArtistId, setNewTrackMainArtistId] = useState("");
  const [newTrackFeaturedTags, setNewTrackFeaturedTags] = useState<{ id: string; name: string }[]>([]);
  const [adminBusy, setAdminBusy] = useState(false);
  const [candidatesByTrack, setCandidatesByTrack] = useState<Record<string, LinkCandidate[]>>({});
  // Real cross-artist links for a track, derived from track_appearances --
  // this is what the info panel shows as "Featured Artists", NOT the raw
  // free-text field, so the display always matches reality regardless of
  // whether the text was ever typed/edited to match.
  const [linkedFeaturedArtists, setLinkedFeaturedArtists] = useState<Record<string, { id: string; name: string }[]>>({});
  const [openCandidatesId, setOpenCandidatesId] = useState<string | null>(null);
  const [trackSearchQuery, setTrackSearchQuery] = useState("");
  const [suggestedIds, setSuggestedIds] = useState<Set<string>>(new Set());
  const [candidateScores, setCandidateScores] = useState<Record<string, number>>({});
  const [playingCandidate, setPlayingCandidate] = useState<string | null>(null);
  // How many songs to show in each open letter (big pages show 120 first).
  const [letterLimit, setLetterLimit] = useState<Record<string, number>>({});
  const [myCandidateVotes, setMyCandidateVotes] = useState<Record<string, 1 | -1>>({});
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [loadedDetailIds, setLoadedDetailIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function loadTracksSlowly(): Promise<Track[]> {
    const PAGE_SIZE = 1000;
    let all: Track[] = [];
    let from = 0;
    while (true) {
      const { data: page, error: trackErr } = await supabase
        .from("tracks")
        .select("id, title, spotify_url, parent_track_id, is_featured, credit_role, is_official, aliases, release_status, source, source_url")
        .eq("artist_id", id)
        .range(from, from + PAGE_SIZE - 1);
      if (trackErr) throw trackErr;
      all = all.concat(page ?? []);
      if (!page || page.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    // Cross-artist appearances: songs whose home is another artist but that
    // also show up here as a feature.
    const { data: appearances } = await supabase.from("track_appearances").select("track_id").eq("artist_id", id);
    const appearanceTrackIds = (appearances ?? []).map((a) => a.track_id);
    if (appearanceTrackIds.length > 0) {
      const { data: crossTracks } = await supabase
        .from("tracks")
        .select("id, title, spotify_url, parent_track_id, is_featured, is_official, aliases, release_status, artist_id, source, source_url")
        .in("id", appearanceTrackIds);
      const homeArtistIds = Array.from(new Set((crossTracks ?? []).map((t: any) => t.artist_id)));
      const { data: homeArtists } = await supabase.from("artists").select("id, name").in("id", homeArtistIds);
      const homeNameMap: Record<string, string> = {};
      (homeArtists ?? []).forEach((a: any) => { homeNameMap[a.id] = a.name; });
      (crossTracks ?? []).forEach((t: any) => {
        if (t.artist_id === id) return;
        all.push({
          ...t,
          is_featured: true, // always shows as featured on a page that isn't its home
          isCrossAppearance: true,
          homeArtistId: t.artist_id,
          homeArtistName: homeNameMap[t.artist_id] ?? "unknown artist",
        });
      });
    }
    return all;
  }

  async function load() {
    try {
      const { data: artistRow, error: artistErr } = await supabase
        .from("artists")
        .select("id, name, status")
        .eq("id", id)
        .single();
      if (artistErr) throw artistErr;
      setArtist(artistRow);
      supabase.from("artist_aliases").select("alias").eq("artist_id", id).order("alias")
        .then(({ data: rows }) => setAliases((rows ?? []).map((r: { alias: string }) => r.alias)));

      // Every song in one request (fast even for 4,000-song pages); the
      // older page-by-page loading is kept as a fallback.
      let all: Track[] = [];
      const { data: fast, error: fastErr } = await supabase.rpc("rpc_artist_tracks", { p_artist_id: id });
      if (!fastErr && Array.isArray(fast)) {
        all = fast as Track[];
      } else {
        all = await loadTracksSlowly();
      }
      all.sort((a, b) => a.title.localeCompare(b.title));

      // load() replaces the whole tracks array with light-only data (no
      // verbose fields) -- if any tracks already had their heavy details
      // loaded (an expanded letter, an edited track, etc), that data would
      // otherwise silently vanish until a full page reload. Re-fetch it
      // for exactly those tracks right after setting the fresh light data.
      // Forced, since loadedDetailIds can't be relied on here -- clearing
      // it and immediately reading it back in the same tick would still
      // see the old value, React state updates aren't synchronous.
      const previouslyLoaded = Array.from(loadedDetailIds);
      setTracks(all);
      if (previouslyLoaded.length > 0) {
        await ensureTracksLoaded(previouslyLoaded, true);
      }
    } catch (e: any) {
      setError(e?.message ?? String(e));
    }
  }

  // Your ticks and ratings for this page, in one request. (Asking with
  // every song id in the address broke on big pages like Kanye's.)
  useEffect(() => {
    async function loadMarks() {
      if (!user || !tracks) { setOwned(new Set()); setMyRatings({}); return; }
      const { data, error: markErr } = await supabase.rpc("rpc_my_artist_marks", { p_artist_id: id });
      if (!markErr && data) {
        setOwned(new Set((data.owned ?? []) as string[]));
        setMyRatings((data.ratings ?? {}) as Record<string, number>);
        return;
      }
      // Fallback: ask in chunks of 200 ids.
      const trackIds = tracks.map((t) => t.id);
      const ownedIds: string[] = [];
      const ratingMap: Record<string, number> = {};
      for (let i = 0; i < trackIds.length; i += 200) {
        const chunk = trackIds.slice(i, i + 200);
        const [{ data: o }, { data: r }] = await Promise.all([
          supabase.from("track_ownership").select("track_id").eq("user_id", user.id).in("track_id", chunk),
          supabase.from("ratings").select("track_id, value").eq("user_id", user.id).in("track_id", chunk),
        ]);
        (o ?? []).forEach((x) => ownedIds.push(x.track_id));
        (r ?? []).forEach((x) => { ratingMap[x.track_id] = x.value; });
      }
      setOwned(new Set(ownedIds));
      setMyRatings(ratingMap);
    }
    loadMarks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, tracks === null, id]);

  useEffect(() => {
    async function loadAvgRatings() {
      const { data, error: avgErr } = await supabase
        .from("track_rating_stats")
        .select("track_id, avg_rating, rating_count")
        .eq("artist_id", id);
      if (avgErr) { console.error(avgErr); return; }
      const map: Record<string, { avg: number; count: number }> = {};
      (data ?? []).forEach((r: any) => { map[r.track_id] = { avg: Number(r.avg_rating), count: r.rating_count }; });
      setAvgRatings(map);
    }
    loadAvgRatings();
  }, [id]);


  async function setRating(trackId: string, value: number) {
    if (!user) { if (!isAdmin) router.push("/login"); return; }
    const { error: rateErr } = await supabase
      .from("ratings")
      .upsert({ user_id: user.id, track_id: trackId, value, updated_at: new Date().toISOString() });
    if (rateErr) { console.error(rateErr); return; }
    setMyRatings((prev) => ({ ...prev, [trackId]: value }));
    const { data } = await supabase
      .from("track_rating_stats")
      .select("avg_rating, rating_count")
      .eq("track_id", trackId)
      .maybeSingle();
    if (data) {
      setAvgRatings((prev) => ({ ...prev, [trackId]: { avg: Number(data.avg_rating), count: data.rating_count } }));
    }
    setOpenRatingId(null);
  }

  async function clearRating(trackId: string) {
    if (!user) return;
    const { error: delErr } = await supabase.from("ratings").delete().eq("user_id", user.id).eq("track_id", trackId);
    if (delErr) { console.error(delErr); return; }
    setMyRatings((prev) => { const n = { ...prev }; delete n[trackId]; return n; });
    setOpenRatingId(null);
  }

  useEffect(() => {
    async function loadFollow() {
      if (!user) { setIsFollowing(false); return; }
      const { data } = await supabase
        .from("follows")
        .select("artist_id, alert")
        .eq("user_id", user.id)
        .eq("artist_id", id)
        .maybeSingle();
      setIsFollowing(!!data);
      if (data?.alert) setFollowAlert(data.alert as "instant" | "daily" | "off");
    }
    loadFollow();
  }, [user, id]);

  function pickRandomDeepCut() {
    const pool = mainTracks.filter((t) => !user || !owned.has(t.id));
    if (pool.length === 0) {
      alert(user ? "You've collected every track from this artist — nothing left to surprise you." : "No tracks found.");
      return;
    }
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const letter = letterOf(pick.title);
    setOpenLetters((prev) => new Set(prev).add(letter));
    ensureLetterLoaded(letter);
    setHighlightedId(pick.id);
    setTimeout(() => {
      document.getElementById(`track-${pick.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 150);
    setTimeout(() => setHighlightedId(null), 3500);
  }

  const [editingArtistName, setEditingArtistName] = useState(false);
  const [artistNameDraft, setArtistNameDraft] = useState("");

  async function saveArtistName() {
    if (!artistNameDraft.trim()) { alert("Name can't be empty."); return; }
    setAdminBusy(true);
    const { error: err } = await supabase.rpc("admin_update_artist", { p_artist_id: id, p_name: artistNameDraft.trim() });
    setAdminBusy(false);
    if (err) { alert(err.message); return; }
    setArtist((prev) => (prev ? { ...prev, name: artistNameDraft.trim() } : prev));
    setEditingArtistName(false);
  }

  async function loadGenreTags() {
    const { data: stats } = await supabase.from("artist_genre_tag_stats").select("id, tag, vote_count, weight").eq("artist_id", id);
    let myVoteIds = new Set<string>();
    if (user && stats && stats.length > 0) {
      const { data: myVotes } = await supabase
        .from("artist_genre_tag_votes")
        .select("tag_id")
        .eq("user_id", user.id)
        .in("tag_id", stats.map((s: any) => s.id));
      myVoteIds = new Set((myVotes ?? []).map((v: any) => v.tag_id));
    }
    setGenreTags(
      (stats ?? [])
        .map((s: any) => ({ id: s.id, tag: s.tag, vote_count: s.vote_count, my_vote: myVoteIds.has(s.id), weight: s.weight ?? 0 }))
        // Same score as genre pages: each vote 3, Last.fm's order 5..1.
        .sort((a, b) => (b.vote_count * 3 + b.weight) - (a.vote_count * 3 + a.weight))
    );
  }

  useEffect(() => {
    loadGenreTags();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, user]);

  async function toggleGenreTagVote(tagId: string, currentlyVoted: boolean) {
    if (!user) { if (!isAdmin) router.push("/login"); return; }
    setGenreTagBusy(true);
    if (currentlyVoted) {
      await supabase.rpc("remove_genre_tag_vote", { p_tag_id: tagId });
    } else {
      await supabase.rpc("add_or_vote_genre_tag", { p_artist_id: id, p_tag: genreTags.find((t) => t.id === tagId)?.tag ?? "" });
    }
    setGenreTagBusy(false);
    loadGenreTags();
  }

  async function submitGenreTag() {
    if (!user) { if (!isAdmin) router.push("/login"); return; }
    const tag = genreTagInput.trim();
    if (!tag) return;
    setGenreTagBusy(true);
    const { error: err } = await supabase.rpc("add_or_vote_genre_tag", { p_artist_id: id, p_tag: tag });
    setGenreTagBusy(false);
    if (err) { alert(err.message); return; }
    setGenreTagInput("");
    loadGenreTags();
  }

  async function deleteGenreTag(tagId: string) {
    if (!window.confirm("Remove this tag entirely? This deletes it for everyone, not just your vote.")) return;
    const { error: err } = await supabase.rpc("admin_delete_genre_tag", { p_tag_id: tagId });
    if (err) { alert(err.message); return; }
    loadGenreTags();
  }

  async function deleteArtist() {
    if (!artist) return;
    const typed = window.prompt(
      `This permanently deletes ${artist.name} and their entire catalog — every track, rating, comment, and cross-link. This cannot be undone.\n\nType the artist's name exactly to confirm:`
    );
    if (typed !== artist.name) {
      if (typed !== null) alert("Name didn't match — nothing was deleted.");
      return;
    }
    setAdminBusy(true);
    const { error: err } = await supabase.rpc("admin_delete_artist", { p_artist_id: id });
    setAdminBusy(false);
    if (err) { alert(err.message); return; }
    router.push("/");
  }

  async function saveAliases() {
    setAliasError(null);
    const list = aliasDraft.split(",").map((x) => x.trim()).filter(Boolean);
    const { data, error: err } = await supabase.rpc("admin_set_artist_aliases", { p_artist: id, p_aliases: list });
    if (err) { setAliasError(err.message); return; }
    setAliases((data as string[]) ?? []);
    setAliasesOpen(false);
  }

  async function toggleFollow() {
    if (!user) { if (!isAdmin) router.push("/login"); return; }
    if (isAdmin) return;
    setFollowBusy(true);
    if (isFollowing) {
      await supabase.from("follows").delete().eq("user_id", user.id).eq("artist_id", id);
      setIsFollowing(false);
    } else {
      await supabase.from("follows").insert({ user_id: user.id, artist_id: id });
      setIsFollowing(true);
    }
    setFollowBusy(false);
  }

  async function toggleOwned(trackId: string) {
    if (!user) { if (!isAdmin) router.push("/login"); return; }
    if (isAdmin) return; // admin mode doesn't collect
    setTogglingId(trackId);
    const isOwned = owned.has(trackId);
    try {
      if (isOwned) {
        const { error: delErr } = await supabase.from("track_ownership").delete().eq("user_id", user.id).eq("track_id", trackId);
        if (delErr) throw delErr;
        setOwned((prev) => { const n = new Set(prev); n.delete(trackId); return n; });
      } else {
        const { error: insErr } = await supabase.from("track_ownership").insert({ user_id: user.id, track_id: trackId });
        if (insErr) throw insErr;
        setOwned((prev) => new Set(prev).add(trackId));
        // Also save it to Spotify Liked Songs, if that's switched on in Settings.
        likeOnSpotify(tracks?.find((t) => t.id === trackId)?.spotify_url).catch(() => {});
      }
    } catch (e) {
      console.error(e);
    } finally {
      setTogglingId(null);
    }
  }

  // Fetches the heavy per-track data (verbose info fields + possible-match
  // candidates) for a given set of track IDs, but only for ones we haven't
  // already loaded -- called when a letter group expands, a search result
  // includes new tracks, or Random Deep Cut jumps to one. This is what
  // keeps a 3,796-track artist page fast: the initial load only fetches
  // lightweight fields for everything, and this fills in the rest just for
  // what's actually being looked at.
  async function ensureTracksLoaded(trackIds: string[], force = false) {
    const idsToLoad = force ? trackIds : trackIds.filter((tid) => !loadedDetailIds.has(tid));
    if (idsToLoad.length === 0) return;
    // Big letters (hundreds of songs): ask in pieces, so the request address
    // never gets too long and the first songs fill in straight away.
    if (idsToLoad.length > 150) {
      for (let i = 0; i < idsToLoad.length; i += 150) await ensureTracksLoaded(idsToLoad.slice(i, i + 150), true);
      return;
    }

    // Real-or-fake totals, for the "disputed" / "% real" tag.
    supabase.rpc("rpc_authenticity", { p_track_ids: idsToLoad }).then(({ data }) => {
      if (!data || (data as unknown[]).length === 0) return;
      setAuthenticity((prev) => {
        const next = { ...prev };
        (data as { track_id: string; real_votes: number; fake_votes: number; disputed: boolean }[]).forEach((r) => {
          next[r.track_id] = { real: r.real_votes, fake: r.fake_votes, disputed: r.disputed };
        });
        return next;
      });
    });

    // Who each song is credited to ("Added by" in the song info).
    supabase.rpc("rpc_track_credits", { p_track_ids: idsToLoad }).then(({ data }) => {
      if (!data) return;
      setTrackCredits((prev) => {
        const next = { ...prev };
        (data as { track_id: string; user_id: string; display_name: string | null }[]).forEach((c) => {
          next[c.track_id] = c.display_name || "a contributor";
        });
        return next;
      });
    });

    const [detailsRes, candidatesRes, appearancesRes] = await Promise.all([
      supabase
        .from("tracks")
        .select("id, has_audio, track_number, release_date, producers, featured_artists, genre, notes, album, source, source_url")
        .in("id", idsToLoad),
      supabase
        .from("track_link_candidates")
        .select("id, track_id, url, title, source_domain, source, link_kind, suggested_status, album, release_date, notes")
        .in("track_id", idsToLoad),
      supabase
        .from("track_appearances")
        .select("track_id, artist_id, artists!artist_id(name)")
        .in("track_id", idsToLoad),
    ]);

    if (appearancesRes.data) {
      const map: Record<string, { id: string; name: string }[]> = {};
      appearancesRes.data.forEach((a: any) => {
        const name = a.artists?.name;
        if (!name) return;
        (map[a.track_id] = map[a.track_id] || []).push({ id: a.artist_id, name });
      });
      setLinkedFeaturedArtists((prev) => ({ ...prev, ...map }));
    }

    if (detailsRes.data) {
      const detailMap: Record<string, any> = {};
      detailsRes.data.forEach((d: any) => { detailMap[d.id] = d; });
      setTracks((prev) =>
        prev
          ? prev.map((t) => (detailMap[t.id] ? { ...t, ...detailMap[t.id] } : t))
          : prev
      );
    }

    if (candidatesRes.data && candidatesRes.data.length > 0) {
      const map: Record<string, LinkCandidate[]> = {};
      candidatesRes.data.forEach((c: any) => {
        (map[c.track_id] = map[c.track_id] || []).push(c);
      });
      setCandidatesByTrack((prev) => ({ ...prev, ...map }));

      const candidateIds = candidatesRes.data.map((c: any) => c.id);
      const { data: votes } = await supabase
        .from("track_link_candidate_votes")
        .select("candidate_id, user_id, vote")
        .in("candidate_id", candidateIds);
      const scores: Record<string, number> = {};
      const mine: Record<string, 1 | -1> = {};
      (votes ?? []).forEach((v: any) => {
        scores[v.candidate_id] = (scores[v.candidate_id] ?? 0) + v.vote;
        if (user && v.user_id === user.id) mine[v.candidate_id] = v.vote;
      });
      setCandidateScores((prev) => ({ ...prev, ...scores }));
      setMyCandidateVotes((prev) => ({ ...prev, ...mine }));
    }

    setLoadedDetailIds((prev) => {
      const next = new Set(prev);
      idsToLoad.forEach((tid) => next.add(tid));
      return next;
    });
  }

  // Convenience wrapper: load everything (main track + its sub-entries)
  // belonging to one letter group.
  function ensureLetterLoaded(letter: string) {
    const group = letterGroups[letter] ?? [];
    const ids = group.flatMap((t) => [t.id, ...(subsByParent[t.id] ?? []).map((s) => s.id)]);
    ensureTracksLoaded(ids);
  }

  async function voteOnCandidate(candidateId: string, value: 1 | -1) {
    if (!user) { if (!isAdmin) router.push("/login"); return; }
    if (isAdmin) return;
    const current = myCandidateVotes[candidateId];
    if (current === value) {
      // Clicking the same direction again removes the vote.
      await supabase.from("track_link_candidate_votes").delete().eq("candidate_id", candidateId).eq("user_id", user.id);
      setMyCandidateVotes((prev) => { const n = { ...prev }; delete n[candidateId]; return n; });
      setCandidateScores((prev) => ({ ...prev, [candidateId]: (prev[candidateId] ?? 0) - value }));
    } else {
      await supabase.from("track_link_candidate_votes").upsert({ candidate_id: candidateId, user_id: user.id, vote: value });
      const delta = value - (current ?? 0);
      setMyCandidateVotes((prev) => ({ ...prev, [candidateId]: value }));
      setCandidateScores((prev) => ({ ...prev, [candidateId]: (prev[candidateId] ?? 0) + delta }));
    }
  }

  // Moderators: put a possible link straight onto the song (after playing it).
  async function applyCandidate(track: Track, candidate: LinkCandidate) {
    if (!confirm(`Use this link for "${track.title}"?`)) return;
    const { error: err } = await supabase.rpc("admin_use_link_candidate", { p_candidate: candidate.id });
    if (err) { alert(err.message); return; }
    setTracks((prev) => prev?.map((x) => (x.id === track.id ? { ...x, spotify_url: candidate.url } : x)) ?? prev);
    setCandidatesByTrack((prev) => ({ ...prev, [track.id]: (prev[track.id] ?? []).filter((c) => c.id !== candidate.id) }));
  }

  async function suggestCandidate(track: Track, candidate: LinkCandidate) {
    if (!user) { if (!isAdmin) router.push("/login"); return; }
    const candidateUrl = candidate.url;
    // "spotify_url" is the field approve_submission applies (the old
    // "new_spotify_url" key was silently ignored on approval).
    const payload: Record<string, unknown> = { track_id: track.id, title: track.title, spotify_url: candidateUrl };
    if (candidate.suggested_status && candidate.suggested_status !== track.release_status) payload.release_status = candidate.suggested_status;
    if (candidate.album && !track.album) payload.album = candidate.album;
    if (candidate.release_date && !track.release_date) payload.release_date = candidate.release_date;
    const { error: err } = await supabase.from("submissions").insert({
      type: "correction",
      artist_id: id,
      submitted_by: user.id,
      payload,
    });
    if (err) { alert(err.message); return; }
    setSuggestedIds((prev) => new Set(prev).add(track.id + candidateUrl));
  }

  // Per-track linking: search for the ARTIST to link this specific track
  // to (not another track -- the track is already chosen by which row you
  // clicked from). Before linking, checks whether the target artist
  // already has a same-titled track sitting there as an independent
  // duplicate (common given the original per-artist Notion import) and
  // offers to merge instead of creating a visible double-up.
  const [linkingTrackId, setLinkingTrackId] = useState<string | null>(null);
  const [editFeaturedTags, setEditFeaturedTags] = useState<{ id: string; name: string }[]>([]);
  const [linkTargetArtist, setLinkTargetArtist] = useState<{ id: string; name: string } | null>(null);
  const [artistSearch, setArtistSearch] = useState("");
  const [artistResults, setArtistResults] = useState<{ id: string; name: string }[]>([]);
  const [targetTrackSearch, setTargetTrackSearch] = useState("");
  const [targetTrackResults, setTargetTrackResults] = useState<{ id: string; title: string }[]>([]);

  useEffect(() => {
    const q = artistSearch.trim();
    if (q.length < 2) { setArtistResults([]); return; }
    const handle = setTimeout(async () => {
      const { data } = await supabase
        .from("artists")
        .select("id, name")
        .ilike("name", `%${q}%`)
        .neq("id", id)
        .limit(8);
      setArtistResults(data ?? []);
    }, 300);
    return () => clearTimeout(handle);
  }, [artistSearch, id]);

  // Step 2: once an artist is chosen, browse THEIR tracks -- not an exact
  // title match required, so a differently-worded duplicate (e.g. "Deaf
  // Note" vs "Deaf Note (feat. Playboi Carti)") can still be found.
  useEffect(() => {
    if (!linkTargetArtist) { setTargetTrackResults([]); return; }
    const q = targetTrackSearch.trim();
    if (q.length < 2) { setTargetTrackResults([]); return; }
    const handle = setTimeout(async () => {
      const { data } = await supabase
        .from("tracks")
        .select("id, title")
        .eq("artist_id", linkTargetArtist.id)
        .or(`title.ilike.%${q}%,aliases.ilike.%${q}%`)
        .limit(8);
      setTargetTrackResults(data ?? []);
    }, 300);
    return () => clearTimeout(handle);
  }, [targetTrackSearch, linkTargetArtist]);

  function resetLinkPanel() {
    setLinkingTrackId(null);
    setLinkTargetArtist(null);
    setArtistSearch("");
    setArtistResults([]);
    setTargetTrackSearch("");
    setTargetTrackResults([]);
  }

  function chooseLinkArtist(artist: { id: string; name: string }) {
    setLinkTargetArtist(artist);
    setTargetTrackSearch("");
    setTargetTrackResults([]);
  }

  async function createArtistOnTheFly(name: string): Promise<{ id: string; name: string } | null> {
    setAdminBusy(true);
    const { data: newId, error: err } = await supabase.rpc("admin_create_artist", { p_name: name });
    setAdminBusy(false);
    if (err || !newId) { alert(err?.message ?? "Couldn't create artist."); return null; }
    return { id: newId as string, name };
  }

  // Admin found a matching existing entry -- merge (delete the duplicate,
  // link this canonical track in its place).
  async function mergeIntoExisting(track: Track, duplicateTrackId: string) {
    if (!linkTargetArtist) return;
    const proceed = window.confirm(
      `Delete the duplicate entry and link "${track.title}" here instead? ` +
      `Any ratings or comments on that duplicate will be lost — only the version you're linking keeps its own. ` +
      `Old links to the duplicate will still work, redirecting here automatically.`
    );
    if (!proceed) return;
    setAdminBusy(true);
    const { error: err } = await supabase.rpc("admin_merge_track", {
      p_duplicate_track_id: duplicateTrackId,
      p_survivor_track_id: track.id,
      p_appearance_artist_id: linkTargetArtist.id,
    });
    setAdminBusy(false);
    if (err) { alert(err.message); return; }
    resetLinkPanel();
    load();
  }

  // No matching duplicate found (or admin confirmed there isn't one) --
  // just create a fresh cross-artist link.
  async function linkAsNewFeature(track: Track) {
    if (!linkTargetArtist) return;
    setAdminBusy(true);
    const { error: err } = await supabase.rpc("admin_add_track_appearance", { p_track_id: track.id, p_artist_id: linkTargetArtist.id });
    setAdminBusy(false);
    if (err) { alert(err.message); return; }
    resetLinkPanel();
    load();
  }

  async function unlinkFeature(trackId: string) {
    if (!window.confirm("Remove this track from this artist's page? (The track itself won't be deleted, just this cross-reference.)")) return;
    setAdminBusy(true);
    const { error: err } = await supabase.rpc("admin_remove_track_appearance", { p_track_id: trackId, p_artist_id: id });
    setAdminBusy(false);
    if (err) { alert(err.message); return; }
    load();
  }

  // If the main artist gets picked after a tag was already added, strip
  // that tag out -- the search exclusion above only prevents adding it
  // going forward, this catches the reverse order.
  useEffect(() => {
    if (!newTrackMainArtistId) return;
    setNewTrackFeaturedTags((prev) => prev.filter((t) => t.id !== newTrackMainArtistId));
  }, [newTrackMainArtistId]);

  useEffect(() => {
    const q = newTrackMainArtistSearch.trim();
    if (q.length < 2) { setNewTrackMainArtistResults([]); return; }
    const handle = setTimeout(async () => {
      const { data } = await supabase.from("artists").select("id, name").ilike("name", `%${q}%`).neq("id", id).limit(8);
      setNewTrackMainArtistResults(data ?? []);
    }, 300);
    return () => clearTimeout(handle);
  }, [newTrackMainArtistSearch, id]);

  function newTrackFeaturedTagPicker() {
    return (
      <div style={{ marginBottom: 10 }}>
        <FeaturedArtistPicker tags={newTrackFeaturedTags} onChange={setNewTrackFeaturedTags} excludeIds={[id, newTrackMainArtistId]} />
      </div>
    );
  }

  async function addTrack() {
    if (!newTrack.title.trim()) { alert("Enter a title."); return; }
    if (newTrack.is_featured && !newTrackMainArtistId) {
      alert("Since this track is marked as featured, select who the actual main artist is first.");
      return;
    }
    setAdminBusy(true);

    // The track's real "home" is always the primary artist -- if this
    // page's artist is just a guest, the home is whoever was selected as
    // the main artist, not the page we happen to be adding from.
    const homeArtistId = newTrack.is_featured ? newTrackMainArtistId : id;

    const { data: newTrackId, error: err } = await supabase.rpc("admin_add_track", {
      p_artist_id: homeArtistId,
      p_title: newTrack.title.trim(),
      p_spotify_url: newTrack.spotify_url,
      p_is_featured: false, // a track is always non-featured on its own home page, by definition
      p_is_official: newTrack.release_status === "released",
      p_has_audio: newTrack.has_audio,
      p_parent_track_id: newTrack.parent_track_id,
      p_aliases: newTrack.aliases,
      p_album: newTrack.album,
      p_track_number: newTrack.track_number ? parseInt(newTrack.track_number, 10) : null,
      p_release_date: newTrack.release_date || null,
      p_producers: newTrack.producers,
      p_featured_artists: newTrackFeaturedTags.map((a) => a.name).join(", "),
      p_genre: newTrack.genre,
      p_notes: newTrack.notes,
    });

    if (err) { setAdminBusy(false); alert(err.message); return; }

    if (newTrackId) {
      await supabase.rpc("admin_set_release_status", { p_track_id: newTrackId as string, p_status: newTrack.release_status });
      if (newTrack.is_featured) {
        // Link back to the (actually featured) artist whose page we added this from.
        await supabase.rpc("admin_add_track_appearance", { p_track_id: newTrackId as string, p_artist_id: id });
      }
      // Any other named featured artists -- real tag picks, link directly.
      await Promise.all(
        newTrackFeaturedTags.map((a) => supabase.rpc("admin_add_track_appearance", { p_track_id: newTrackId as string, p_artist_id: a.id }))
      );
    }

    setAdminBusy(false);
    setNewTrackFeaturedTags([]);
    setAddingTrack(false);
    setNewTrack({
      title: "", spotify_url: "", is_featured: false, is_official: false, has_audio: true, parent_track_id: "", featured_artists_text: "",
      aliases: "", album: "", track_number: "", release_date: "", producers: "", genre: "", notes: "", release_status: "unconfirmed",
    });
    setNewTrackPickerKey((k) => k + 1);
    setNewTrackMainArtistId("");
    setNewTrackMainArtistSearch("");
    await load();
    // A brand-new track was never in loadedDetailIds before now, so
    // load()'s "restore previously-loaded heavy details" pass has no way
    // to know it needs fetching -- load it explicitly so the info panel
    // (including featured-artist links) is correct immediately, not just
    // after a manual refresh.
    if (newTrackId) {
      await ensureTracksLoaded([newTrackId as string], true);
    }
  }

  function copyText(text: string) {
    navigator.clipboard.writeText(text);
  }

  function buildInfoLines(t: Track): [string, string][] {
    const lines: [string, string][] = [["Track Name", t.title]];
    if (t.aliases) lines.push(["Aliases", t.aliases]);
    // Always the track's true home artist, not whichever page it's being
    // viewed from -- for a cross-artist appearance, that's the artist it
    // was originally linked FROM, not the current page.
    const homeArtistName = t.isCrossAppearance ? t.homeArtistName : artist?.name;
    if (homeArtistName) lines.push(["Artist", homeArtistName]);
    if (t.album) lines.push(["Album", t.album]);
    if (t.track_number) lines.push(["Track Number", String(t.track_number)]);
    if (t.release_date) lines.push(["Release Date", t.release_date]);
    if (t.producers) lines.push(["Producers", t.producers]);
    // Real linked artists (from track_appearances), not the raw free-text
    // field -- that text is just an input for triggering auto-links, not
    // the source of truth for what's actually displayed.
    const realFeatured = linkedFeaturedArtists[t.id];
    if (realFeatured && realFeatured.length > 0) lines.push(["Featured Artists", realFeatured.map((a) => a.name).join(", ")]);
    if (t.genre) lines.push(["Genre", t.genre]);
    if (t.notes) lines.push(["Notes", t.notes]);
    if (trackCredits[t.id]) lines.push(["Added by", trackCredits[t.id]]);
    if (t.source) {
      const sourceName = SOURCE_NAMES[t.source] ?? t.source;
      lines.push(["Source", t.source_url ? `${sourceName} (${t.source_url})` : sourceName]);
    }
    return lines;
  }

  function copyAllInfo(t: Track) {
    const text = buildInfoLines(t).map(([label, value]) => `${label}: ${value}`).join("\n");
    copyText(text);
  }

  // Flagging a link now happens on its own page (see /submit?type=flag_link)
  // rather than blocking native prompts -- those get dismissed if you tab
  // away to go copy the correct link, which defeats the whole point.

  function startEdit(t: Track) {
    setEditingId(t.id);
    setEditFeaturedTags(linkedFeaturedArtists[t.id] ?? []);
    setEditDraft({
      title: t.title,
      spotify_url: t.spotify_url ?? "",
      is_featured: t.is_featured,
      is_official: t.is_official,
      has_audio: t.has_audio ?? true,
      parent_track_id: t.parent_track_id ?? "",
      aliases: t.aliases ?? "",
      track_number: t.track_number?.toString() ?? "",
      release_date: t.release_date ?? "",
      producers: t.producers ?? "",
      featured_artists: "",
      genre: t.genre ?? "",
      notes: t.notes ?? "",
      album: t.album ?? "",
      release_status: t.release_status ?? (t.is_official ? "released" : "unconfirmed"),
    });
  }

  async function saveEdit(trackId: string) {
    if (!editDraft) return;
    setAdminBusy(true);

    const { error: err } = await supabase.rpc("admin_update_track", {
      p_track_id: trackId,
      p_title: editDraft.title,
      p_spotify_url: editDraft.spotify_url,
      p_is_featured: editDraft.is_featured,
      p_is_official: editDraft.release_status === "released",
      p_has_audio: editDraft.has_audio,
      p_parent_track_id: editDraft.parent_track_id,
      p_aliases: editDraft.aliases,
      p_track_number: editDraft.track_number ? parseInt(editDraft.track_number, 10) : null,
      p_release_date: editDraft.release_date || null,
      p_producers: editDraft.producers,
      p_featured_artists: editFeaturedTags.map((a) => a.name).join(", "),
      p_genre: editDraft.genre,
      p_notes: editDraft.notes,
      p_album: editDraft.album,
    });

    if (err) { setAdminBusy(false); alert(err.message); return; }

    const { error: statusErr } = await supabase.rpc("admin_set_release_status", {
      p_track_id: trackId,
      p_status: editDraft.release_status,
    });
    if (statusErr) { setAdminBusy(false); alert(statusErr.message); return; }

    // Real tag picks, not text parsing -- diff against what was actually
    // linked before, and apply exactly the add/remove operations needed.
    const original = linkedFeaturedArtists[trackId] ?? [];
    const toAdd = editFeaturedTags.filter((a) => !original.some((o) => o.id === a.id));
    const toRemove = original.filter((o) => !editFeaturedTags.some((a) => a.id === o.id));
    await Promise.all([
      ...toAdd.map((a) => supabase.rpc("admin_add_track_appearance", { p_track_id: trackId, p_artist_id: a.id })),
      ...toRemove.map((o) => supabase.rpc("admin_remove_track_appearance", { p_track_id: trackId, p_artist_id: o.id })),
    ]);

    setAdminBusy(false);
    setEditingId(null);
    setEditDraft(null);
    load();
  }

  async function deleteTrack(t: Track, hasSubs: boolean) {
    const { data: appearances } = await supabase
      .from("track_appearances")
      .select("artist_id, artists!artist_id(name)")
      .eq("track_id", t.id);
    const appearanceCount = appearances?.length ?? 0;
    const appearanceNames = (appearances ?? []).map((a: any) => a.artists?.name).filter(Boolean).join(", ");

    let warning = `Delete "${t.title}"?`;
    if (hasSubs) warning += " Its alternate versions will be deleted too.";
    if (appearanceCount > 0) {
      warning += ` It's also linked as a feature on ${appearanceCount} other artist page${appearanceCount === 1 ? "" : "s"} (${appearanceNames}) — deleting it removes it from those too, not just here.`;
    }
    if (!window.confirm(warning)) return;
    setAdminBusy(true);
    const { error: err } = await supabase.rpc("admin_delete_track", { p_track_id: t.id });
    setAdminBusy(false);
    if (err) { alert(err.message); return; }
    load();
  }

  // Empty or nearly empty pages open the import panel straight away (once
  // per artist, so closing it sticks).
  const autoOpenedImportFor = useRef<string | null>(null);
  useEffect(() => {
    if (!tracks || !user || autoOpenedImportFor.current === id) return;
    autoOpenedImportFor.current = id;
    if (tracks.filter((t) => !t.isCrossAppearance).length <= 10) setImportOpen(true);
  }, [tracks, user, id]);

  async function requestCheck() {
    const { error: err } = await supabase.rpc("rpc_request_artist_check", { p_artist_id: id });
    if (err) { alert(err.message); return; }
    setCheckRequested(true);
  }

  // A version whose main song isn't on this page (e.g. someone's remix of
  // another artist's song, shown on the remixer's page) is listed as a main
  // song here, so it doesn't disappear.
  const pageTrackIds = new Set((tracks ?? []).map((t) => t.id));
  const isMainHere = (t: Track) => !t.parent_track_id || !pageTrackIds.has(t.parent_track_id);
  const mainTracks = tracks?.filter(isMainHere) ?? [];
  // Producers, labels and songwriters get a tab for the songs they made,
  // released or wrote for others ("produced", "released", "written").
  const creditRole = (() => {
    const n = { producer: 0, label: 0, writer: 0 };
    for (const t of tracks ?? []) if (t.credit_role) n[t.credit_role]++;
    const top = (Object.entries(n) as [keyof typeof n, number][]).sort((a, b) => b[1] - a[1])[0];
    return top[1] > 0 ? top[0] : null;
  })();
  const subsByParent: Record<string, Track[]> = {};
  (tracks ?? []).forEach((t) => {
    if (!isMainHere(t)) (subsByParent[t.parent_track_id as string] = subsByParent[t.parent_track_id as string] || []).push(t);
  });

  const passingMain = (() => {
    const list = mainTracks.filter((t) => trackPasses(t, owned, roleFilter, releaseFilter, collectedFilter));
    return [...list].sort((a, b) => a.title.localeCompare(b.title));
  })();
  const filteredMain = passingMain.filter((t) => !t.bare);
  const bareMain = passingMain.filter((t) => t.bare);

  const letterGroups: Record<string, Track[]> = {};
  filteredMain.forEach((t) => {
    const letter = letterOf(t.title);
    (letterGroups[letter] = letterGroups[letter] || []).push(t);
  });
  const sortedLetters = Object.keys(letterGroups).sort();

  // When actively searching within this artist, show a flat, alphabetized
  // list across main tracks AND sub-entries (matching title or aliases)
  // instead of the letter-grouped view.
  const trackSearchResults = (() => {
    const q = trackSearchQuery.trim().toLowerCase();
    if (!q || !tracks) return null;
    return tracks
      .filter((t) => trackPasses(t, owned, roleFilter, releaseFilter, collectedFilter))
      .filter((t) => t.title.toLowerCase().includes(q) || (t.aliases ?? "").toLowerCase().includes(q))
      .sort((a, b) => a.title.localeCompare(b.title));
  })();

  const confirmedCount = tracks?.filter((t) => t.spotify_url).length ?? 0;
  const collectedCount = tracks?.filter((t) => owned.has(t.id)).length ?? 0;
  const collectedPct = tracks && tracks.length > 0 ? Math.round((collectedCount / tracks.length) * 100) : 0;

  // Search results can span multiple (unexpanded) letter groups at once --
  // load their details directly rather than requiring the group to open.
  useEffect(() => {
    if (!trackSearchResults || trackSearchResults.length === 0) return;
    ensureTracksLoaded(trackSearchResults.map((t) => t.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackSearchQuery, tracks]);

  // Jump-to-track support: /artist/[id]?highlight=trackId auto-expands
  // that track's letter group and scrolls it into view -- used by the
  // review queue's "view track" links. If the id isn't found directly, it
  // may have been merged away -- check for a redirect before giving up,
  // so old shared links don't just dead-end.
  useEffect(() => {
    if (!tracks) return;
    const params = new URLSearchParams(window.location.search);
    const highlight = params.get("highlight");
    if (!highlight) return;

    async function resolveAndHighlight(trackId: string) {
      let target = tracks!.find((t) => t.id === trackId);

      if (!target) {
        const { data: redirect } = await supabase
          .from("track_redirects")
          .select("new_track_id")
          .eq("old_track_id", trackId)
          .maybeSingle();
        if (redirect?.new_track_id && redirect.new_track_id !== trackId) {
          router.replace(`/artist/${id}?highlight=${redirect.new_track_id}`);
          return;
        }
        return; // genuinely doesn't exist, nothing to redirect to
      }

      const anchorTitle = target.parent_track_id
        ? tracks!.find((t) => t.id === target!.parent_track_id)?.title ?? target.title
        : target.title;
      const letter = letterOf(anchorTitle);

      setArtistTab("songs");
      setOpenLetters((prev) => new Set(prev).add(letter));
      ensureLetterLoaded(letter);
      if (target.parent_track_id) {
        setOpenSubsFor((prev) => new Set(prev).add(target!.parent_track_id as string));
      }
      setHighlightedId(trackId);

      setTimeout(() => {
        document.getElementById(`track-${trackId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 150);
      setTimeout(() => setHighlightedId(null), 3500);
    }

    resolveAndHighlight(highlight);
  }, [tracks]);

  function toggleLetter(letter: string) {
    setOpenLetters((prev) => {
      const n = new Set(prev);
      if (n.has(letter)) {
        n.delete(letter);
      } else {
        n.add(letter);
        ensureLetterLoaded(letter);
      }
      return n;
    });
  }

  function trackRow(t: Track, isSub: boolean) {
    const isOwned = owned.has(t.id);
    const isToggling = togglingId === t.id;
    const myRating = myRatings[t.id];
    const hasRated = myRating !== undefined;
    const avg = avgRatings[t.id];
    const chipLabel = hasRated ? `your rating: ${myRating}/10` : "rate";
    const isRatingOpen = openRatingId === t.id;
    const isEditing = editingId === t.id;
    const subs = subsByParent[t.id] ?? [];
    // Suggested links only matter while the track has no link of its own.
    const matchCount = !t.spotify_url ? (candidatesByTrack[t.id]?.length ?? 0) : 0;
    const hasActions = canModerate || (!!user && !isAdmin);

    if (isEditing && editDraft) {
      return (
        <div key={t.id} id={`track-${t.id}`} style={{ marginLeft: isSub ? 30 : 0 }} className="comments-panel">
          <input className="search-input" style={{ marginBottom: 8 }} value={editDraft.title}
            onChange={(e) => setEditDraft({ ...editDraft, title: e.target.value })} placeholder="title" />
          <input className="search-input" style={{ marginBottom: 8 }} value={editDraft.spotify_url}
            onChange={(e) => setEditDraft({ ...editDraft, spotify_url: e.target.value })} placeholder="spotify url (optional)" />
          <div style={{ display: "flex", gap: 14, marginBottom: 10 }}>
            <label style={{ fontSize: "0.8rem", color: "var(--smoke)" }}>
              <input type="checkbox" checked={editDraft.is_featured} onChange={(e) => setEditDraft({ ...editDraft, is_featured: e.target.checked })} /> featured
            </label>
            <label style={{ fontSize: "0.8rem", color: "var(--smoke)", display: "flex", alignItems: "center", gap: 6 }}>
              status
              <select
                value={editDraft.release_status}
                onChange={(e) => setEditDraft({ ...editDraft, release_status: e.target.value, is_official: e.target.value === "released" })}
              >
                {RELEASE_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
              </select>
            </label>
          </div>
          <div className="comments-count" style={{ marginBottom: 6 }}>Make this a sub-version of:</div>
          <ParentTrackPicker
            key={`edit-parent-${t.id}`}
            tracks={mainTracks}
            excludeId={t.id}
            value={editDraft.parent_track_id}
            onChange={(pid) => setEditDraft({ ...editDraft, parent_track_id: pid })}
          />
          <div className="comments-count" style={{ marginBottom: 10, marginTop: 4 }}>
            {editDraft.parent_track_id ? "Will become a sub-version." : "Clear the box to keep it a main track."}
          </div>

          <div className="comments-count" style={{ marginBottom: 6, marginTop: 8 }}>Verbose info (optional)</div>
          <input className="search-input" style={{ width: "100%", marginBottom: 6 }} placeholder="Aliases (comma separated)"
            value={editDraft.aliases} onChange={(e) => setEditDraft({ ...editDraft, aliases: e.target.value })} />
          <div style={{ marginBottom: 6 }}>
            <AlbumAutocomplete
              idPrefix="edit"
              artistId={id}
              value={editDraft.album}
              onChange={(v) => setEditDraft({ ...editDraft, album: v })}
            />
          </div>
          <div style={{ display: "flex", gap: 8, marginBottom: 6 }}>
            <input className="search-input" style={{ flex: 1 }} type="number" id="edit-track-number" name="track-number" aria-label="Track number" placeholder="Track #"
              value={editDraft.track_number} onChange={(e) => setEditDraft({ ...editDraft, track_number: e.target.value })} />
            <DateDropdownPicker
              idPrefix="edit-release-date"
              value={editDraft.release_date}
              onChange={(v) => setEditDraft({ ...editDraft, release_date: v })}
            />
          </div>
          <input className="search-input" style={{ width: "100%", marginBottom: 6 }} placeholder="Producers"
            value={editDraft.producers} onChange={(e) => setEditDraft({ ...editDraft, producers: e.target.value })} />

          <div className="comments-count" style={{ marginBottom: 4 }}>Featured artists</div>
          <FeaturedArtistPicker tags={editFeaturedTags} onChange={setEditFeaturedTags} excludeIds={[id]} />

          <input className="search-input" style={{ width: "100%", marginBottom: 6 }} placeholder="Genre"
            value={editDraft.genre} onChange={(e) => setEditDraft({ ...editDraft, genre: e.target.value })} />
          <textarea className="comment-textarea" style={{ marginBottom: 10 }} placeholder="Notes"
            value={editDraft.notes} onChange={(e) => setEditDraft({ ...editDraft, notes: e.target.value })} />

          <button className="comment-post-btn" disabled={adminBusy} onClick={() => saveEdit(t.id)}>save</button>{" "}
          <button className="rating-clear" onClick={() => { setEditingId(null); setEditDraft(null); }}>cancel</button>
        </div>
      );
    }

    return (
      <div
        key={t.id}
        id={`track-${t.id}`}
        style={{
          marginLeft: isSub ? 30 : 0,
          background: highlightedId === t.id ? "rgba(255,255,255,0.08)" : "transparent",
          transition: "background 1.2s ease",
          position: "relative",
        }}
      >
        <div className="track-row" data-st={releaseLabel(t)} onClick={() => toggleOwned(t.id)} style={{ opacity: isToggling ? 0.5 : 1 }}>
          <div className={`sigil ${isOwned ? "owned" : ""}`}>{isOwned ? "✓" : ""}</div>
          <span className={`track-title ${isOwned ? "owned" : ""}`}>{t.title}</span>
          {t.credit_role
            ? <span className="feature-tag">{CREDIT_LABEL[t.credit_role]}</span>
            : t.is_featured && <span className="feature-tag">featured</span>}
          <span className={`feature-tag st st-${releaseLabel(t)}`}>{releaseLabel(t)}</span>
          {authenticity[t.id] && ["rumored", "teased", "snippet", "leaked"].includes(releaseLabel(t)) && (() => {
            const v = authenticity[t.id];
            const total = v.real + v.fake;
            if (!v.disputed && total < 3) return null;
            return (
              <Link
                href={`/song/${t.id}`}
                className={`feature-tag ${v.disputed ? "disputed-tag" : ""}`}
                style={{ textDecoration: "none" }}
                title={`${v.real} say real, ${v.fake} say fake`}
                onClick={(e) => e.stopPropagation()}
              >
                {v.disputed ? "disputed" : `${Math.round((v.real / total) * 100)}% real`}
              </Link>
            );
          })()}
          {t.isCrossAppearance && (
            <Link
              href={`/artist/${t.homeArtistId}`}
              className="feature-tag"
              style={{ textDecoration: "none" }}
              onClick={(e) => e.stopPropagation()}
            >
              featured via {t.homeArtistName}
            </Link>
          )}
          <span className="track-row-actions">
            {t.spotify_url && (
              <a className="listen-link" href={t.spotify_url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>listen</a>
            )}
            {!isAdmin && (
              <button className={`rating-chip ${hasRated ? "rated" : ""}`} title={hasRated ? `Your rating: ${myRating}/10` : "Rate this song"}
                onClick={(e) => { e.stopPropagation(); setOpenRatingId(isRatingOpen ? null : t.id); }}>
                {hasRated ? `★ ${myRating}` : "rate"}
              </button>
            )}
            <button
              className={`rating-chip ${openMoreId === t.id ? "rated" : ""}`}
              aria-expanded={openMoreId === t.id}
              aria-label={`Info, comments and more for ${t.title}`}
              title="Info, comments and more"
              onClick={(e) => { e.stopPropagation(); if (openMoreId === t.id) setOpenMoreId(null); else { setOpenMoreId(t.id); setPanelTab("info"); } }}
            >
              {openMoreId === t.id ? "×" : "⋯"}
              {matchCount > 0 && <span className="row-badge">{matchCount}</span>}
            </button>
          </span>
        </div>
        {openMoreId === t.id && (
          <div className="track-panel" onClick={(e) => e.stopPropagation()}>
            <div className="track-panel-tabs" role="tablist">
              {(["info", "comments", ...(hasActions ? ["actions"] : []), ...(matchCount > 0 ? ["links"] : [])] as PanelTab[]).map((tab) => (
                <button key={tab} role="tab" aria-selected={panelTab === tab} className={`track-panel-tab ${panelTab === tab ? "on" : ""}`}
                  onClick={() => setPanelTab(tab)}>
                  {tab === "links" ? `possible links (${matchCount})` : tab === "actions" ? (canModerate ? "edit" : "suggest / report") : tab}
                </button>
              ))}
              <Link href={`/song/${t.id}`} className="track-panel-tab">song page →</Link>
            </div>
            {panelTab === "info" && (
          <div className="comments-panel" onClick={(e) => e.stopPropagation()}>
            <div className="comments-header">
              <div className="comments-count">
                {t.source ? (
                  <>Song info from <a href={t.source_url || SOURCE_HOMES[t.source] || "#"} target="_blank" rel="noopener noreferrer"
                    className="text-link">{SOURCE_NAMES[t.source] ?? t.source}</a></>
                ) : "Track info"}
              </div>
              <button className="comment-action-btn" onClick={() => copyAllInfo(t)}>copy all</button>
            </div>
            {t.spotify_url && embedFor(t.spotify_url) && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "4px 0 8px" }}>
                <InlinePlayer url={t.spotify_url} />
              </div>
            )}
            {buildInfoLines(t).map(([label, value]) => (
              <div key={label} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, padding: "6px 0", borderBottom: "1px solid var(--hair)" }}>
                <div style={{ flex: 1 }}>
                  <div className="comment-meta" style={{ marginBottom: 2 }}>{label}</div>
                  {label === "Featured Artists" && linkedFeaturedArtists[t.id] ? (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {linkedFeaturedArtists[t.id].map((a) => (
                        <Link
                          key={a.id}
                          href={`/artist/${a.id}`}
                          className="feature-tag"
                          style={{ textDecoration: "none" }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {a.name}
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <div className="comment-body" style={{ fontSize: "0.82rem" }}>{value}</div>
                  )}
                </div>
                <button className="comment-action-btn" onClick={() => copyText(value)}>copy</button>
              </div>
            ))}
          </div>
            )}
            {panelTab === "comments" && (
          <div onClick={(e) => e.stopPropagation()}><TrackComments trackId={t.id} /></div>
            )}
            {panelTab === "actions" && hasActions && (
          <div className="comments-panel track-actions" onClick={(e) => e.stopPropagation()}>
            {user && !isAdmin && (!isSub || !canModerate) && (
              <div className="track-actions-group">
                <span className="comment-meta track-actions-label">Contribute</span>
                {user && !isAdmin && !isSub && (
                  <a
                    href={`/submit?type=new_version&artist_id=${id}&parent_track_id=${t.id}&parent_title=${encodeURIComponent(t.title)}`}
                    className="rating-chip"
                  >
                    + alt version
                  </a>
                )}
                {user && !canModerate && (
                  <a
                    href={`/submit?type=correction&artist_id=${id}&track_id=${t.id}&track_title=${encodeURIComponent(t.title)}&current_url=${encodeURIComponent(t.spotify_url ?? "")}&current_featured=${t.is_featured}&current_official=${t.is_official}&current_parent_id=${t.parent_track_id ?? ""}&current_parent_title=${encodeURIComponent(t.parent_track_id ? (mainTracks.find((mt) => mt.id === t.parent_track_id)?.title ?? "") : "")}&current_aliases=${encodeURIComponent(t.aliases ?? "")}&current_track_number=${t.track_number ?? ""}&current_release_date=${t.release_date ?? ""}&current_producers=${encodeURIComponent(t.producers ?? "")}&current_featured_artist_tags=${encodeURIComponent(JSON.stringify(linkedFeaturedArtists[t.id] ?? []))}&current_genre=${encodeURIComponent(t.genre ?? "")}&current_notes=${encodeURIComponent(t.notes ?? "")}&current_album=${encodeURIComponent(t.album ?? "")}`}
                    className="rating-chip"
                  >
                    suggest edit
                  </a>
                )}
              </div>
            )}
            {user && !canModerate && (t.spotify_url || !t.isCrossAppearance) && (
              <div className="track-actions-group">
                <span className="comment-meta track-actions-label">Report</span>
                {t.spotify_url && (
                  <a
                    href={`/submit?type=flag_link&artist_id=${id}&track_id=${t.id}&track_title=${encodeURIComponent(t.title)}&current_url=${encodeURIComponent(t.spotify_url)}`}
                    className="rating-chip"
                  >
                    wrong link
                  </a>
                )}
                {!t.isCrossAppearance && (
                  <a
                    href={`/submit?type=flag_deletion&artist_id=${id}&track_id=${t.id}&track_title=${encodeURIComponent(t.title)}`}
                    className="rating-chip"
                  >
                    shouldn&apos;t be here
                  </a>
                )}
                <a
                  href={`/takedown?url=${encodeURIComponent(`https://static-cuts.com/song/${t.id}`)}`}
                  className="rating-chip"
                  title="For rights holders: ask for this song to be taken down."
                >
                  takedown request
                </a>
              </div>
            )}
            {canModerate && (
              <div className="track-actions-group">
                <span className="comment-meta track-actions-label">{isAdmin ? "Admin" : "Moderator"}</span>
                {!t.isCrossAppearance && (
                  <>
                    <button className="rating-chip" onClick={() => { setOpenMoreId(null); startEdit(t); }}>edit</button>
                    <button
                      className="rating-chip"
                      onClick={() => { if (linkingTrackId === t.id) { resetLinkPanel(); } else { resetLinkPanel(); setLinkingTrackId(t.id); } }}
                    >
                      link to another artist
                    </button>
                    <button className="rating-chip danger" onClick={() => deleteTrack(t, subs.length > 0)}>delete</button>
                  </>
                )}
                {t.isCrossAppearance && (
                  <button className="rating-chip danger" onClick={() => unlinkFeature(t.id)}>remove from this page</button>
                )}
              </div>
            )}
          </div>
            )}
            {panelTab === "links" && matchCount > 0 && (
          <div className="comments-panel" onClick={(e) => e.stopPropagation()}>
            <div className="comments-count" style={{ marginBottom: 8 }}>
              Unconfirmed suggestions from web searches and ChatGPT. Check one out, and if it&apos;s
              genuinely this track, suggest it below (goes through the normal review process).
            </div>
            {[...(candidatesByTrack[t.id] ?? [])]
              .sort((a, b) => (candidateScores[b.id] ?? 0) - (candidateScores[a.id] ?? 0))
              .map((c) => {
                const suggested = suggestedIds.has(t.id + c.url);
                const score = candidateScores[c.id] ?? 0;
                const myVote = myCandidateVotes[c.id];
                return (
                  <div key={c.id} className="comment-item">
                    <div className="comment-body" style={{ fontSize: "0.8rem" }}>{c.title ?? c.url}</div>
                    <div className="comment-meta">
                      {c.source_domain}
                      {c.source === "chatgpt" && <> · via ChatGPT</>}
                      {c.source === "youtube" && <> · via YouTube search{c.link_kind === "official" ? " (artist's channel)" : ""}</>}
                      {c.suggested_status && <> · looks {c.suggested_status}</>}
                      {c.album && <> · {c.album}</>}
                      {c.release_date && <> · {c.release_date}</>}
                    </div>
                    {c.notes && <div className="comment-meta" style={{ fontStyle: "italic" }}>{c.notes}</div>}
                    {playingCandidate === c.id && embedFor(c.url) && (
                      <div className="inline-player">
                        <iframe src={embedFor(c.url)!.src} height={embedFor(c.url)!.height} loading="lazy" title="Preview"
                          allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" />
                      </div>
                    )}
                    <div className="comment-actions">
                      {!isAdmin && (<>
                      <button
                        className={`comment-action-btn ${myVote === 1 ? "voted" : ""}`}
                        onClick={() => voteOnCandidate(c.id, 1)}
                      >
                        ▲
                      </button>
                      <span className="comment-meta" style={{ margin: 0 }}>{score}</span>
                      <button
                        className={`comment-action-btn ${myVote === -1 ? "voted" : ""}`}
                        onClick={() => voteOnCandidate(c.id, -1)}
                      >
                        ▼
                      </button>
                      </>)}
                      {embedFor(c.url) && (
                        <button className={`comment-action-btn ${playingCandidate === c.id ? "voted" : ""}`}
                          onClick={() => setPlayingCandidate(playingCandidate === c.id ? null : c.id)}>
                          {playingCandidate === c.id ? "■ stop" : "▶ play"}
                        </button>
                      )}
                      <a className="comment-action-btn" href={c.url} target="_blank" rel="noopener noreferrer">view</a>
                      {canModerate && (
                        <button className="comment-action-btn" onClick={() => applyCandidate(t, c)}>use this link</button>
                      )}
                      {isAdmin ? null : suggested ? (
                        <span className="comment-action-btn voted">suggested ✓</span>
                      ) : (
                        <button className="comment-action-btn" onClick={() => suggestCandidate(t, c)}>
                          suggest as link
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
            )}
          </div>
        )}
        {isRatingOpen && (
          <div className="rating-popover" onClick={(e) => e.stopPropagation()}>
            <div className="rp-label">
              {hasRated ? (avg ? `community avg: ${avg.avg}/10 (${avg.count} rating${avg.count === 1 ? "" : "s"})` : "no other ratings yet") : "rate to see the community average"}
            </div>
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
              <button key={n} className={`rating-num ${myRating === n ? "selected" : ""}`} onClick={() => setRating(t.id, n)}>{n}</button>
            ))}
            {hasRated && <button className="rating-clear" onClick={() => clearRating(t.id)}>clear rating</button>}
          </div>
        )}
        {linkingTrackId === t.id && !linkTargetArtist && (
          <div className="comments-panel" onClick={(e) => e.stopPropagation()}>
            <div className="comments-count" style={{ marginBottom: 8 }}>
              Step 1: which artist should &quot;{t.title}&quot; also appear under?
            </div>
            <input
              className="search-input"
              style={{ width: "100%" }}
              placeholder="Search artists…"
              value={artistSearch}
              onChange={(e) => setArtistSearch(e.target.value)}
              autoFocus
            />
            {artistSearch.trim().length >= 2 && (
              <div style={{ marginTop: 8 }}>
                {artistResults.map((a) => (
                  <div
                    key={a.id}
                    className="comment-item"
                    style={{ cursor: "pointer", padding: "8px 6px" }}
                    onClick={() => chooseLinkArtist(a)}
                  >
                    <span className="comment-body" style={{ fontSize: "0.82rem" }}>{a.name}</span>
                  </div>
                ))}
                {artistResults.length === 0 && (
                  <div className="comment-item" style={{ cursor: "pointer", padding: "8px 6px" }} onClick={async () => {
                    const created = await createArtistOnTheFly(artistSearch.trim());
                    if (created) chooseLinkArtist(created);
                  }}>
                    <span className="comment-body" style={{ fontSize: "0.82rem" }}>+ create artist &quot;{artistSearch.trim()}&quot;</span>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {linkingTrackId === t.id && linkTargetArtist && (
          <div className="comments-panel" onClick={(e) => e.stopPropagation()}>
            <div className="comments-count" style={{ marginBottom: 8 }}>
              Step 2: does {linkTargetArtist.name} already have a separate entry for this track?
              Search their tracks to find and merge it — or confirm there&apos;s no match.
            </div>
            <input
              className="search-input"
              style={{ width: "100%" }}
              placeholder={`Search ${linkTargetArtist.name}'s tracks…`}
              value={targetTrackSearch}
              onChange={(e) => setTargetTrackSearch(e.target.value)}
              autoFocus
            />
            {targetTrackSearch.trim().length >= 2 && (
              <div style={{ marginTop: 8 }}>
                {targetTrackResults.map((r) => (
                  <div
                    key={r.id}
                    className="comment-item"
                    style={{ cursor: "pointer", padding: "8px 6px" }}
                    onClick={() => mergeIntoExisting(t, r.id)}
                  >
                    <span className="comment-body" style={{ fontSize: "0.82rem" }}>{r.title}</span>
                    <div className="comment-meta">click to merge into this one</div>
                  </div>
                ))}
                {targetTrackResults.length === 0 && <div className="comments-count">No matches found.</div>}
              </div>
            )}
            <div style={{ marginTop: 10, display: "flex", gap: 8 }}>
              <button className="comment-post-btn" disabled={adminBusy} onClick={() => linkAsNewFeature(t)}>
                no match — link as new feature
              </button>
              <button className="rating-clear" onClick={() => setLinkTargetArtist(null)}>back</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const accentStyle = artistColour
    ? ({ "--accent": accentCss(artistColour, typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "light") } as CSSProperties)
    : undefined;

  const mainSongs = (tracks ?? []).filter((t) => !t.parent_track_id && !t.isCrossAppearance);
  const unreleasedCount = mainSongs.filter((t) => UNRELEASED.includes(t.release_status ?? (t.is_official ? "released" : "unconfirmed"))).length;
  // Projects = official full albums (mostly released, 6+ songs). Unreleased
  // tapes and song eras live on the Eras page.
  // Projects = official albums and EPs (from Deezer), newest first.
  const projects = projectList ?? [];
  const activeSince = latestSongs?.since ?? null;
  const latest = latestSongs?.latest ?? [];
  const shortDate = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.slice(0, 4) !== String(new Date().getFullYear()) ? { year: "numeric" } : {}) });
  const IconDots = <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>;
  const IconShare = <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 5l7 6-7 6v-3.5c-5 0-8.5 1.5-11 5 1-5 4-9.5 11-10.5z" /></svg>;
  const projectTile = (e: Project) => (
    <div key={e.id} className="ap-project-cell">
    <Link href={`/album/${e.id}`} className="ap-project">
      <span className="ap-project-art">
        {e.cover
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={thumb(e.cover)} alt="" loading="lazy" />
          : <span className="ap-project-blank">SC//</span>}
        {e.score != null && e.rated >= 3 && <span className="ap-project-score">{Number(e.score).toFixed(1)}</span>}
      </span>
      <span className="ap-project-name">{e.title}</span>
      <span className="ap-project-meta">{[e.kind === "ep" ? "EP" : "Album", e.date?.slice(0, 4), e.songs ? `${e.songs} songs` : null].filter(Boolean).join(" · ")}</span>
    </Link>
    {/* Deluxe / anniversary editions are combined into this album. */}
    {(e.editions ?? []).length > 0 && (
      <span className="ap-editions" title={(e.editions ?? []).map((x) => x.title).join(", ")}>
        incl. {(e.editions ?? []).length === 1 ? e.editions![0].label : `${e.editions!.length} editions`}
      </span>
    )}
    </div>
  );


  return (
    <div className="wrap artist-page" style={accentStyle}>

      {error && (
        <div className="empty-state error" style={{ marginTop: 18 }}>
          Couldn&apos;t load this artist: <b>{error}</b>
        </div>
      )}

      {!error && !artist && children}

      {!error && artist && (
        <>
          {editingArtistName ? (
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
              <input
                autoFocus
                className="search-input"
                style={{ fontSize: "1.4rem", padding: "6px 10px", width: 320 }}
                value={artistNameDraft}
                onChange={(e) => setArtistNameDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") saveArtistName(); if (e.key === "Escape") setEditingArtistName(false); }}
              />
              <button className="tab active" disabled={adminBusy} onClick={saveArtistName}>save</button>
              <button className="tab" onClick={() => setEditingArtistName(false)}>cancel</button>
            </div>
          ) : (
            <>
              <ArtistHero artistId={id} name={artist.name} aliases={aliases} genres={genreTags.slice(0, 3).map((g) => g.tag)} onColour={setArtistColour}>
                <div className="ah2-stats">
                  <div><strong>{tracks ? mainSongs.length.toLocaleString("en-GB") : "…"}</strong><span>songs</span></div>
                  <div><strong>{tracks ? unreleasedCount.toLocaleString("en-GB") : "…"}</strong><span>unreleased</span></div>
                  <div><strong>{projectList ? projects.length : "…"}</strong><span>projects</span></div>
                  {activeSince && <div><strong>{activeSince.slice(0, 4)}</strong><span>active</span></div>}
                </div>
              </ArtistHero>
              <div className="ap-about">
                <ArtistAbout artistId={id} artistName={artist.name} isAdmin={isAdmin} canModerate={canModerate} hidePhoto />
              </div>
            </>
          )}
          <div className="artist-actions ah2-actions">
            {!isAdmin && (
              <button className={`tab ah2-follow ${isFollowing ? "on" : ""}`} disabled={followBusy} onClick={toggleFollow} aria-pressed={isFollowing}>
                {isFollowing ? "✓ Following" : "+ Follow"}
              </button>
            )}
            {!isAdmin && isFollowing && (
              <div className="ah2-alert-wrap">
                <button className={`tab sp-icon-btn ${followAlert === "instant" ? "active" : ""}`} aria-haspopup="menu" aria-expanded={alertMenu}
                  aria-label={`Alerts for this artist: ${followAlert === "instant" ? "instant" : followAlert === "daily" ? "daily round-up" : "off"}`}
                  title="When to tell you about new songs, leaks and releases" onClick={() => setAlertMenu(!alertMenu)}>
                  <svg viewBox="0 0 24 24" width="22" height="22" fill={followAlert === "instant" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                    {followAlert === "off" && <path d="M3 3l18 18" />}
                  </svg>
                </button>
                {alertMenu && (
                  <div className="ah2-alert-menu" role="menu">
                    {([["instant", "Instant", "a leak, snippet or release as it happens"], ["daily", "Daily round-up", "one message a day"], ["off", "Off", "no alerts for this artist"]] as const).map(([v, label, sub]) => (
                      <button key={v} role="menuitemradio" aria-checked={followAlert === v} className={followAlert === v ? "on" : undefined}
                        onClick={async () => {
                          setFollowAlert(v); setAlertMenu(false);
                          await supabase.rpc("rpc_set_follow_alert", { p_artist: id, p_alert: v });
                        }}>
                        <strong>{followAlert === v ? "✓ " : ""}{label}</strong><span>{sub}</span>
                      </button>
                    ))}
                    {followAlert === "instant" && user && <AlertFilters artistId={id} userId={user.id} />}
                  </div>
                )}
              </div>
            )}
            {!isAdmin && <ExportArtist artistId={id} name={artist.name} />}
            {producerCredit && (
              <Link href={`/producer/${encodeURIComponent(producerCredit.name)}`} className="tab" title={`${producerCredit.songs} songs produced`}>
                Producer page →
              </Link>
            )}
            <MyArtistCard artistId={id} name={artist.name} />
            <ShareButton title={`${artist.name} · Static-Cuts//`} path={`/artist/${id}`} className="tab sp-icon-btn" ariaLabel="Share" label={IconShare}
              fileName={`static-cuts-${id}`} storyKey={`${artist.name}:${tracks?.length ?? 0}`} story={async () => {
              const { data: a } = await supabase.from("artists").select("image_url").eq("id", id).maybeSingle();
              const main = (tracks ?? []).filter((x) => !x.parent_track_id);
              const leaked = main.filter((x) => x.release_status === "leaked").length;
              const unreleased = main.filter((x) => x.release_status && !["released", "unconfirmed"].includes(x.release_status)).length;
              return {
                kicker: "the full discography",
                title: artist.name,
                imageUrl: (a as { image_url?: string | null } | null)?.image_url ?? null,
                round: true,
                lines: [`${main.length.toLocaleString("en-GB")} songs`, ...(unreleased ? [`${unreleased.toLocaleString("en-GB")} unreleased`] : []), ...(leaked ? [`${leaked.toLocaleString("en-GB")} leaked`] : [])],
                footer: `static-cuts.com/artist/${id}`,
              };
            }} />
            <button className={`tab sp-icon-btn ${headerMore ? "active" : ""}`} aria-label="More" aria-expanded={headerMore} onClick={() => setHeaderMore(!headerMore)}>
              {IconDots}
            </button>
          </div>
          {headerMore && (
            <div className="artist-actions artist-more">
              {user && !canModerate && (
                <a href={`/submit?artist_id=${id}&artist_name=${encodeURIComponent(artist.name)}`} className="tab">
                  + suggest track
                </a>
              )}
              {user && !isAdmin && (
                <button
                  className={`tab ${checkRequested ? "active" : ""}`}
                  disabled={checkRequested}
                  title="Moves this artist up the queue so it gets checked for new music soon."
                  onClick={requestCheck}
                >
                  {checkRequested ? "✓ requested" : "request check"}
                </button>
              )}
              {(user || isAdmin) && tracks && (
                <button className={`tab ${importOpen ? "active" : ""}`} onClick={() => setImportOpen(!importOpen)}>
                  import songs
                </button>
              )}
              {user && !isAdmin && (
                <a
                  href={chatGptLinksUrl(id, artist.name)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="tab"
                  title="Opens ChatGPT to look for listen links for this artist's songs. Needs the Static-Cuts connector (see settings)."
                >
                  find links ↗
                </a>
              )}
              {user && !isAdmin && (
                <button className={`tab ${sameOpen ? "active" : ""}`} title="Report that this page and another one are the same artist."
                  onClick={() => setSameOpen(!sameOpen)}>
                  same artist as…
                </button>
              )}
            </div>
          )}
          {user && !isAdmin && headerMore && sameOpen && (
            <MergeArtist mode="report" artistId={id} artistName={artist.name} onClose={() => setSameOpen(false)} />
          )}
          {isAdmin && (
            <div className="artist-actions artist-admin">
              <span className="review-toolbar-label">admin</span>
              <button className="tab" onClick={() => { setArtistNameDraft(artist.name); setEditingArtistName(true); }}>edit name</button>
              <button className={`tab ${addingTrack ? "active" : ""}`} onClick={() => setAddingTrack(!addingTrack)}>
                {addingTrack ? "cancel add track" : "+ add track"}
              </button>
              <Link href={`/admin/tracklist?artist=${id}`} className="tab">paste tracklist</Link>
              <button className={`tab ${aliasesOpen ? "active" : ""}`}
                onClick={() => { setAliasDraft(aliases.join(", ")); setAliasError(null); setAliasesOpen(!aliasesOpen); }}>
                nicknames{aliases.length ? ` (${aliases.length})` : ""}
              </button>
              <button className={`tab ${profilesOpen ? "active" : ""}`} onClick={() => setProfilesOpen(!profilesOpen)}>
                profiles{profileCount ? ` (${profileCount}/5)` : ""}
              </button>
              <span className="artist-actions-spacer" />
              <button className={`tab ${mergeOpen ? "active" : ""}`} onClick={() => setMergeOpen(!mergeOpen)}>merge into…</button>
              <button className="tab danger-tab" disabled={adminBusy} onClick={deleteArtist}>delete artist</button>
            </div>
          )}
          {isAdmin && mergeOpen && <MergeArtist artistId={id} artistName={artist.name} onClose={() => setMergeOpen(false)} />}
          {isAdmin && aliasesOpen && (
            <div className="comments-panel" style={{ maxWidth: 520, marginBottom: 14 }}>
              <div className="comment-meta" style={{ marginBottom: 6 }}>
                Other names this artist goes by, separated by commas (e.g. Ye, Yeezy). Search finds them by these, and
                imports and guest features under these names go to this page.
              </div>
              <input className="search-input" style={{ width: "100%", marginBottom: 8 }} value={aliasDraft}
                onChange={(e) => setAliasDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveAliases()} />
              <button className="comment-post-btn" onClick={saveAliases}>save</button>{" "}
              <button className="rating-clear" onClick={() => setAliasesOpen(false)}>cancel</button>
              {aliasError && <div className="comment-meta error-text" style={{ marginTop: 6 }}>{aliasError}</div>}
            </div>
          )}
          {isAdmin && <AdminModeNote what="follow, collect, rate, comment or suggest" />}
          {!isAdmin && canModerate && (
            <div className="artist-actions artist-admin">
              <span className="review-toolbar-label">moderator</span>
              <button className={`tab ${addingTrack ? "active" : ""}`} onClick={() => setAddingTrack(!addingTrack)}>
                {addingTrack ? "cancel add track" : "+ add track"}
              </button>
            </div>
          )}
          {isAdmin && (
            <ArtistProfiles artistId={id} artistName={artist.name} open={profilesOpen} onLinkedCount={setProfileCount} />
          )}
          {tracks && (
            <ImportPanel
              artistId={id}
              artistName={artist.name}
              trackCount={tracks.filter((t) => !t.isCrossAppearance).length}
              signedIn={!!user || isAdmin}
              onImported={load}
              open={importOpen}
              onClose={() => setImportOpen(false)}
            />
          )}
          {addingTrack && canModerate && (
            <div className="comments-panel" style={{ maxWidth: 480, marginBottom: 20 }}>
              <input className="search-input" style={{ width: "100%", marginBottom: 8 }} placeholder="Title"
                value={newTrack.title} onChange={(e) => setNewTrack({ ...newTrack, title: e.target.value })} />
              <input className="search-input" style={{ width: "100%", marginBottom: 8 }} placeholder="Listen link (optional)"
                value={newTrack.spotify_url} onChange={(e) => setNewTrack({ ...newTrack, spotify_url: e.target.value })} />
              <div style={{ display: "flex", gap: 14, marginBottom: 10 }}>
                <label style={{ fontSize: "0.8rem", color: "var(--smoke)" }}>
                  <input type="checkbox" checked={newTrack.is_featured} onChange={(e) => setNewTrack({ ...newTrack, is_featured: e.target.checked })} /> featured
                </label>
                <label style={{ fontSize: "0.8rem", color: "var(--smoke)" }}>
                  status{" "}
                  <select
                    value={newTrack.release_status}
                    onChange={(e) => setNewTrack({ ...newTrack, release_status: e.target.value, is_official: e.target.value === "released" })}
                  >
                    {RELEASE_STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
                  </select>
                </label>
              </div>
              {newTrack.is_featured ? (
                <div style={{ marginBottom: 10 }}>
                  <div className="comments-count" style={{ marginBottom: 6 }}>
                    Since {artist?.name} is just featured here, who&apos;s the actual main artist?
                  </div>
                  <div style={{ position: "relative" }}>
                    <input
                      className="search-input"
                      style={{ width: "100%" }}
                      placeholder="Search artists…"
                      value={newTrackMainArtistSearch}
                      onChange={(e) => { setNewTrackMainArtistSearch(e.target.value); setNewTrackMainArtistId(""); }}
                    />
                    {newTrackMainArtistSearch.trim().length >= 2 && !newTrackMainArtistId && (
                      <div className="autosuggest-dropdown" style={{ position: "absolute", zIndex: 5, width: "100%", maxHeight: 180, overflowY: "auto", padding: "6px 4px" }}>
                        {newTrackMainArtistResults.map((a) => (
                          <div key={a.id} className="comment-item" style={{ cursor: "pointer", padding: "8px 6px" }}
                            onClick={() => { setNewTrackMainArtistId(a.id); setNewTrackMainArtistSearch(a.name); }}>
                            <span className="comment-body" style={{ fontSize: "0.82rem" }}>{a.name}</span>
                          </div>
                        ))}
                        {newTrackMainArtistResults.length === 0 && (
                          <div className="comment-item" style={{ cursor: "pointer", padding: "8px 6px" }} onClick={async () => {
                            const created = await createArtistOnTheFly(newTrackMainArtistSearch.trim());
                            if (created) { setNewTrackMainArtistId(created.id); setNewTrackMainArtistSearch(created.name); }
                          }}>
                            <span className="comment-body" style={{ fontSize: "0.82rem" }}>+ create artist &quot;{newTrackMainArtistSearch.trim()}&quot;</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  {newTrackMainArtistId && (
                    <div className="comments-count" style={{ marginTop: 4, marginBottom: 8 }}>
                      Will be added under {newTrackMainArtistSearch}, and linked here as a feature.
                    </div>
                  )}
                  <div className="comments-count" style={{ marginBottom: 4 }}>Any other featured artists on this one? (optional)</div>
                  {newTrackFeaturedTagPicker()}
                </div>
              ) : (
                <div style={{ marginBottom: 10 }}>
                  <div className="comments-count" style={{ marginBottom: 4 }}>Featured artists, if any (optional)</div>
                  {newTrackFeaturedTagPicker()}
                </div>
              )}
              <div className="comments-count" style={{ marginBottom: 6 }}>Sub-version of (optional):</div>
              <ParentTrackPicker
                key={`new-parent-${newTrackPickerKey}`}
                tracks={mainTracks}
                value={newTrack.parent_track_id}
                onChange={(pid) => setNewTrack({ ...newTrack, parent_track_id: pid })}
                maxHeight={200}
              />

              <div className="comments-count" style={{ marginBottom: 6, marginTop: 10 }}>Verbose info (optional)</div>
              <input className="search-input" style={{ width: "100%", marginBottom: 6 }} placeholder="Aliases (comma separated)"
                value={newTrack.aliases} onChange={(e) => setNewTrack({ ...newTrack, aliases: e.target.value })} />
              <div style={{ marginBottom: 6 }}>
                <AlbumAutocomplete
                  idPrefix="new-track"
                  artistId={newTrack.is_featured ? (newTrackMainArtistId || null) : id}
                  value={newTrack.album}
                  onChange={(v) => setNewTrack({ ...newTrack, album: v })}
                />
              </div>
              <div style={{ display: "flex", gap: 8, marginBottom: 6 }}>
                <input className="search-input" style={{ flex: 1 }} type="number" id="new-track-number" name="track-number" aria-label="Track number" placeholder="Track #"
                  value={newTrack.track_number} onChange={(e) => setNewTrack({ ...newTrack, track_number: e.target.value })} />
                <DateDropdownPicker
                  idPrefix="new-track-release-date"
                  value={newTrack.release_date}
                  onChange={(v) => setNewTrack({ ...newTrack, release_date: v })}
                />
              </div>
              <input className="search-input" style={{ width: "100%", marginBottom: 6 }} placeholder="Producers"
                value={newTrack.producers} onChange={(e) => setNewTrack({ ...newTrack, producers: e.target.value })} />
              <input className="search-input" style={{ width: "100%", marginBottom: 6 }} placeholder="Genre"
                value={newTrack.genre} onChange={(e) => setNewTrack({ ...newTrack, genre: e.target.value })} />
              <textarea className="comment-textarea" style={{ marginBottom: 10 }} placeholder="Notes"
                value={newTrack.notes} onChange={(e) => setNewTrack({ ...newTrack, notes: e.target.value })} />

              <button className="comment-post-btn" disabled={adminBusy} onClick={addTrack} style={{ marginTop: 10 }}>
                {adminBusy ? "…" : "add track"}
              </button>
            </div>
          )}
          <nav className="ap-tabs" aria-label="Artist sections">
            {([["overview", "Overview"], ["songs", "Songs"], ["projects", "Projects"]] as const).map(([k, label]) => (
              <button key={k} className={artistTab === k ? "on" : undefined} aria-pressed={artistTab === k} onClick={() => setArtistTab(k)}>{label}</button>
            ))}
            <button className={artistTab === "eras" ? "on" : undefined} aria-pressed={artistTab === "eras"} onClick={() => { setEraFocus(null); setArtistTab("eras"); }}>Eras</button>
            <button className={artistTab === "collabs" ? "on" : undefined} aria-pressed={artistTab === "collabs"} onClick={() => setArtistTab("collabs")}>Collabs</button>
          </nav>

          {artistTab === "overview" && (
            <>
              <div className="sp-head">
                <h2>Latest activity</h2>
                <button onClick={() => setArtistTab("songs")}>View all →</button>
              </div>
              {!latestSongs && <div className="empty-state">loading…</div>}
              {latestSongs && latest.length === 0 && <div className="comment-meta">No dated songs yet.</div>}
              {latest.length > 0 && (
                <div className="sp-versions">
                  {latest.map((x) => (
                    <Link key={x.id} href={`/song/${x.id}`} className="sp-version ap-latest" data-st={x.status}>
                      {x.cover_url
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={thumb(x.cover_url)} alt="" width={48} height={48} className="sp-thumb" loading="lazy" />
                        : <span className="sp-thumb sp-thumb-empty">SC//</span>}
                      <span className="sp-version-text">
                        <span className="sp-version-title">{x.title}</span>
                        <span className="sp-sub">{x.album ?? "Single"}</span>
                      </span>
                      <span className={`feature-tag st st-${x.status}`}>{x.status}</span>
                      <span className="ap-date">{shortDate(dateOf(x)!)}</span>
                    </Link>
                  ))}
                </div>
              )}

              <ComingUp artistId={id} />

              <MostPlayed artistId={id} />

              {projects.length > 0 && (
                <>
                  <div className="sp-head">
                    <h2>Discography</h2>
                    <button onClick={() => setArtistTab("projects")}>View all →</button>
                  </div>
                  <div className="ap-projects ap-projects-row">{projects.slice(0, 4).map(projectTile)}</div>
                </>
              )}

              <ArtistIntro artistId={id} />
            </>
          )}

          {artistTab === "collabs" && <ArtistCollabs artistId={id} />}

          {artistTab === "eras" && <div style={{ marginTop: 14 }}><ArtistEras songs={eraSongs} focus={eraFocus} /></div>}

          {artistTab === "projects" && (
            <>
              {!projectList && <div className="empty-state">loading…</div>}
              {projectList && projects.length === 0 && <div className="empty-state">No official albums or EPs found yet.</div>}
              <div className="ap-projects">{projects.map(projectTile)}</div>
              <Physical artistId={id} />
              <div className="comment-meta" style={{ marginTop: 12 }}>
                Unreleased tapes and song eras are on <button className="text-link" style={{ background: "none", border: 0, padding: 0, cursor: "pointer", font: "inherit" }} onClick={() => { setEraFocus(null); setArtistTab("eras"); }}>Eras →</button>
              </div>
            </>
          )}

          {artistTab === "songs" && (
          <>
          <div className="detail-meta">
            {tracks?.length ?? 0} tracks logged · {confirmedCount} confirmed on Spotify
            {user && ` · ${collectedCount} collected (${collectedPct}%)`}
          </div>
          {user && (
            <div className="bar-track" style={{ height: 4, marginBottom: 22 }}>
              <div className="bar-fill" style={{ width: `${collectedPct}%` }} />
            </div>
          )}
          </>
          )}

          {artistTab === "overview" && (
          <>
          <div className="sp-head"><h2>Genres</h2></div>
          <div style={{ marginBottom: 20 }}>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              {(genreTagsExpanded ? genreTags : genreTags.slice(0, 3)).map((t) => (
                <span key={t.id} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Link href={`/genre/${genreSlug(t.tag)}`} className="rating-chip" style={{ textDecoration: "none", color: "var(--bone)" }}>
                    {t.tag}
                  </Link>
                  {!isAdmin && (
                    <button
                      className={`rating-chip ${t.my_vote ? "rated" : ""}`}
                      style={{ padding: "6px 7px" }}
                      disabled={genreTagBusy}
                      title={t.my_vote ? "Remove your vote" : "Vote for this genre"}
                      onClick={() => toggleGenreTagVote(t.id, t.my_vote)}
                    >
                      {t.my_vote ? "✓" : "+"}{t.vote_count > 0 ? ` ${t.vote_count}` : ""}
                    </button>
                  )}
                  {canModerate && genreTagsExpanded && (
                    <span style={{ cursor: "pointer", opacity: 0.5, fontSize: "0.7rem" }} onClick={() => deleteGenreTag(t.id)} title="Remove this tag entirely">✕</span>
                  )}
                </span>
              ))}
              {genreTags.length === 0 && <div className="comments-count">No genre tags yet.</div>}
              <span
                style={{ fontSize: "0.68rem", color: "var(--smoke)", cursor: "pointer", textDecoration: "underline" }}
                onClick={() => setGenreTagsExpanded(!genreTagsExpanded)}
              >
                {genreTagsExpanded ? "show less" : isAdmin ? (genreTags.length > 3 ? "+ more" : "manage tags") : genreTags.length > 3 ? "+ more / suggest a tag" : "+ suggest a tag"}
              </span>
            </div>
            {genreTagsExpanded && !isAdmin && (
              user ? (
                <div style={{ display: "flex", gap: 8, maxWidth: 400, marginTop: 8 }}>
                  <input
                    className="search-input"
                    style={{ flex: 1 }}
                    placeholder="Suggest a genre tag…"
                    value={genreTagInput}
                    onChange={(e) => setGenreTagInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") submitGenreTag(); }}
                  />
                  <button className="comment-post-btn" disabled={genreTagBusy} onClick={submitGenreTag}>add</button>
                </div>
              ) : (
                <div className="comments-count" style={{ marginTop: 8 }}><a href="/login" style={{ color: "var(--bone)" }}>Log in</a> to suggest or vote on genre tags.</div>
              )
            )}
          </div>

          <SimilarArtists artistId={id} />
          <ArtistPhotos artistId={id} artistName={artist.name} />
          <Completeness artistId={id} artistName={artist?.name} refreshKey={tracks?.length} />
          </>
          )}

          {artistTab === "songs" && (
          <>
          {!authLoading && !user && !isAdmin && (
            <div className="empty-state" style={{ marginBottom: 20 }}>
              <a href="/login" style={{ color: "var(--bone)" }}>Log in</a> to start tracking which of these you&apos;ve found.
            </div>
          )}

          <div
            style={{
              position: "sticky",
              top: 0,
              zIndex: 20,
              background: "var(--void)",
              paddingTop: 10,
              paddingBottom: 4,
              marginLeft: -20,
              marginRight: -20,
              paddingLeft: 20,
              paddingRight: 20,
              borderBottom: "1px solid var(--hair)",
            }}
          >
            <input
              className="search-input"
              style={{ width: "100%", marginBottom: 10 }}
              placeholder="Search tracks on this page…"
              value={trackSearchQuery}
              onChange={(e) => setTrackSearchQuery(e.target.value)}
            />
            <div className="tabs filter-groups">
              <div className="filter-group">
                {(["all", "main", "featured", ...(creditRole ? ["credits"] : [])] as RoleFilter[]).map((f) => (
                  <button key={f} className={`tab ${roleFilter === f ? "active" : ""}`} onClick={() => setRoleFilter(f)}>
                    {f === "credits" && creditRole ? CREDIT_LABEL[creditRole] : f}
                  </button>
                ))}
              </div>
              <div className="filter-group">
                {(["all", "official", "unreleased"] as ReleaseFilter[]).map((f) => (
                  <button key={f} className={`tab ${releaseFilter === f ? "active" : ""}`} onClick={() => setReleaseFilter(f)}>{f}</button>
                ))}
              </div>
              {user && (
                <div className="filter-group">
                  {(["all", "collected", "uncollected"] as CollectedFilter[]).map((f) => (
                    <button key={f} className={`tab ${collectedFilter === f ? "active" : ""}`} onClick={() => setCollectedFilter(f)}>{f}</button>
                  ))}
                </div>
              )}
            </div>

            <div className="sort-row" style={{ marginBottom: 8 }}>
              <button className="sort-select" onClick={() => setOpenLetters(new Set(sortedLetters))}>expand all</button>
              <button className="sort-select" style={{ marginLeft: 6 }} onClick={() => setOpenLetters(new Set())}>collapse all</button>
            </div>
          </div>

          {!tracks && <div className="empty-state">loading tracklist…</div>}

          {tracks && trackSearchResults !== null && (
            <div>
              {trackSearchResults.map((t) => trackRow(t, !!t.parent_track_id))}
              {trackSearchResults.length === 0 && (
                <div className="empty-state">No tracks match &quot;{trackSearchQuery}&quot;.</div>
              )}
            </div>
          )}

          {tracks && trackSearchResults === null && (
            <div>
              {sortedLetters.map((letter) => {
                const isOpen = openLetters.has(letter);
                return (
                  <div key={letter}>
                    <div
                      className="section-label"
                      style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer" }}
                      onClick={() => toggleLetter(letter)}
                    >
                      <span>{letter} ({letterGroups[letter].length})</span>
                      <button className="tab" style={{ padding: "3px 10px", fontSize: "0.62rem" }}>{isOpen ? "hide" : "show"}</button>
                    </div>
                    {isOpen && letterGroups[letter].slice(0, letterLimit[letter] ?? 120).map((t) => {
                      const passingSubs = (subsByParent[t.id] ?? []).filter((s) => trackPasses(s, owned, roleFilter, releaseFilter, collectedFilter));
                      const subsOpen = openSubsFor.has(t.id);
                      return (
                        <div key={t.id}>
                          {trackRow(t, false)}
                          {passingSubs.length > 0 && (
                            <div
                              className="comment-meta"
                              style={{ marginLeft: 30, marginBottom: 4, cursor: "pointer" }}
                              onClick={() => toggleSubsFor(t.id)}
                            >
                              {subsOpen ? "▾" : "▸"} {passingSubs.length} version{passingSubs.length === 1 ? "" : "s"}
                            </div>
                          )}
                          {subsOpen && passingSubs.map((s) => trackRow(s, true))}
                        </div>
                      );
                    })}
                    {isOpen && letterGroups[letter].length > (letterLimit[letter] ?? 120) && (
                      <button className="tab" style={{ margin: "6px 0 12px" }}
                        onClick={() => setLetterLimit((prev) => ({ ...prev, [letter]: (prev[letter] ?? 120) + 300 }))}>
                        show {Math.min(300, letterGroups[letter].length - (letterLimit[letter] ?? 120))} more of {letterGroups[letter].length}
                      </button>
                    )}
                  </div>
                );
              })}
              {filteredMain.length === 0 && bareMain.length === 0 && <div className="empty-state">Nothing here yet.</div>}
              {bareMain.length > 0 && (
                <div style={{ marginTop: 18 }}>
                  <div
                    className="section-label"
                    style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer" }}
                    onClick={() => { const open = !showBare; setShowBare(open); if (open) ensureTracksLoaded(bareMain.slice(0, 200).map((t) => t.id)); }}
                  >
                    <span>Missing info ({bareMain.length}) <span className="comment-meta">· we only have a title for these: no status, date, album or credits yet. Know anything about one? Open it and add it</span></span>
                    <button className="tab" style={{ padding: "3px 10px", fontSize: "0.62rem" }}>{showBare ? "hide" : "show"}</button>
                  </div>
                  {showBare && bareMain.slice(0, bareLimit).map((t) => <div key={t.id}>{trackRow(t, false)}</div>)}
                  {showBare && bareMain.length > bareLimit && (
                    <button className="tab" style={{ margin: "6px 0 12px" }}
                      onClick={() => { ensureTracksLoaded(bareMain.slice(bareLimit, bareLimit + 300).map((t) => t.id)); setBareLimit(bareLimit + 300); }}>
                      show {Math.min(300, bareMain.length - bareLimit)} more of {bareMain.length}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="note">
            <b>Your collection now syncs</b> — click any track to mark it collected; it saves
            straight to your account and follows you across devices. Tracks are grouped
            alphabetically — click a letter to expand it. Alternate versions (demos, live takes,
            alt mixes) nest under their original track instead of appearing as separate entries.
          </div>
          </>
          )}

          {artistTab === "overview" && (
          <>
          <div className="section-label" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>Changelog</span>
            <Link href={`/artist/${id}/changelog`} className="tab" style={{ padding: "3px 10px", fontSize: "0.62rem", textDecoration: "none" }}>
              view all
            </Link>
          </div>
          <ArtistChangelog artistId={id} limit={10} />
          </>
          )}

          <button
            onClick={pickRandomDeepCut}
            className="deep-cut-fab"
            style={{
              position: "fixed",
              bottom: 24,
              right: 24,
              zIndex: 40,
              background: "var(--bone)",
              color: "var(--void)",
              border: "none",
              borderRadius: 999,
              padding: "14px 20px",
              fontFamily: "var(--font-mono)",
              fontSize: "0.78rem",
              fontWeight: 600,
              cursor: "pointer",
              boxShadow: "0 6px 20px rgba(0,0,0,0.5)",
            }}
          >
            <span aria-hidden="true" className="deep-cut-icon">🎲</span><span className="deep-cut-label"> random deep cut</span>
          </button>
        </>
      )}
    </div>
  );
}
