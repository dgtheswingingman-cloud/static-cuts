-- Owner (2 Dec): a duplicate is the same artist twice, or a song that
-- credits the other artist (feature, remix, producer, appearance). Across
-- artists, a group now needs that credit on the song itself (or a shared
-- Spotify link / ISRC); working together in general is no longer enough.
do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.sc_refresh_duplicate_candidates()'::regprocedure);
  n := replace(d, E'    join strong st on st.a1 = a.artist_id and st.a2 = b.artist_id\r\n    cross join lateral',
E'    join strong st on st.a1 = a.artist_id and st.a2 = b.artist_id\r\n'
|| E'    join tracks ta on ta.id = a.id\r\n'
|| E'    join tracks tb on tb.id = b.id\r\n'
|| E'    join artists aa on aa.id = a.artist_id\r\n'
|| E'    join artists ab on ab.id = b.artist_id and (\r\n'
|| E'          (ta.spotify_url is not null and ta.spotify_url = tb.spotify_url)\r\n'
|| E'       or (ta.isrc is not null and ta.isrc = tb.isrc)\r\n'
|| E'       or exists (select 1 from track_appearances x where x.track_id = a.id and x.artist_id = b.artist_id)\r\n'
|| E'       or exists (select 1 from track_appearances x where x.track_id = b.id and x.artist_id = a.artist_id)\r\n'
|| E'       or (length(ab.name) >= 2 and position(lower(ab.name) in lower(concat_ws(\' \', ta.title, ta.featured_artists, ta.producers, ta.album))) > 0)\r\n'
|| E'       or (length(aa.name) >= 2 and position(lower(aa.name) in lower(concat_ws(\' \', tb.title, tb.featured_artists, tb.producers, tb.album))) > 0))\r\n    cross join lateral');
  if n = d then raise exception 'anchor not found'; end if;
  execute n;
end $m$;
