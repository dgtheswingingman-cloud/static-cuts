-- "2026 in leaks": a public year-in-review page (/recap/2026) built from the
-- archive itself, rebuilt every night for the current year (nix_tasks
-- 'recap'), cached in site_cache ('recap_<year>'). Owner said ok 30 Nov.
-- Sections: the year in numbers, the biggest leaks (ListenBrainz listeners,
-- collectors, ratings and versions), the artists who leaked the most, leaks
-- that finally came out, leaks per month, albums of the week, and the top
-- contributors (only those who show their contributions).

create or replace function public.sc_recap_build(p_year int)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
set statement_timeout to '120s'
as $$
declare
  y0 date := make_date(p_year, 1, 1);
  y1 date := make_date(p_year + 1, 1, 1);
  t0 timestamptz := make_date(p_year, 1, 1)::timestamptz;
  t1 timestamptz := make_date(p_year + 1, 1, 1)::timestamptz;
  v jsonb;
begin
  with leaks as (
    select t.id, t.title, t.artist_id, a.name artist, t.leak_date, t.release_status,
           (sc_track_cover(t.id) ->> 'url') cover,
           coalesce(p.listeners, 0) listeners,
           (select count(*) from track_ownership o where o.track_id = t.id) collectors,
           coalesce(rs.rating_count, 0) ratings,
           (select count(*) from tracks v where v.parent_track_id = t.id) versions
    from tracks t
    join artists a on a.id = t.artist_id
    left join track_popularity p on p.track_id = t.id
    left join track_rating_stats rs on rs.track_id = t.id
    where t.parent_track_id is null and t.leak_date >= y0 and t.leak_date < y1
  ),
  ranked as (
    select *, listeners + 400 * collectors + 150 * ratings + 60 * versions score from leaks
  )
  select jsonb_build_object(
    'year', p_year,
    'built_at', now(),
    'numbers', jsonb_build_object(
      'leaked', (select count(*) from leaks),
      'leak_artists', (select count(distinct artist_id) from leaks),
      'released', (select count(*) from tracks where parent_track_id is null and release_date >= y0 and release_date < y1),
      'finally_out', (select count(*) from tracks where parent_track_id is null and release_date >= y0 and release_date < y1
                        and leak_date is not null and leak_date < release_date),
      'added', (select count(*) from tracks where created_at >= t0 and created_at < t1),
      'artists', (select count(*) from artists)),
    'biggest', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'title', title, 'artist', artist, 'artist_id', artist_id,
                  'leak_date', leak_date, 'status', release_status, 'cover', cover, 'listeners', listeners,
                  'collectors', collectors, 'versions', versions) order by score desc, leak_date desc), '[]'::jsonb)
                from (select * from ranked order by score desc, leak_date desc limit 20) b),
    'artists_most', (select coalesce(jsonb_agg(jsonb_build_object('artist', artist, 'artist_id', artist_id, 'n', n,
                       'photo', (select image_url from artists where id = x.artist_id)) order by n desc, artist), '[]'::jsonb)
                     from (select artist_id, artist, count(*) n from leaks group by 1, 2 order by 3 desc, 2 limit 10) x),
    'finally_out', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'artist', a.name, 'artist_id', t.artist_id,
                      'leak_date', t.leak_date, 'release_date', t.release_date, 'album', t.album,
                      'cover', (sc_track_cover(t.id) ->> 'url'), 'days', t.release_date - t.leak_date)
                      order by t.release_date - t.leak_date desc), '[]'::jsonb)
                    from (select * from tracks where parent_track_id is null and release_date >= y0 and release_date < y1
                          and leak_date is not null and leak_date < release_date
                          order by release_date - leak_date desc limit 12) t
                    join artists a on a.id = t.artist_id),
    'months', (select coalesce(jsonb_agg(n order by m), '[]'::jsonb)
               from (select m, (select count(*) from leaks where extract(month from leak_date) = m) n
                     from generate_series(1, 12) m) z),
    'albums', (select coalesce(jsonb_agg(jsonb_build_object('title', title, 'artist', (select name from artists where id = p.artist_id),
                 'artist_id', artist_id, 'cover', cover, 'week', week_start, 'year', year) order by week_start), '[]'::jsonb)
               from aotw_picks p where week_start >= y0 and week_start < y1),
    'contributors', (select coalesce(jsonb_agg(jsonb_build_object('id', x.user_id, 'name', x.name, 'n', x.n) order by x.n desc), '[]'::jsonb)
                     from (select c.user_id, coalesce(pr.display_name, 'someone') name, count(*) n
                           from track_credits c join profiles pr on pr.id = c.user_id
                           where c.at >= t0 and c.at < t1 and sc_contributions_visible(c.user_id)
                           group by 1, 2 order by 3 desc limit 10) x)
  ) into v;

  insert into site_cache (key, data, updated_at) values ('recap_' || p_year, v, now())
  on conflict (key) do update set data = excluded.data, updated_at = now();
  return jsonb_build_object('year', p_year, 'leaked', v -> 'numbers' -> 'leaked');
