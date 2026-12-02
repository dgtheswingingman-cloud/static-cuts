-- 2 Dec: possible duplicates across artists were grouped by title alone, so
-- unrelated pairs of collaborators ended up in one group (80 different songs
-- called "Crazy"). Now one group per pair of artists who work together, and
-- no group may span more than 4 artists. The review queue went 962 -> 417.
do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.sc_refresh_duplicate_candidates()'::regprocedure);
  n := replace(d, E'    cross join lateral (values (a.id, a.artist_id), (b.id, b.artist_id)) x(id, artist_id)\r\n    group by a.key\r\n',
                  E'    cross join lateral (values (a.id, a.artist_id), (b.id, b.artist_id)) x(id, artist_id)\r\n    -- One group per pair of artists who work together (2 Dec): grouping by\r\n    -- title alone joined unrelated pairs (80 different songs called Crazy).\r\n    group by a.key, a.artist_id, b.artist_id\r\n');
  if n = d then raise exception 'anchor 1 not found'; end if;
  d := n;
  n := replace(d, E'  delete from duplicate_candidates;\r\n',
                  E'  -- Never offer a group spanning more than 4 artists: that is a shared title, not a copy.\r\n  delete from _dc where cardinality(artists) > 4;\r\n  delete from duplicate_candidates;\r\n');
  if n = d then raise exception 'anchor 2 not found'; end if;
  execute n;
end $m$;
