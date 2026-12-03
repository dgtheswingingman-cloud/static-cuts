-- Merge a song that's listed twice because it's a collab (3 Dec, owner:
-- Sematary "TOURNIQUET" was also a bare Ghost Mountain entry).
-- Only merges when the kept song is released and names the other artist
-- as a featured artist (exact name, never just a matching title), and the
-- copy is the same recording (same Spotify link or ISRC) or an empty shell
-- (no links, album, length, producers, owners, ratings, comments or versions).
-- The other artist stays linked to the kept song. Every merge can be undone.

create or replace function public.sc_name_key(p text) returns text
language sql immutable as $$ select regexp_replace(lower(coalesce(p, '')), '[^[:alnum:]]+', '', 'g') $$;

create or replace function public.sc_duplicate_auto_merge_collabs(p_limit int default 200) returns int
language plpgsql security definer set search_path to 'public' as $$
declare r record; n int := 0;
begin
  perform set_config('static_cuts.system_job', 'dup-auto-merge', true);
  for r in
    select distinct on (x.track_id) x.track_id xid, y.track_id yid
    from track_title_keys x
    join track_title_keys y on y.key = x.key and y.artist_id <> x.artist_id and y.is_main and not y.generic
    join tracks tx on tx.id = x.track_id
    join tracks ty on ty.id = y.track_id
    join artists ax on ax.id = tx.artist_id
    where x.is_main and x.key <> '' and not x.generic
      and ty.release_status = 'released'
      and length(sc_name_key(ax.name)) >= 2
      and sc_name_key(ax.name) in (
        select sc_name_key(p) from regexp_split_to_table(coalesce(ty.featured_artists, ''),
          '\s*(,|&|;|/|\s[xX]\s|\sand\s|\swith\s|\sfeat\.?\s|\sft\.?\s)\s*') p)
      and (
        (tx.spotify_url is not null and tx.spotify_url = ty.spotify_url)
        or (tx.isrc is not null and tx.isrc = ty.isrc)
        or (tx.spotify_url is null and tx.isrc is null and tx.length_sec is null and tx.album is null
            and tx.producers is null and tx.deezer_url is null and tx.apple_url is null
            and coalesce(tx.release_status, 'unconfirmed') = 'unconfirmed'
            and not exists (select 1 from track_ownership o where o.track_id = tx.id)
            and not exists (select 1 from ratings g where g.track_id = tx.id)
            and not exists (select 1 from comments m where m.track_id = tx.id)
            and not exists (select 1 from tracks v where v.parent_track_id = tx.id)))
    order by x.track_id, ty.created_at nulls last, ty.id
    limit greatest(1, least(coalesce(p_limit, 200), 2000))
  loop
    continue when not exists (select 1 from tracks where id = r.xid) or not exists (select 1 from tracks where id = r.yid);
    perform set_config('static_cuts.batch_id', '', true);
    n := n + admin_merge_duplicates(r.yid, array[r.xid]);
  end loop;
  perform set_config('static_cuts.batch_id', '', true);
  perform set_config('static_cuts.system_job', '', true);
  return n;
end $$;
revoke execute on function sc_duplicate_auto_merge_collabs(int) from public, anon, authenticated;

-- Hourly, with the other duplicate merges (before the evidence step).
update nix_tasks set steps = (
  select jsonb_agg(s order by i) from (
    select s, case when s->>'name' = 'evidence' then 3 else o end i
    from jsonb_array_elements(steps) with ordinality e(s, o)
    union all select '{"sql": "public.sc_duplicate_auto_merge_collabs()", "name": "collabs"}'::jsonb, 2.5) z)
where name = 'duplicates' and steps::text not like '%sc_duplicate_auto_merge_collabs%';
