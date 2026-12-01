-- "Keep digging" at the bottom of a song page: other songs by the same
-- artist, so someone who lands on one song from Google has somewhere to go.
-- Same project/era first, then songs of the same kind (leaked with leaked,
-- released with released), then the artist's other known songs. The order
-- within each group is fixed per song (a hash), so it doesn't jump around.
create or replace function public.rpc_song_more(p_id text, p_limit int default 8)
returns table (id text, title text, release_status text, album text, cover_url text)
language sql stable security definer set search_path to 'public' as $$
  with me as (
    select coalesce(t.parent_track_id, t.id) as main, t.artist_id, nullif(t.album, '') as album,
           coalesce(t.release_status, case when t.is_official then 'released' end) as st
    from tracks t where t.id = p_id
  )
  select o.id, o.title, o.release_status, o.album, coalesce(o.cover_url, o.fan_cover_url)
  from tracks o, me
  where o.artist_id = me.artist_id and o.parent_track_id is null and o.id <> me.main and o.id <> p_id
    and (o.release_status in ('released', 'leaked', 'snippet') or o.is_official)
  order by case when me.album is not null and o.album = me.album then 0
                when (me.st = 'released') = (coalesce(o.release_status, 'released') = 'released') then 1
                else 2 end,
           (coalesce(o.cover_url, o.fan_cover_url) is null),
           md5(o.id || p_id)
  limit least(greatest(coalesce(p_limit, 8), 1), 24);
$$;
grant execute on function public.rpc_song_more(text, int) to anon, authenticated;
