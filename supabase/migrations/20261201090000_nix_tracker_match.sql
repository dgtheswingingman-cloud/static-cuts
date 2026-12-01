-- NIX matches tracker rows to our songs when the titles differ (owner said
-- go 1 Dec). The tracker sync only fills a song when a row has exactly the
-- same title; "Kid Cudi [V2]", "Song (prod. X)", spelling differences slip
-- through, so 614 leaked songs on the main artists still had no leak date and
-- many no era. Meanwhile NIX spent ~20 hours a day guessing eras from dates
-- (0 accepted). Now:
--   - every tracker sync keeps its rows (tracker_rows);
--   - for leaked / snippet songs missing a leak date or era, the closest
--     tracker rows by the same artist (title similarity, rows that already
--     belong to another of our songs left out) go to NIX, which picks the row
--     that is the same song, or none;
--   - the pick fills only the empty leak date / era, in an undo batch;
--   - NIX stops guessing eras from dates (nix_suggest_kinds without 'eras').

create table if not exists public.tracker_rows (
  source_id uuid not null references public.sheet_sources (id) on delete cascade,
  artist_id text not null,
  row_n int not null,
  title text not null,
  key text,
  album text,
  leak_date date,
  status text,
  notes text,
  synced_at timestamptz not null default now(),
  primary key (source_id, artist_id, row_n)
);
create index if not exists tracker_rows_artist_idx on public.tracker_rows (artist_id);
alter table public.tracker_rows enable row level security;
create policy "moderators read tracker rows" on public.tracker_rows for select using (is_moderator());

create table if not exists public.tracker_match_tries (
  track_id text primary key references public.tracks (id) on delete cascade,
  tried_at timestamptz not null default now(),
  outcome text not null,      -- 'nix' | 'nix-none' | 'none' (no close rows) | 'pending' (sent to NIX)
  source_id uuid,
  row_n int,
  filled text,
  note text
);
alter table public.tracker_match_tries enable row level security;
create policy "moderators read tracker matches" on public.tracker_match_tries for select using (is_moderator());

-- The sync keeps its rows.
do $do$
declare
  d text := replace(pg_get_functiondef('public.sc_sheet_reconcile(uuid,text,jsonb)'::regprocedure), E'\r\n', E'\n');
  a text := $p$  perform set_config('static_cuts.credit_user', '', true);$p$;
begin
  if position('tracker_rows' in d) > 0 then return; end if;
  if position(a in d) = 0 then raise exception 'sc_sheet_reconcile: anchor not found'; end if;
  d := replace(d, a, a || $p$
  -- Keep this run's rows for NIX's tracker matching (20261201090000).
  delete from tracker_rows where source_id = p_source and artist_id = p_home;
  insert into tracker_rows (source_id, artist_id, row_n, title, key, album, leak_date, status, notes)
  select p_source, p_home, x.n::int, left(x.v ->> 'title', 300), sc_title_key(x.v ->> 'title'), nullif(left(x.v ->> 'album', 200), ''),
         case when (x.v -> 'extra' ->> 'leak_date') ~ '^\d{4}-\d{2}-\d{2}$' and (x.v -> 'extra' ->> 'leak_date')::date between date '1990-01-01' and current_date
              then (x.v -> 'extra' ->> 'leak_date')::date end,
         x.v ->> 'status_guess', nullif(left(x.v -> 'extra' ->> 'notes', 400), '')
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality x(v, n)
  where coalesce(x.v ->> 'title', '') <> '';$p$);
  execute d;
end $do$;

