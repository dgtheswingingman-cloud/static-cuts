-- The weekly "help wanted" post, made general (owner, 3 Dec: "only the most
-- extreme nerds care about the date a released song was originally leaked").
-- It was five leaked songs with no leak date. Now: one main artist a week
-- (most followed first, not the same one within 8 weeks) and five of their
-- most played songs that are missing something anyone might know:
--   heard it?      status unknown (leaked, snippet, or not real?)
--   no cover       no cover art
--   release date?  a released song with no date
--   which album?   no album or era
-- No leak dates. Still only posted once the owner approves it (now in
-- Control room > Work > Posts & picks).

create or replace function public.sc_social_help(p_day date) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  with gaps as (
    select t.id, t.title, t.artist_id, a.name artist, coalesce(t.cover_url, t.fan_cover_url) cover, a.image_url photo,
      coalesce(p.listeners, 0) listeners,
      case when t.release_status = 'unconfirmed' then 'heard it?'
           when coalesce(t.cover_url, t.fan_cover_url) is null then 'no cover'
           when t.release_status = 'released' and t.release_date is null then 'release date?'
           when t.album is null and t.release_status in ('released', 'leaked') then 'which album?' end gap
    from tracks t join artists a on a.id = t.artist_id
    left join track_popularity p on p.track_id = t.id
    where t.parent_track_id is null and t.artist_id in (select artist_id from launch_artists)),
  pick as (
    select g.artist_id from gaps g
    where g.gap is not null and g.listeners > 0
      and not exists (select 1 from social_posts s where s.kind = 'help_wanted' and s.post_date > p_day - 56
                      and s.post_date <> p_day and s.ref ->> 'artist_id' = g.artist_id)
    group by g.artist_id having count(*) >= 3
    order by (select count(*) from follows f where f.artist_id = g.artist_id) desc, md5(g.artist_id || p_day::text)
    limit 1)
  select jsonb_build_object(
    'artist_id', (select artist_id from pick),
    'artist', (select a.name from artists a join pick on pick.artist_id = a.id),
    'songs', coalesce((select jsonb_agg(to_jsonb(x) - 'listeners' order by x.listeners desc) from (
        select id, title, artist, cover, photo, gap, listeners from gaps
        where artist_id = (select artist_id from pick) and gap is not null and listeners > 0
        order by listeners desc limit 5) x), '[]'::jsonb));
$$;

create or replace function public.sc_social_help_captions(r jsonb) returns jsonb
language sql immutable set search_path to 'public' as $$
  select jsonb_build_object(
    'instagram', 'HELP WANTED // Know your ' || (r ->> 'artist') || '?' || E'\n\n'
      || (select string_agg((s ->> 'title') || ' – ' || (s ->> 'gap'), E'\n') from jsonb_array_elements(r -> 'songs') s)
      || E'\n\nKnow the answer? Fill it in at static-cuts.com/help (link in bio). Every answer is checked before it goes on the archive.'
      || E'\n\n#unreleased #helpwanted #staticcuts',
    'tiktok', 'help wanted: know your ' || (r ->> 'artist') || '? fill the gaps on static-cuts.com/help #unreleased #fyp #staticcuts',
    'x', 'HELP WANTED // Know your ' || (r ->> 'artist') || '?' || E'\n'
      || (select string_agg((s ->> 'title') || ' – ' || (s ->> 'gap'), E'\n') from (select s from jsonb_array_elements(r -> 'songs') s limit 3) y)
      || E'\nstatic-cuts.com/help?artist=' || (r ->> 'artist_id'));
$$;

-- This Sunday's one (not approved yet) is remade the new way.
do $$
declare p record; r jsonb;
begin
  for p in select id, post_date from social_posts
           where kind = 'help_wanted' and posted = '{}'::jsonb and not ref ? 'approved_at' and post_date >= current_date loop
    r := sc_social_help(p.post_date);
    if jsonb_array_length(r -> 'songs') >= 3 then
      update social_posts set ref = r, captions = sc_social_help_captions(r) where id = p.id;
    else
      delete from social_posts where id = p.id;
    end if;
  end loop;
end $$;
