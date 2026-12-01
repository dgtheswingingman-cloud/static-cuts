-- 1 Dec: a bulk merge folded 221 different songs that only shared a title
-- (30 artists' "Touchdown" into T.I.'s, XXXTENTACION's "Moonlight" into
-- Ariana Grande's...). All undone the same night. This stops it happening
-- again: automatic merges (NIX accepts, auto-merge, scripted clean-ups) now
-- skip any copy that has nothing tying it to the kept song: a different
-- artist with no credit either way and no shared Spotify link or ISRC.
-- People merging by hand on the review pages can still merge anything.

create or replace function public.sc_merge_related(p_keep text, p_dup text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  with s as (select t.*, a.name an from tracks t left join artists a on a.id = t.artist_id where t.id = p_keep),
       d as (select t.*, a.name an from tracks t left join artists a on a.id = t.artist_id where t.id = p_dup),
       named(who, txt) as (
         select (select an from d), lower(concat_ws(' ', s.title, s.featured_artists, s.album)) from s
         union all
         select (select an from s), lower(concat_ws(' ', d.title, d.featured_artists, d.album)) from d)
  select
    (select s.artist_id = d.artist_id from s, d)
    or (select (s.spotify_url is not null and s.spotify_url = d.spotify_url) or (s.isrc is not null and s.isrc = d.isrc) from s, d)
    -- either artist credited on the other's song
    or exists (select 1 from track_appearances x, d where x.track_id = p_keep and x.artist_id = d.artist_id)
    or exists (select 1 from track_appearances x, s where x.track_id = p_dup and x.artist_id = s.artist_id)
    or exists (select 1 from track_appearances x join track_appearances y on y.artist_id = x.artist_id
               where x.track_id = p_keep and y.track_id = p_dup)
    or exists (select 1 from named where who is not null and length(who) >= 2
               and txt ~ ('(^|[^[:alnum:]])' || regexp_replace(lower(who), '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') || '($|[^[:alnum:]])'));
$$;

do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.admin_merge_duplicates(text,text[])'::regprocedure);
  n := replace(d, E'    continue when d.id is null;\r\n',
    E'    continue when d.id is null;\r\n'
    || E'    -- Automatic merges only join copies that are tied to the kept song.\r\n'
    || E'    continue when coalesce(current_setting(''static_cuts.system_job'', true), '''') <> ''''\r\n'
    || E'      and not coalesce(sc_merge_related(p_survivor, v_dup), false);\r\n');
  if n = d then raise exception 'anchor not found'; end if;
  execute n;
end $m$;
