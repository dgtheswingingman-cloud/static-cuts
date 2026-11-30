// "2026 in leaks": the year in review, built from the archive itself
// (sc_recap_build, rebuilt every night, read with rpc_recap). Server-built so
// search engines and link previews read it all.

import "../../styles/recap.css";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { supabase } from "@/lib/supabase";

export const revalidate = 3600;
export async function generateStaticParams() {
  return [];
}

type Song = { id: string; title: string; artist: string; artist_id: string; cover: string | null; leak_date?: string | null;
  release_date?: string | null; album?: string | null; status?: string | null; listeners?: number; collectors?: number; versions?: number; days?: number };
type Recap = {
  year: number; built_at: string;
  numbers: { leaked: number; leak_artists: number; released: number; finally_out: number; added: number; artists: number };
  biggest: Song[];
  artists_most: { artist: string; artist_id: string; n: number; photo: string | null }[];
  finally_out: Song[];
  months: number[];
  albums: { title: string; artist: string; artist_id: string; cover: string | null; week: string; year: number | null }[];
  contributors: { id: string; name: string; n: number }[];
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const n = (x: number) => x.toLocaleString("en-GB");
const day = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
function waited(days: number) {
  if (days >= 365) { const y = Math.round((days / 365) * 10) / 10; return `${y} year${y === 1 ? "" : "s"}`; }
  if (days >= 60) return `${Math.round(days / 30)} months`;
  return `${days} days`;
}

type Props = { params: Promise<{ year: string }> };

async function load(year: string) {
  if (!/^20\d\d$/.test(year)) return null;
  const { data } = await supabase.rpc("rpc_recap", { p_year: Number(year) });
  return (data as Recap | null) ?? null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { year } = await params;
  const r = await load(year);
  if (!r) return { title: "Not found · Static-Cuts//" };
  const title = `${year} in leaks · Static-Cuts//`;
  const top = r.biggest[0];
  const description = `${n(r.numbers.leaked)} songs leaked in ${year} from ${r.numbers.leak_artists} artists${top ? `, the biggest being ${top.title} by ${top.artist}` : ""}. The year's biggest leaks, the artists who leaked the most and the leaks that finally came out.`;
  return { title, description, alternates: { canonical: `/recap/${year}` }, openGraph: { title, description }, twitter: { card: "summary_large_image", title, description } };
}

function Cover({ src, alt }: { src: string | null; alt: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img className="rc-cover" src={src} alt={alt} loading="lazy" /> : <span className="rc-cover rc-cover-none" aria-hidden="true">//</span>;
}

export default async function RecapPage({ params }: Props) {
  const { year } = await params;
  const r = await load(year);
  if (!r) notFound();
  const peak = Math.max(1, ...r.months);
  const busiest = r.months.indexOf(Math.max(...r.months));
  const thisYear = Number(year) === new Date().getUTCFullYear();

  return (
    <div className="wrap rc-page">
      <header className="rc-head">
        <p className="rc-kicker">Static-Cuts// year in review</p>
        <h1 className="detail-name page-title rc-title">{year} in leaks</h1>
        <p className="rc-lead">
          Everything the archive saw leak, drop and finally come out in {year}
          {thisYear ? ", so far. It updates every night until the year's out." : "."}
        </p>
      </header>

      <section className="rc-numbers" aria-label="The year in numbers">
        <div><b>{n(r.numbers.leaked)}</b><span>songs leaked</span></div>
        <div><b>{n(r.numbers.leak_artists)}</b><span>artists leaked</span></div>
        <div><b>{n(r.numbers.finally_out)}</b><span>old leaks finally came out</span></div>
        <div><b>{n(r.numbers.added)}</b><span>songs added to the archive</span></div>
      </section>

      {r.biggest.length > 0 && (
        <section className="rc-section">
          <h2>The biggest leaks of {year}</h2>
          <p className="rc-note">Ranked by listeners, collectors, ratings and how many versions surfaced.</p>
          <ol className="rc-rank">
            {r.biggest.map((s, i) => (
              <li key={s.id} className={i < 3 ? "rc-top" : undefined}>
                <span className="rc-pos">{i + 1}</span>
                <Cover src={s.cover} alt="" />
                <span className="rc-song">
                  <Link href={`/song/${s.id}`} className="rc-song-title">{s.title}</Link>
                  <Link href={`/artist/${s.artist_id}`} className="rc-song-artist">{s.artist}</Link>
                </span>
                <span className="rc-song-meta">
                  {s.leak_date && <>leaked {day(s.leak_date)}</>}
                  {s.status === "released" && <> · since released</>}
                  {!!s.versions && <> · {s.versions} version{s.versions === 1 ? "" : "s"}</>}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      {r.artists_most.length > 0 && (
        <section className="rc-section">
          <h2>Who leaked the most</h2>
          <ol className="rc-artists">
            {r.artists_most.map((a, i) => (
              <li key={a.artist_id}>
                <Link href={`/artist/${a.artist_id}`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {a.photo ? <img src={a.photo} alt="" loading="lazy" /> : <span className="rc-cover-none" aria-hidden="true">//</span>}
                  <span className="rc-artist-name">{i + 1}. {a.artist}</span>
                  <span className="rc-artist-n">{n(a.n)} leaks</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="rc-section">
        <h2>Leaks month by month</h2>
        <p className="rc-note">{MONTHS[busiest]} was the busiest month, with {n(r.months[busiest])} songs leaked.</p>
        <div className="rc-months" role="img" aria-label={r.months.map((m, i) => `${MONTHS[i]} ${m}`).join(", ")}>
          {r.months.map((m, i) => (
            <div key={i} className="rc-month">
              <span className="rc-bar" style={{ height: `${Math.max(2, Math.round((m / peak) * 100))}%` }} />
              <span className="rc-month-n">{m || ""}</span>
              <span className="rc-month-l">{MONTHS[i].slice(0, 1)}<span className="rc-month-rest">{MONTHS[i].slice(1)}</span></span>
            </div>
          ))}
        </div>
      </section>

      {r.finally_out.length > 0 && (
        <section className="rc-section">
          <h2>Leaks that finally came out</h2>
          <p className="rc-note">Songs that leaked earlier and got an official release in {year}, longest wait first.</p>
          <ul className="rc-list">
            {r.finally_out.map((s) => (
              <li key={s.id}>
                <Cover src={s.cover} alt="" />
                <span className="rc-song">
                  <Link href={`/song/${s.id}`} className="rc-song-title">{s.title}</Link>
                  <Link href={`/artist/${s.artist_id}`} className="rc-song-artist">{s.artist}</Link>
                </span>
                <span className="rc-wait">{s.days ? waited(s.days) : ""}<small>after leaking</small></span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r.albums.length > 0 && (
        <section className="rc-section">
          <h2>Albums of the week</h2>
          <ul className="rc-albums">
            {r.albums.map((a) => (
              <li key={a.week}>
                <Link href={`/artist/${a.artist_id}`}>
                  <Cover src={a.cover} alt="" />
                  <span className="rc-song-title">{a.title}</span>
                  <span className="rc-song-artist">{a.artist}{a.year ? ` · ${a.year}` : ""}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r.contributors.length > 0 && (
        <section className="rc-section">
          <h2>Top contributors</h2>
          <p className="rc-note">The people who added and fixed the most this year. Thank you.</p>
          <ol className="rc-people">
            {r.contributors.map((c) => (
              <li key={c.id}><Link href={`/profile/${c.id}`}>{c.name}</Link><span>{n(c.n)} changes</span></li>
            ))}
          </ol>
        </section>
      )}

      <p className="rc-foot">
        Built from the Static-Cuts// archive: {n(r.numbers.artists)} artists, every leak and release we know of.
        Something missing or wrong? <Link href="/help" className="text-link">Help fill it in</Link>.
      </p>
    </div>
  );
}
