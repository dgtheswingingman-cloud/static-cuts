-- Artist pages: the overview only shows "Latest activity" (5 songs) and the
-- year the artist started, but it loaded the whole eras list for that
-- (1.2 MB for Kanye West). This returns just those, and the eras list now
-- loads only when the Eras tab is opened.

create or replace function public.rpc_artist_latest(p_artist text) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'since', (select min(coalesce(t.release_date, t.leak_date)) from tracks t
              where t.artist_id = p_artist and t.parent_track_id is null),
    'latest', (select coalesce(jsonb_agg(x order by d desc), '[]'::jsonb) from (
      select coalesce(t.release_date, t.leak_date) d, jsonb_build_object(
        'id', t.id, 'title', t.title, 'album', nullif(trim(t.album), ''),
        'status', coalesce(t.release_status, case when t.is_official then 'released' else 'unconfirmed' end),
        'release_date', t.release_date, 'leak_date', t.leak_date, 'track_number', t.track_number,
        'cover_url', t.cover_url, 'spotify_url', t.spotify_url, 'versions', 0) x
      from tracks t
      where t.artist_id = p_artist and t.parent_track_id is null and coalesce(t.release_date, t.leak_date) is not null
      order by coalesce(t.release_date, t.leak_date) desc limit 5) s));
$$;

revoke execute on function rpc_artist_latest(text) from public;
grant execute on function rpc_artist_latest(text) to anon, authenticated;
