-- Two more kinds of the same song listed twice (owner, 4 Dec: GTBSG check),
-- merged by the hourly duplicates job like the others. Every merge can be
-- undone, and each pair must also pass sc_merge_related.
--
-- A. The copy's title is the song's title with its credited artists in front,
--    as video uploads and trackers name them: "BLADEE & THAIBOY DIGITAL I WILL
--    MAKE YOU BLEED" -> "i will make you bleed", "Jeff Buckley Mojo Pin" ->
--    "Mojo Pin". Only the page's own artist and the song's featured artists
--    count, and Spotify links / ISRCs must not disagree.
-- B. A bare Last.fm entry (unconfirmed, no Spotify link or ISRC) whose title
--    is the song's title missing its first one or two words, on the same
--    album: "Magic Is Strong" -> "My Magic Is Strong" (both GTBSG). The album
--    has to match: without it this also matched different songs
--    ("Everything" -> "All White Everything"). It also has to be the only
--    song on the page it could be.
-- The song with the proper title is kept; anything only the copy had (link,
-- date, album, producers...) fills its gaps.

create or replace function public.sc_duplicate_near_title_pairs(p_limit int default 500)
returns table(copy_id text, keep_id text, rule text)
language sql stable security definer set search_path to 'public' as $f$
  with mains as materialized (
    select t.id, t.artist_id, t.title, t.release_status, t.album, t.featured_artists, t.source_url, t.spotify_url, t.isrc,
           t.length_sec, k.key, k.generic, sc_name_key(a.name) nk
    from tracks t join track_title_keys k on k.track_id = t.id and k.is_main and k.artist_id = t.artist_id
    join artists a on a.id = t.artist_id
    where t.parent_track_id is null and k.key <> ''
  ),
  ax as materialized (select * from mains where length(nk) >= 3 and key like nk || '_%'),
  a as (
    select x.id copy_id, y.id keep_id, 'artists-in-title'::text rule
    from ax x
    join mains y on y.artist_id = x.artist_id and y.id <> x.id
      and length(x.key) > length(y.key) and right(x.key, length(y.key)) = y.key
    cross join lateral (
      select string_agg(n, '|') alt from (
        select distinct sc_name_key(p) n from regexp_split_to_table(x.nk || ',' || coalesce(y.featured_artists, ''),
          '\s*(,|&|;|/|\s[xX]\s|\sand\s|\swith\s|\sfeat\.?\s|\sft\.?\s)\s*') p
        where length(sc_name_key(p)) >= 3) q
    ) names
    where not y.generic and length(y.key) >= 6
      and left(x.key, length(x.key) - length(y.key)) ~ ('^(' || names.alt || ')((and|x|with|feat|ft)?(' || names.alt || '))*$')
      and (x.spotify_url is null or y.spotify_url is null or x.spotify_url = y.spotify_url)
      and (x.isrc is null or y.isrc is null or x.isrc = y.isrc)
  ),
  bx as materialized (
    select * from mains
    where source_url ilike '%last.fm/%' and coalesce(release_status, 'unconfirmed') = 'unconfirmed'
      and spotify_url is null and isrc is null and not generic and length(key) >= 10 and album is not null
  ),
  b0 as (
    select x.id copy_id, y.id keep_id
    from bx x join mains y on y.artist_id = x.artist_id and y.id <> x.id
      and length(y.key) > length(x.key) and right(y.key, length(x.key)) = x.key
    where not y.generic and y.release_status in ('released', 'leaked')
      and y.album is not null and sc_title_key(y.album) = sc_title_key(x.album)
      and (x.length_sec is null or y.length_sec is null or abs(x.length_sec - y.length_sec) <= 3)
      and x.key in (sc_title_key(regexp_replace(lower(y.title), '^\s*\S+\s+', '')),
                    sc_title_key(regexp_replace(lower(y.title), '^\s*\S+\s+\S+\s+', '')))
  ),
  b as (
    select copy_id, keep_id, 'lastfm-short-title'::text rule from b0
    where copy_id in (select copy_id from b0 group by 1 having count(*) = 1)
  )
  select copy_id, keep_id, rule from (select * from a union select * from b) z
  where sc_merge_related(keep_id, copy_id)
  limit greatest(1, least(coalesce(p_limit, 500), 5000))
$f$;
revoke execute on function sc_duplicate_near_title_pairs(int) from public, anon, authenticated;

create or replace function public.sc_duplicate_auto_merge_near(p_limit int default 200) returns int
language plpgsql security definer set search_path to 'public' as $$
declare r record; n int := 0;
begin
  perform set_config('static_cuts.system_job', 'dup-auto-merge', true);
  for r in select * from sc_duplicate_near_title_pairs(p_limit) loop
    -- One merge per copy, and never into a song that was itself just merged away.
    continue when not exists (select 1 from tracks where id = r.copy_id) or not exists (select 1 from tracks where id = r.keep_id);
    perform set_config('static_cuts.batch_id', '', true);
    n := n + admin_merge_duplicates(r.keep_id, array[r.copy_id]);
  end loop;
  perform set_config('static_cuts.batch_id', '', true);
  perform set_config('static_cuts.system_job', '', true);
  return n;
end $$;
revoke execute on function sc_duplicate_auto_merge_near(int) from public, anon, authenticated;

-- Hourly, after the collab merges (before the evidence step).
update nix_tasks set steps = (
  select jsonb_agg(s order by i) from (
    select s, case when s->>'name' = 'evidence' then 4 else o end i
    from jsonb_array_elements(steps) with ordinality e(s, o)
    union all select '{"sql": "public.sc_duplicate_auto_merge_near()", "name": "near titles"}'::jsonb, 3.5) z)
where name = 'duplicates' and steps::text not like '%sc_duplicate_auto_merge_near%';
