-- Pointing search engines at the main artists' pages.
-- 1. The launch artists, for the "Archives" links in every page's footer.
create or replace function public.rpc_footer_artists()
returns table (id text, name text)
language sql stable security definer set search_path to 'public' as $$
  select a.id, a.name from launch_artists l join artists a on a.id = l.artist_id order by a.name;
$$;
grant execute on function public.rpc_footer_artists() to anon, authenticated;

-- 2. The artist's latest leak, for a more specific search description
--    ("Latest leak: X, 3 November 2026").
create or replace function public.rpc_artist_latest_leak(p_artist text)
returns table (title text, leak_date date)
language sql stable security definer set search_path to 'public' as $$
  select t.title, t.leak_date::date from tracks t
  where t.artist_id = p_artist and t.parent_track_id is null and t.release_status = 'leaked'
    and t.leak_date is not null and t.leak_date <= now()
  order by t.leak_date desc limit 1;
$$;
grant execute on function public.rpc_artist_latest_leak(text) to anon, authenticated;
