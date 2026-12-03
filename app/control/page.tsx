"use client";
import "../styles/control.css";

// The Control room: one place for running the site, shaped by who you are.
//   Work         (moderators, admins, owner) every list waiting for a decision,
//                grouped: from people, found automatically, NIX & Claude,
//                gaps to fill; then the tools (spreadsheets, tracklists, queue, undo)
//   Site health  (admins, owner) the workings: outside services, links, imports,
//                what connected apps (ChatGPT) have been doing
//   NIX          (admins, owner) the archivist: every automatic job, its AI
//                work on the owner's PC, Claude's checking, what it's learning
//   People       (admins, owner) sign-ups, how checked artists are, searches
//   Owner        (owner) the team, API keys, auto-approve, leak file links

import { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "../AuthProvider";
import { useIsAdmin, useIsModerator, useIsOwner } from "../useIsAdmin";
import { useAdminView } from "../AdminViewContext";
import NoAccess from "../components/NoAccess";
import ReviewHub from "./ReviewHub";
import HealthPanel from "./HealthPanel";
import OwnerPanel from "./OwnerPanel";
import LivePanel from "./LivePanel";
import NixRoom from "../nix/NixRoom";
import ConnectorActivity from "./ConnectorActivity";
import HelpPostPanel from "./HelpPostPanel";
import VisitorsPanel from "./VisitorsPanel";

type Tab = "todo" | "health" | "nix" | "people" | "owner";

function Card({ href, title, blurb }: { href: string; title: string; blurb: string }) {
  return (
    <Link href={href} className="mod-card">
      <span className="mod-card-top"><span className="mod-card-title">{title}</span></span>
      <span className="mod-card-blurb">{blurb}</span>
    </Link>
  );
}

function ControlInner() {
  const { loading } = useAuth();
  const canModerate = useIsModerator();
  const isAdmin = useIsAdmin();
  const isOwner = useIsOwner();
  const { setAdminMode } = useAdminView();
  const router = useRouter();
  const params = useSearchParams();

  if (!canModerate) return <NoAccess loading={loading} who="moderators" />;

  const tabs: [Tab, string][] = [
    ["todo", "Work"],
    ...(isAdmin ? ([["health", "Site health"], ["nix", "NIX"], ["people", "People"]] as [Tab, string][]) : []),
    ...(isOwner ? ([["owner", "Owner"]] as [Tab, string][]) : []),
  ];
  const asked = (params.get("tab") ?? "todo") as Tab;
  const tab: Tab = tabs.some(([t]) => t === asked) ? asked : "todo";

  return (
    <div className="wrap cr-page">
      <h1 className="ls-title cr-title">CONTROL ROOM<span>//</span></h1>
      <p className="sb-lead">
        Manage the archive, queues, imports and automated jobs.
        {isAdmin && <> <button className="inline-link-btn" onClick={() => setAdminMode(false)}>Leave admin mode</button>.</>}
      </p>
      <div className="st-seg cr-tabs" role="tablist">
        {tabs.map(([t, label]) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : undefined}
            onClick={() => router.replace(t === "todo" ? "/control" : `/control?tab=${t}`, { scroll: false })}>
            {label}
          </button>
        ))}
      </div>

      {tab === "todo" && <ReviewHub />}
      {tab === "health" && (
        <>
          <div className="mod-grid cr-owner-cards">
            <Card href="/notifications" title="Alerts" blurb="Jobs that failed, timers that stopped, data checks and other things the site flagged." />
          </div>
          <section className="cr-box cr-live"><LivePanel /></section>
          <HealthPanel part="health" />
          <ConnectorActivity />
        </>
      )}
      {tab === "nix" && <NixRoom />}
      {tab === "people" && <><VisitorsPanel /><HealthPanel part="people" /></>}
      {tab === "owner" && (
        <>
          <div className="mod-grid cr-owner-cards">
            <Card href="/admin/moderators" title="Team" blurb="Choose admins and moderators, and see what they've done." />
            <Card href="/admin/api-keys" title="API keys" blurb="Read-only access for other fan sites and bots." />
            <Card href="/admin/auto-approve" title="Auto-approve" blurb="Rules for adding trusted finds without review." />
          </div>
          <HelpPostPanel />
          <OwnerPanel />
        </>
      )}
    </div>
  );
}

export default function ControlPage() {
  return (
    <Suspense fallback={<div className="wrap"><div className="empty-state">loading…</div></div>}>
      <ControlInner />
    </Suspense>
  );
}