-- Songs to match next, each with its closest tracker rows. Songs with no
-- close rows are noted ('none', tried again in 30 days).
create or replace function public.sc_tracker_match_next(p_secret text, p_limit int default 12)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'extensions'
set statement_timeout to '60s'
as $$
declare s record; c jsonb; out jsonb := '[]'; scanned int := 0;
begin
  if p_secret is null or p_secret <> (select value from sc_private_settings where key = 'cron_secret') then raise exception 'not authorized'; end if;
  for s in
    select t.id, t.title, t.artist_id, ar.name artist, t.release_status, left(coalesce(t.notes, ''), 200) notes,
           t.leak_date is null need_leak, nullif(t.album, '') is null need_era,
           lower(regexp_replace(t.title, '\s*[\(\[].*$', '')) b, sc_title_key(t.title) k
    from tracks t
    join artists ar on ar.id = t.artist_id
    left join sc_artist_weights() w on w.artist_id = t.artist_id
    where t.parent_track_id is null and t.release_status in ('leaked', 'snippet')
      and (t.leak_date is null or nullif(t.album, '') is null)
      and exists (select 1 from tracker_rows r where r.artist_id = t.artist_id)
      and not exists (select 1 from tracker_match_tries g where g.track_id = t.id
                      and (g.outcome not in ('pending', 'none') or g.tried_at > now() - case g.outcome when 'pending' then interval '1 day' else interval '30 days' end)
                      -- "no close rows" is asked again once a tracker for the artist is re-read
                      and not (g.outcome = 'none' and exists (select 1 from tracker_rows r2 where r2.artist_id = t.artist_id and r2.synced_at > g.tried_at)))
    order by exists (select 1 from launch_artists l where l.artist_id = t.artist_id) desc, coalesce(w.weight, 0) desc, t.id
    limit 60
  loop
    scanned := scanned + 1;
    select coalesce(jsonb_agg(to_jsonb(z) - 'sim' order by z.sim desc), '[]') into c from (
      select distinct on (lower(r.title), r.album, r.leak_date)
             r.source_id, r.row_n, r.title, r.album era, r.leak_date, r.status, left(r.notes, 160) notes,
             (select title from sheet_sources ss where ss.id = r.source_id) tracker,
             similarity(lower(regexp_replace(r.title, '\s*[\(\[].*$', '')), s.b) sim
      from tracker_rows r
      where r.artist_id = s.artist_id
        and ((s.need_leak and r.leak_date is not null) or (s.need_era and r.album is not null))
        and coalesce(r.key, '') <> coalesce(s.k, '')
        -- a row named exactly like another of our songs belongs to that song
        and not exists (select 1 from track_title_keys tk where tk.artist_id = s.artist_id and tk.is_main and tk.key = r.key and tk.track_id <> s.id)
        and similarity(lower(regexp_replace(r.title, '\s*[\(\[].*$', '')), s.b) >= 0.4
      order by lower(r.title), r.album, r.leak_date, similarity(lower(regexp_replace(r.title, '\s*[\(\[].*$', '')), s.b) desc
    ) z
    -- best five
    ;
    c := (select coalesce(jsonb_agg(e), '[]') from (select e from jsonb_array_elements(c) e limit 5) q);
    if jsonb_array_length(c) = 0 then
      insert into tracker_match_tries (track_id, outcome, note) values (s.id, 'none', 'No close tracker rows')
      on conflict (track_id) do update set outcome = 'none', note = excluded.note, tried_at = now();
      continue;
    end if;
    out := out || jsonb_build_array(jsonb_build_object('track_id', s.id, 'title', s.title, 'artist', s.artist, 'status', s.release_status,
      'notes', s.notes, 'need_leak', s.need_leak, 'need_era', s.need_era, 'rows', c));
    exit when jsonb_array_length(out) >= greatest(1, least(coalesce(p_limit, 12), 30));
  end loop;
  return out;
end $$;

-- NIX's answers: [{track_id, outcome, source_id?, row_n?, note?}]. A picked
-- row fills only the empty leak date / era.
create or replace function public.sc_tracker_match_save(p_secret text, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare x jsonb; r tracker_rows%rowtype; t tracks%rowtype; filled text; n_fill int := 0; v_batch boolean := false;
begin
  if p_secret is null or p_secret <> (select value from sc_private_settings where key = 'cron_secret') then raise exception 'not authorized'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    select * into t from tracks where id = x ->> 'track_id';
    continue when t.id is null;
    filled := null;
    r := null;
    if x ->> 'outcome' = 'nix' then
      select * into r from tracker_rows where source_id = (x ->> 'source_id')::uuid and row_n = (x ->> 'row_n')::int and artist_id = t.artist_id;
      if r.source_id is not null and ((t.leak_date is null and r.leak_date is not null) or (nullif(t.album, '') is null and r.album is not null)) then
        if not v_batch then
          perform sc_begin_batch('tracker', 'NIX tracker match: leak dates and eras');
          v_batch := true;
        end if;
        update tracks set leak_date = coalesce(leak_date, r.leak_date), album = coalesce(nullif(album, ''), r.album) where id = t.id;
        filled := concat_ws(', ', case when t.leak_date is null and r.leak_date is not null then 'leak date ' || r.leak_date end,
                                  case when nullif(t.album, '') is null and r.album is not null then 'era ' || r.album end);
        n_fill := n_fill + 1;
      end if;
    end if;
    insert into tracker_match_tries (track_id, outcome, source_id, row_n, filled, note)
    values (t.id, coalesce(x ->> 'outcome', 'nix-none'), r.source_id, r.row_n, filled, left(x ->> 'note', 300))
    on conflict (track_id) do update set outcome = excluded.outcome, source_id = excluded.source_id, row_n = excluded.row_n,
      filled = excluded.filled, note = excluded.note, tried_at = now();
  end loop;
  return jsonb_build_object('filled', n_fill);
end $$;

revoke execute on function public.sc_tracker_match_next(text, int), public.sc_tracker_match_save(text, jsonb) from public, anon, authenticated;

insert into nix_tasks (name, fn, body, every, max_every, enabled)
values ('tracker-match', 'tracker-match', '{}', interval '2 minutes', interval '30 minutes', true)
on conflict (name) do nothing;

-- NIX stops guessing eras from dates; eras now come from tracker rows.
update sc_private_settings set value = 'titles,notes,status' where key = 'nix_suggest_kinds' and value = 'titles,notes,status,eras';
