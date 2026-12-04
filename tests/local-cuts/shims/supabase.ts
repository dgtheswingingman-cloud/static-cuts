// A stand-in for @supabase/supabase-js: answers the Local Cuts page's calls
// from a fake archive (archive.json), and records every call in window.__calls.
type A = { artists: { id: string; name: string; image_url: string }[]; tracks: Record<string, any>[] };
function sync(url: string, method = "GET", body?: string) { const x = new XMLHttpRequest(); x.open(method, url, false); x.send(body ?? null); return x.responseText; }
const W = window as any;
W.__calls = W.__calls ?? [];
const arch: A = JSON.parse(sync("/archive.json"));
const key = (s: string) => (s ?? "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "");
const byArtist = new Map(arch.artists.map((a) => [key(a.name), a]));
const user = { id: "u-test", email: "t@example.com", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {} };
const session = { access_token: "x", token_type: "bearer", expires_in: 3600, expires_at: 9999999999, refresh_token: "r", user };
const ok = (data: unknown) => Promise.resolve({ data, error: null });
const failing = () => (W.__fail ?? 0) > 0 && (W.__fail--, true);

function trackRow(t: any) {
  return { id: t.id, title: t.title, album: t.album, release_date: t.release_date, leak_date: null, track_number: t.track_number,
    featured_artists: t.featured_artists, producers: t.producers, length_sec: t.length_sec, cover_url: t.cover,
    release_status: t.release_status, parent_track_id: null, credited_as: null, artists: { name: t.artist } };
}
const rpcs: Record<string, (p: any) => unknown> = {
  rpc_my_role: () => null,
  rpc_my_premium: () => ({ premium: !W.__nopremium }),
  rpc_match_my_songs: (p) => p.p_items.map((it: any, i: number) => {
    const a = byArtist.get(key(it.artist));
    const t = a && it.title ? arch.tracks.find((x) => x.artist_id === a.id && key(x.title) === key(it.title)) : null;
    return { row: i + 1, owned: false, title: t?.title ?? null, title_in: it.title, track_id: t?.id ?? null, artist_id: a?.id ?? null, artist_in: it.artist };
  }),
  rpc_track_covers: (p) => p.p_ids.map((id: string) => ({ id, url: arch.tracks.find((t) => t.id === id)?.cover ?? null, kind: "own" })),
  rpc_local_suggest_details: (p) => ({ sent: p.p_items.length }),
  rpc_local_suggest_songs: (p) => ({ suggested: p.p_items.length }),
  rpc_local_missing: () => [], rpc_collection_missing: () => [], rpc_collect_many: () => 0,
};
function table(name: string) {
  const f: { col?: string; vals?: string[] } = {};
  const run = () => {
    W.__calls.push(["from", name, f.col, f.vals?.length]);
    const inSet = (v: string) => !f.vals || f.vals.includes(v);
    let rows: unknown[] = [];
    if (name === "tracks") rows = arch.tracks.filter((t) => inSet(t.id)).map(trackRow);
    else if (name === "track_codes") rows = arch.tracks.filter((t) => inSet(f.col === "code" ? t.code : t.id)).map((t) => ({ track_id: t.id, code: t.code }));
    else if (name === "artists") rows = arch.artists.filter((a) => inSet(a.id)).map((a) => ({ id: a.id, image_url: a.image_url }));
    return { data: rows, error: null };
  };
  const q: any = {
    select: () => q, eq: (c: string, v: string) => { f.col = c; f.vals = [v]; return q; },
    in: (c: string, v: string[]) => { f.col = c; f.vals = v; return q; },
    single: () => Promise.resolve(run()).then((r) => ({ data: (r.data as unknown[])[0] ?? null, error: null })),
    maybeSingle: () => q.single(),
    then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
  };
  return q;
}
export function createClient() {
  return {
    auth: {
      getSession: () => ok({ session }), getUser: () => ok({ user }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: () => ok(null), signUp: () => ok(null), signInWithPassword: () => ok(null),
    },
    rpc: (name: string, p: any = {}) => {
      W.__calls.push(["rpc", name]);
      if (failing()) return Promise.resolve({ data: null, error: { message: "network blip" } });
      const h = rpcs[name];
      return new Promise((r) => setTimeout(() => r({ data: h ? h(p) : null, error: null }), 5));
    },
    from: table,
    functions: {
      invoke: (name: string, { body }: any) => {
        W.__calls.push(["fn", name, body?.items?.length]);
        // Claude: picks the song from the file name "Artist - Title".
        const results = (body.items ?? []).map((it: any) => {
          const m = String(it.file_name).split("/").pop()!.replace(/\.[^.]+$/, "").match(/^(.+?) - (.+)$/);
          const a = m && byArtist.get(key(m[1]));
          const t = a && arch.tracks.find((x) => x.artist_id === a.id && key(x.title) === key(m![2]));
          return { ref: it.ref, track_id: t?.id ?? null, title: t?.title ?? null, version_of: null, artist_id: a?.id ?? null, artist_name: a?.name ?? null,
            confidence: t ? "high" : null, why: "test", clean: m ? { title: m[2], artist: m[1], status: null, version: null, producers: null, featuring: null, note: null } : null };
        });
        return new Promise((r) => setTimeout(() => r({ data: { results }, error: null }), 20));
      },
    },
    storage: { from: () => ({ upload: () => ok({ path: "x" }), getPublicUrl: (p: string) => ({ data: { publicUrl: "http://localhost:5556/up/" + p } }) }) },
  };
}
export type Session = any; export type User = any;
