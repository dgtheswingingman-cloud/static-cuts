-- Static-Cuts Unwrapped is seasonal (owner, 2 Dec: built when Spotify
-- Wrapped comes out, and kept for as long as Wrapped is out). Open from
-- 1 December to 10 January by default; the dates can be changed in
-- sc_private_settings (unwrapped_from / unwrapped_until as MM-DD).
-- Returns whether it's open and which year it's for (January: last year).
create or replace function public.rpc_unwrapped_season() returns jsonb
language sql stable security definer set search_path to 'public' as $$
  with s as (
    select coalesce((select value from sc_private_settings where key = 'unwrapped_from'), '12-01') f,
           coalesce((select value from sc_private_settings where key = 'unwrapped_until'), '01-10') u,
           to_char(now() at time zone 'Europe/London', 'MM-DD') today,
           extract(year from now() at time zone 'Europe/London')::int y)
  select jsonb_build_object(
    'open', case when f <= u then today between f and u else today >= f or today <= u end,
    'year', case when f > u and today <= u then y - 1 else y end,
    'from', f, 'until', u)
  from s;
$$;
grant execute on function rpc_unwrapped_season() to anon, authenticated;
