-- Import review counted only the 1,000 songs the page could load ("Waiting
-- 1,000", "Artist: all (1,000)") and its artist list only had artists in
-- those 1,000. Now the artist list and counts come from the server, and
-- picking an artist loads that artist's waiting songs (most played first).

create or replace function public.admin_import_artist_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  if not is_moderator() then raise exception 'not authorized'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_array(name, n) order by n desc, name), '[]'::jsonb)
          from (select a.name, count(*) n from import_suggestions s join artists a on a.id = s.artist_id
                where s.state = 'open' group by a.name) x);
end $$;

-- The waiting list, optionally one artist's, most played first.
create or replace function public.admin_import_suggestions_by(p_artist text default null, p_limit int default 1000)
returns table (id uuid, artist_id text, artist_name text, source text, title text, status_guess text, url text, album text,
               release_date date, main_artist_name text, extra jsonb, created_at timestamptz, version_of text)
language sql
stable
security definer
set search_path to 'public'
as $$
  select s.id, s.artist_id, a.name, s.source, s.title, s.status_guess, s.url, s.album, s.release_date, s.main_artist_name, s.extra, s.created_at,
         (select t.title from tracks t where t.id = sc_main_song(s.artist_id, (sc_version_info(s.title)).base))
  from import_suggestions s join artists a on a.id = s.artist_id
  where is_moderator() and s.state = 'open' and (nullif(p_artist, '') is null or a.name = p_artist)
  order by coalesce((s.extra ->> 'listeners')::numeric, (s.extra ->> 'pageviews')::numeric, -1) desc, s.title
  limit greatest(1, least(coalesce(p_limit, 1000), 1000));
$$;

revoke execute on function public.admin_import_artist_counts(), public.admin_import_suggestions_by(text, int) from public, anon;
