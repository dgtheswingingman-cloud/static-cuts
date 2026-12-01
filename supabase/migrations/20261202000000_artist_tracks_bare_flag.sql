-- Artist pages: songs we know nothing about besides a title are flagged
-- 'bare' so the page lists them in their own "Titles only" section at the
-- bottom instead of between real songs.
create or replace function public.rpc_artist_tracks(p_artist_id text)
returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select coalesce(jsonb_agg(x order by x ->> 'title'), '[]'::jsonb) from (
    select jsonb_strip_nulls(jsonb_build_object('id', t.id, 'title', t.title, 'spotify_url', t.spotify_url, 'parent_track_id', t.parent_track_id,
             'is_featured', t.is_featured, 'credit_role', t.credit_role, 'is_official', t.is_official, 'aliases', t.aliases,
             'release_status', t.release_status, 'source', t.source,
             'bare', case when t.parent_track_id is null
                           and coalesce(t.release_status, case when t.is_official then 'released' else 'unconfirmed' end) = 'unconfirmed'
                           and nullif(t.album, '') is null and t.release_date is null and t.leak_date is null
                           and nullif(t.producers, '') is null and nullif(t.featured_artists, '') is null
                           and t.spotify_url is null and t.genius_song_id is null
                           and not exists (select 1 from tracks v where v.parent_track_id = t.id)
                      then true end)) x
    from tracks t where t.artist_id = p_artist_id
    union all
    select jsonb_strip_nulls(jsonb_build_object('id', t.id, 'title', t.title, 'spotify_url', t.spotify_url, 'parent_track_id', t.parent_track_id,
             'is_featured', true, 'is_official', t.is_official, 'aliases', t.aliases,
             'release_status', t.release_status, 'source', t.source,
             'isCrossAppearance', true, 'homeArtistId', t.artist_id, 'homeArtistName', a.name))
    from track_appearances ap join tracks t on t.id = ap.track_id join artists a on a.id = t.artist_id
    where ap.artist_id = p_artist_id and t.artist_id <> p_artist_id
  ) s;
$function$;
