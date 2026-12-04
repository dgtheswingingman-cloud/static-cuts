-- Song matching was too slow for big artists (4 Dec: ChatGPT's check of 20
-- Kanye titles timed out). It worked out a title key for every song the
-- artist has (14k for Kanye) on every call. Now it looks the key up in
-- track_title_keys, and only reads alias lists for songs that have aliases.
-- Same results (checked on 210 samples); 20 Kanye titles take about 2 s.

create index if not exists track_title_keys_artist_key on public.track_title_keys (artist_id, key);
create index if not exists tracks_artist_with_aliases on public.tracks (artist_id) where coalesce(aliases, '') <> '';

create or replace function public.sc_match_tracks(p_artist_id text, p_title text)
 returns table(track_id text, title text, release_status text, is_version boolean)
 language sql stable security definer set search_path to 'public' as $function$
  with n as (select sc_title_key(p_title) as k),
  aliased as (
    select tr.id, tr.aliases from tracks tr where tr.artist_id = p_artist_id and coalesce(tr.aliases, '') <> ''
    union
    select tr.id, tr.aliases from track_appearances a join tracks tr on tr.id = a.track_id
      where a.artist_id = p_artist_id and coalesce(tr.aliases, '') <> ''),
  hits as (
    select k.track_id from track_title_keys k, n where k.artist_id = p_artist_id and k.key = n.k
    union
    select k.track_id from track_appearances a join track_title_keys k on k.track_id = a.track_id, n
      where a.artist_id = p_artist_id and k.key = n.k
    union
    select al.id from aliased al, n
      where exists (select 1 from regexp_split_to_table(al.aliases, '\s*[,;/\n]\s*') x where x <> '' and sc_title_key(x) = n.k))
  select tr.id, tr.title, tr.release_status, tr.parent_track_id is not null
  from tracks tr join hits h on h.track_id = tr.id, n
  where p_artist_id is not null and n.k <> ''
  order by (tr.parent_track_id is not null), (tr.artist_id <> p_artist_id), tr.title
  limit 10 $function$;
