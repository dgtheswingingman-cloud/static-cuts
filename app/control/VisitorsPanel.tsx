"use client";
import "../styles/visitors.css";

// Control room > Health: real people on the site (counted by HumanBeacon,
// only after they scroll/tap/type, so bots don't count). Last 14 days.

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type Day = { day: string; people: number; phones: number; pages: number };
type Data = { days: Day[]; total: number; refs: { ref: string; n: number }[]; pages: { path: string; n: number }[] };

const short = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export default function VisitorsPanel() {
  const [data, setData] = useState<Data | null>(null);
  useEffect(() => {
    supabase.rpc("admin_visits_summary", { p_days: 14 }).then(({ data }) => setData((data as Data | null) ?? null));
  }, []);
  if (!data) return null;
  const max = Math.max(1, ...data.days.map((d) => d.people));
  const people = data.days.reduce((n, d) => n + d.people, 0);
  const phones = data.days.reduce((n, d) => n + d.phones, 0);
  const pages = data.days.reduce((n, d) => n + d.pages, 0);
  const today = data.days[data.days.length - 1];

  return (
    <section className="cr-box">
      <div className="section-label">Real visitors <span className="comment-meta">· people who scrolled or tapped, last 14 days</span></div>
      {data.total === 0 ? <div className="comment-meta">None counted yet. Counting starts once the visitor counter is live.</div> : (
        <>
          <div className="vp-sum">
            <span><b>{data.total.toLocaleString("en-GB")}</b> people</span>
            <span><b>{today?.people ?? 0}</b> today</span>
            <span><b>{people ? Math.round((100 * phones) / people) : 0}%</b> on phones</span>
            <span><b>{people ? (pages / people).toFixed(1) : "0"}</b> pages each</span>
          </div>
          <div className="vp-bars" role="img" aria-label="People per day">
            {data.days.map((d) => (
              <div key={d.day} className="vp-bar" title={`${short(d.day)}: ${d.people} people, ${d.phones} on phones`}>
                <span style={{ height: `${(100 * (d.people - d.phones)) / max}%` }} />
                <span className="vp-phone" style={{ height: `${(100 * d.phones) / max}%` }} />
              </div>
            ))}
          </div>
          <div className="vp-axis"><span>{short(data.days[0].day)}</span><span>today</span></div>
          <div className="vp-key"><i />computer<i className="vp-phone" />phone</div>
          <div className="vp-cols">
            <div>
              <div className="comment-meta">Came from</div>
              <ol>{data.refs.map((r) => <li key={r.ref}><span>{r.ref}</span><span>{r.n}</span></li>)}</ol>
            </div>
            <div>
              <div className="comment-meta">First page</div>
              <ol>{data.pages.map((p) => <li key={p.path}><span>{p.path}</span><span>{p.n}</span></li>)}</ol>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
