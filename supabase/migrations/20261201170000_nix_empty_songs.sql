-- NIX upgrades (owner said "do all", 1 Dec):
--
-- 1. Bare songs. ~71,000 songs are "unconfirmed" with nothing else known, so
--    they're kept out of Google. 21,700 of them belong to artists with a
--    tracker. Tracker matching now also offers these songs: if NIX picks a
--    tracker row for one, it takes the row's status (leaked / snippet /
--    released) plus any empty leak date, era, producers and features. Picks
--    still go through the 10% Claude check and the 15% switch-off.
-- 2. Genius matching tries bare songs first within each artist, so a match
--    fills their album and date.
-- 3. Leak dates written in tracker notes ("Leaked on October 7, 2022") fill
--    songs and versions with exactly that title, when the date column is
--    blank. Only full dates; only when every matching row agrees.

do $m$
declare d text; n text;
begin
  -- 1a. tracker-match: offer unconfirmed songs too
  d := pg_get_functiondef('public.sc_tracker_match_next(text, integer)'::regprocedure);
  n := d;
  n := replace(n, $a$nullif(t.featured_artists, '') is null need_feat,$a$,
                  $a$nullif(t.featured_artists, '') is null need_feat, t.release_status = 'unconfirmed' need_status,$a$);
  n := replace(n, $a$where t.parent_track_id is null and t.release_status in ('leaked', 'snippet')
      and (t.leak_date is null or nullif(t.album, '') is null or nullif(t.producers, '') is null)$a$,
                  $a$where t.parent_track_id is null and t.release_status in ('leaked', 'snippet', 'unconfirmed')
      and (t.release_status = 'unconfirmed' or t.leak_date is null or nullif(t.album, '') is null or nullif(t.producers, '') is null)$a$);
  n := replace(n, $a$order by exists (select 1 from launch_artists l where l.artist_id = t.artist_id) desc, coalesce(w.weight, 0) desc, t.id$a$,
                  $a$order by exists (select 1 from launch_artists l where l.artist_id = t.artist_id) desc, coalesce(w.weight, 0) desc,
             (t.release_status = 'unconfirmed'), t.id$a$);
  n := replace(n, $a$or (s.need_prod and r.producers is not null) or (s.need_feat and r.featuring is not null))$a$,
                  $a$or (s.need_prod and r.producers is not null) or (s.need_feat and r.featuring is not null)
               or s.need_status)
          -- a bare song only takes a row that says what the song is
          and (not s.need_status or lower(r.status) in ('leaked', 'snippet', 'released'))$a$);
  if n = d or position('need_status)' in n) = 0 or position($a$'snippet', 'unconfirmed'$a$ in n) = 0
     or position($a$(t.release_status = 'unconfirmed'), t.id$a$ in n) = 0 then
    raise exception 'tracker next anchors not found';
  end if;
  execute n;

  -- 1b. tracker-match save: a bare song takes the row's status
  d := pg_get_functiondef('public.sc_tracker_match_save(text, jsonb)'::regprocedure);
  n := d;
  n := replace(n, $a$declare x jsonb; r tracker_rows%rowtype; t tracks%rowtype; filled text;$a$,
                  $a$declare x jsonb; r tracker_rows%rowtype; t tracks%rowtype; filled text; v_st text; v_src text; v_url text;$a$);
  n := replace(n, $a$      filled := concat_ws(', ',
        case when t.leak_date is null and r.leak_date is not null then 'leak date ' || r.leak_date end,$a$,
                  $a$      v_st := case when t.release_status = 'unconfirmed' and lower(r.status) in ('leaked', 'snippet', 'released') then lower(r.status) end;
      -- a released song has no leak date
      if coalesce(v_st, t.release_status) = 'released' then r.leak_date := null; end if;
      select concat(ss.title, ' (' || ss.tab_name || ')'), ss.url into v_src, v_url from sheet_sources ss where ss.id = r.source_id;
      filled := concat_ws(', ',
        case when v_st is not null then 'status ' || v_st end,
        case when t.leak_date is null and r.leak_date is not null then 'leak date ' || r.leak_date end,$a$);
  n := replace(n, $a$                          featured_artists = coalesce(nullif(featured_artists, ''), r.featuring)
        where id = t.id;$a$,
                  $a$                          featured_artists = coalesce(nullif(featured_artists, ''), r.featuring),
                          release_status = coalesce(v_st, release_status),
                          status_source = case when v_st is not null then v_src else status_source end,
                          status_source_url = case when v_st is not null then v_url else status_source_url end
        where id = t.id;$a$);
  n := replace(n, $a$'NIX tracker match: leak dates, eras and credits'$a$, $a$'NIX tracker match: statuses, leak dates, eras and credits'$a$);
  if n = d or position('v_st := case' in n) = 0 or position('release_status = coalesce(v_st' in n) = 0 then
    raise exception 'tracker save anchors not found';
  end if;
  execute n;

  -- 2. genius-match: bare songs first within each artist
  d := pg_get_functiondef('public.sc_genius_match_next(text, integer)'::regprocedure);
  n := replace(d, $a$coalesce(w.weight, 0) desc, (t.release_status in ('leaked', 'snippet', 'released')) desc, t.id$a$,
                  $a$coalesce(w.weight, 0) desc,
           (t.release_status = 'unconfirmed' and nullif(t.album, '') is null and t.release_date is null and t.leak_date is null) desc,
           (t.release_status in ('leaked', 'snippet', 'released')) desc, t.id$a$);
  if n = d then raise exception 'genius next anchor not found'; end if;
  execute n;
end $m$;

-- 3. Leak dates from tracker notes
create or replace function public.sc_notes_leak_date(p_notes text) returns date
language sql immutable set search_path to 'public' as $$
  select to_date(m[1] || ' ' || m[2] || ' ' || m[3], 'Month DD YYYY')
  from regexp_match(p_notes, '(?:^|[^a-z])leaked\s+(?:on\s+)?(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+((?:19|20)\d\d)', 'i') m
  where m[2]::int between 1 and 31;
$$;

create or replace function public.sc_tracker_notes_leak_fill() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare n int := 0;
begin
  create temp table _nl on commit drop as
  select t.id, min(sc_notes_leak_date(r.notes)) d
  from tracker_rows r
  join tracks t on t.artist_id = r.artist_id and lower(t.title) = lower(r.title)
  where r.leak_date is null and lower(r.status) = 'leaked' and sc_notes_leak_date(r.notes) is not null
    and t.leak_date is null and t.release_status in ('leaked', 'snippet')
  group by t.id
  having count(distinct sc_notes_leak_date(r.notes)) = 1 and min(sc_notes_leak_date(r.notes)) <= current_date;
  if exists (select 1 from _nl) then
    perform sc_begin_batch('tracker', 'Leak dates from tracker notes');
    update tracks t set leak_date = x.d from _nl x where t.id = x.id and t.leak_date is null;
    get diagnostics n = row_count;
  end if;
  return n;
end $$;
revoke execute on function public.sc_tracker_notes_leak_fill() from public, anon, authenticated;

insert into nix_tasks (name, every, max_every, enabled, at_time, steps)
values ('tracker-notes-leaks', interval '1 day', interval '1 day', true, time '05:23',
        '[{"sql": "public.sc_tracker_notes_leak_fill()", "name": "filled"}]'::jsonb)
on conflict (name) do nothing;
