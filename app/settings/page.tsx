"use client";

// Settings: account, look, notifications, privacy, connections and your
// data, each in its own box (two columns on computers). Importing and
// exporting your collection lives in My Library.

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "../AuthProvider";
import { useTheme } from "../ThemeProvider";
import { useIsAdmin } from "../useIsAdmin";
import { AdminModePage } from "../components/AdminModeNote";
import { useProfileStyle } from "../profile/[userId]/PremiumProfile";
import ChatGPTRoutine from "./ChatGPTRoutine";
import SpotifySync from "./SpotifySync";
import PhoneAlerts from "./PhoneAlerts";
import YourData from "./YourData";
import LastfmLink from "./LastfmLink";
import PhoneScrobbling from "./PhoneScrobbling";
import Switch from "./Switch";
import AdminModeSwitch from "./AdminModeSwitch";
import "../styles/settings.css";

// Sections, in order, for "Jump to section" (phone) and the side menu (computer).
const SECTIONS: [string, string][] = [
  ["account", "Account"], ["appearance", "Appearance"], ["notifications", "Notifications"],
  ["privacy", "Privacy"], ["connections", "Connections"], ["data", "Your data"],
];

type Prefs = {
  show_completion_pct: boolean;
  show_collected_tracks: boolean;
  show_ratings: boolean;
  show_followed_artists: boolean;
  show_contributions: boolean;
  show_on_supporters: boolean;
  show_on_social: boolean;
  notify_followed_daily: boolean;
  notify_collected: boolean;
  notify_played_released: boolean;
  collect_from_plays: boolean;
};
type Me = { display_name: string | null; avatar_url: string | null; created_at: string | null };

const PRIVACY: [keyof Prefs, string][] = [
  ["show_completion_pct", "Show my completion % publicly"],
  ["show_collected_tracks", "Show my collected tracks publicly"],
  ["show_ratings", "Show my ratings publicly"],
  ["show_followed_artists", "Show artists I follow publicly"],
  ["show_contributions", "Show my contributions publicly"],
  ["show_on_supporters", "Show me on the supporters wall (premium)"],
  ["show_on_social", "Name me on Static Cuts' social media (e.g. top contributors)"],
];
const NOTIFY: [keyof Prefs, string][] = [
  ["notify_followed_daily", "Daily round-up for artists I follow"],
  ["notify_collected", "Tell me when songs I've collected change status"],
];
// Only for people who use phone scrobbling in the Android app (they need
// its plays), so only shown once a phone is linked.
const FROM_PLAYS: [keyof Prefs, string][] = [
  ["notify_played_released", "Tell me when a leak I play a lot gets released"],
  ["collect_from_plays", "Add leaks I play to my collection"],
];