end $$;

-- The page reads the cached recap (anyone can).
create or replace function public.rpc_recap(p_year int)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select data from site_cache where key = 'recap_' || p_year;
$$;

revoke execute on function public.sc_recap_build(int) from public, anon, authenticated;
grant execute on function public.rpc_recap(int) to anon, authenticated;

-- Rebuilt every night for the current year.
insert into nix_tasks (name, every, max_every, enabled, at_time, steps)
values ('recap', interval '1 day', interval '1 day', true, time '04:43',
        '[{"sql": "public.sc_recap_build(extract(year from now() at time zone ''Europe/London'')::int)", "name": "recap"}]'::jsonb)
on conflict (name) do nothing;

select public.sc_recap_build(2026);

-- Tweaks (applied live after the first build): "finally came out" keeps at most
-- 2 songs per artist (one album took every row), and the owner's own account
-- (bulk imports) is left out of the top contributors.
do $do$
declare
  d text := pg_get_functiondef('public.sc_recap_build(int)'::regprocedure);
  o0 text := $p$                     from (select c.user_id, coalesce(pr.display_name, 'someone') name, count(*) n
                           from track_credits c join profiles pr on pr.id = c.user_id
                           where c.at >= t0 and c.at < t1 and sc_contributions_visible(c.user_id)
                           group by 1, 2 order by 3 desc limit 10) x)$p$;
  n0 text := $p$                     from (select g.user_id, coalesce(pr.display_name, 'someone') name, g.n
                           from (select c.user_id, count(*) n from track_credits c
                                 where c.at >= t0 and c.at < t1 group by 1 order by 2 desc limit 40) g
                           join profiles pr on pr.id = g.user_id
                           where sc_contributions_visible(g.user_id)
                             and g.user_id::text is distinct from (select value from sc_private_settings where key = 'owner_user_id')
                           order by g.n desc limit 10) x)$p$;
  o1 text := $p$                    from (select * from tracks where parent_track_id is null and release_date >= y0 and release_date < y1
                          and leak_date is not null and leak_date < release_date
                          order by release_date - leak_date desc limit 12) t$p$;
  n1 text := $p$                    from (select * from (
                            select x.*, row_number() over (partition by x.artist_id order by x.release_date - x.leak_date desc, x.title) rn
                            from tracks x where x.parent_track_id is null and x.release_date >= y0 and x.release_date < y1
                              and x.leak_date is not null and x.leak_date < x.release_date) r
                          where r.rn <= 2
                          order by r.release_date - r.leak_date desc limit 12) t$p$;
begin
  if position(o0 in d) > 0 then d := replace(d, o0, n0); end if;
  if position(o1 in d) > 0 then d := replace(d, o1, n1); end if;
  execute d;
end;
$do$;

select public.sc_recap_build(2026);
