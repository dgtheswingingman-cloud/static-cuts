-- Help wanted (owner, 2 Dec): the launch artists for now, plus any artist
-- whose pages start getting real attention: 10+ real visitors (the stricter
-- count from 2 Dec) landing on the artist's page or one of their songs in
-- the last 30 days.

create or replace function public.sc_help_artists() returns table (artist_id text)
language sql stable security definer set search_path to 'public' as $$
  select l.artist_id from launch_artists l
  union
  select coalesce(a.id, t.artist_id)
  from site_visits v
  left join artists a on v.first_path like '/artist/%' and a.id = split_part(v.first_path, '/', 3)
  left join tracks t on v.first_path like '/song/%' and t.id = split_part(v.first_path, '/', 3)
  where v.at >= greatest(now() - interval '30 days', timestamptz '2026-12-02 01:30+00')
    and coalesce(a.id, t.artist_id) is not null
  group by 1
  having count(distinct v.visitor) >= 10;
$$;

do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.sc_social_help(date)'::regprocedure);
  n := replace(d, 'and t.artist_id in (select artist_id from launch_artists)', 'and t.artist_id in (select artist_id from sc_help_artists())');
  if n = d then raise exception 'anchor not found'; end if;
  execute n;
end $m$;