export default function SettingsPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const isAdmin = useIsAdmin();
  const { theme, setTheme } = useTheme();
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  // A phone linked for scrobbling (Android app), or this is the app.
  const [hasPhone, setHasPhone] = useState(false);
  useEffect(() => {
    if (!user) return;
    if (typeof window !== "undefined" && (window as unknown as { StaticCutsApp?: unknown }).StaticCutsApp) { setHasPhone(true); return; }
    supabase.from("scrobble_keys").select("id").is("revoked_at", null).limit(1)
      .then(({ data }) => setHasPhone(!!data?.length));
  }, [user?.id]);
  const [me, setMe] = useState<Me | null>(null);
  const { style } = useProfileStyle(user?.id ?? "");

  useEffect(() => {
    if (!authLoading && !user && !isAdmin) router.push("/login");
  }, [authLoading, user, router, isAdmin]);

  useEffect(() => {
    if (!user) return;
    supabase.from("profiles")
      .select("display_name, avatar_url, created_at, show_completion_pct, show_collected_tracks, show_ratings, show_followed_artists, show_contributions, show_on_supporters, show_on_social, notify_followed_daily, notify_collected, notify_played_released, collect_from_plays")
      .eq("id", user.id).single()
      .then(({ data }) => {
        if (!data) return;
        const d = data as Prefs & Me;
        setPrefs(d);
        setMe({ display_name: d.display_name, avatar_url: d.avatar_url, created_at: d.created_at });
      });
  }, [user]);

  async function toggle(key: keyof Prefs) {
    if (!user || !prefs) return;
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    await supabase.from("profiles").update({ [key]: next[key] }).eq("id", user.id);
  }

  async function logOut() {
    await supabase.auth.signOut({ scope: "local" });
    window.location.assign("/");
  }

  if (isAdmin) return <><AdminModePage title="Settings" /><div className="wrap st-page"><AdminModeSwitch /></div></>;

  const since = me?.created_at ? new Date(me.created_at).toLocaleDateString("en-GB", { month: "short", year: "numeric" }) : null;
  const accent = style?.premium ? style.accent ?? null : null;
  const H = ({ children }: { children: string }) => <h2 className="nw-h st-h">{children}<span>//</span></h2>;
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div className="wrap st-page">
      <h1 className="ls-title st-title">SETTINGS<span>//</span></h1>

      {/* 4 Dec redesign (owner's mockups): jump menu on phones, side menu on computers. */}
      <label className="st-jump">
        <span className="sr-only">Jump to section</span>
        <select value="" onChange={(e) => { if (e.target.value) jump(e.target.value); }} aria-label="Jump to section">
          <option value="">Jump to section</option>
          {SECTIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>

      <div className="st-layout">
      <nav className="st-nav" aria-label="Settings sections">
        {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`} onClick={(e) => { e.preventDefault(); jump(id); }}>{label}</a>)}
      </nav>
      <div className="st-grid">
        <section className="nw-panel st-box" id="account">
          <H>Account</H>
          <div className="st-account">
            {me?.avatar_url
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={me.avatar_url} alt="" className="ms-avatar" style={{ width: 64, height: 64 }} />
              : <span className="ms-avatar ms-avatar-blank" style={{ width: 64, height: 64 }} />}
            <span className="st-account-text">
              <strong>{me?.display_name ?? "…"}</strong>
              {since && <small>Member since {since}</small>}
            </span>
            {user && <Link href={`/profile/${user.id}`} className="st-edit">Edit profile//</Link>}
          </div>
          {user?.email && (
            <div className="st-row">
              <span className="st-row-text"><span>Email</span></span>
              <small className="st-value">{user.email}</small>
            </div>
          )}
          <button className="st-btn st-wide st-btn-danger st-logout" onClick={logOut}>
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
            Log out//
          </button>
        </section>

        <section className="nw-panel st-box" id="appearance">
          <H>Appearance</H>
          <div className="st-row">
            <span className="st-row-text"><span>Theme</span></span>
            <span className="st-seg" role="group" aria-label="Theme">
              <button className={theme === "dark" ? "on" : undefined} aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>Dark//</button>
              <button className={theme === "light" ? "on" : undefined} aria-pressed={theme === "light"} onClick={() => setTheme("light")}>Light//</button>
            </span>
          </div>
          <div className="st-row">
            <span className="st-row-text"><span>Profile colour</span></span>
            <span className="st-colour">
              <span className="st-swatch" style={{ background: accent ?? "var(--accent)" }} />
              <span className="st-row-text">
                {user && <Link href={`/profile/${user.id}`} className="text-link">Change in Edit profile//</Link>}
                <small>Supporters only.</small>
              </span>
            </span>
          </div>
        </section>

        <section className="nw-panel st-box" id="notifications">
          <H>Notifications</H>
          <PhoneAlerts />
          {prefs && NOTIFY.map(([k, label]) => (
            <div key={k} className="st-row">
              <span className="st-row-text"><span>{label}</span></span>
              <Switch on={prefs[k]} label={label} onChange={() => toggle(k)} />
            </div>
          ))}
          {prefs && hasPhone && FROM_PLAYS.map(([k, label]) => (
            <div key={k} className="st-row">
              <span className="st-row-text"><span>{label}</span><small>From the songs your phone logs (Android app).</small></span>
              <Switch on={prefs[k]} label={label} onChange={() => toggle(k)} />
            </div>
          ))}
          <small className="st-foot">Alerts per artist (instant / daily / off) are set with the bell on each artist page. &ldquo;Remind me&rdquo; on the release radar always notifies you.</small>
        </section>

        <section className="nw-panel st-box" id="privacy">
          <H>Privacy</H>
          {prefs && PRIVACY.map(([k, label]) => (
            <div key={k} className="st-row">
              <span className="st-row-text"><span>{label}</span></span>
              <Switch on={prefs[k]} label={label} onChange={() => toggle(k)} />
            </div>
          ))}
          <small className="st-foot">Nothing is public until you turn it on. Friends always see everything.</small>
        </section>

        <section className="nw-panel st-box st-full st-connections" id="connections">
          <H>Connections</H>
          <SpotifySync />
          <Link href="/library#export" className="st-link-row">
            <span className="st-icon" aria-hidden="true">⇅</span>
            <span className="st-row-text">
              <span>Import &amp; export</span>
              <small>Bring your Spotify, Apple Music or a file in, or take your collection out. In My Library.</small>
            </span>
            <span className="hf-chev" aria-hidden="true">›</span>
          </Link>
          <LastfmLink />
          <PhoneScrobbling />
          {user && <ChatGPTRoutine userId={user.id} />}
        </section>

        <section className="nw-panel st-box st-full st-data" id="data">
          <H>Your data</H>
          <YourData />
        </section>

        <AdminModeSwitch />
      </div>
      </div>
    </div>
  );
}
