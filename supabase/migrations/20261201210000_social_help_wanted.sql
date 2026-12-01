-- Weekly "help wanted" post (owner said yes 1 Dec): five leaked songs by the
-- launch artists that still have no leak date, asking fans who know to fill
-- it in on static-cuts.com/help. Made every Thursday for that Sunday, and
-- only posted (Sunday 18:00) once the owner approves it in Control room >
-- Owner. Not approved by then: skipped.

alter table public.social_posts drop constraint social_posts_kind_check;
alter table public.social_posts add constraint social_posts_kind_check
  check (kind = any (array['song_of_day', 'on_this_day', 'album_of_week', 'monthly', 'help_wanted']));

create or replace function public.sc_social_help(p_day date) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('songs', coalesce(jsonb_agg(to_jsonb(x) order by x.rk), '[]'::jsonb)) from (
    select t.id, t.title, a.name artist, coalesce(t.cover_url, t.fan_cover_url) cover, a.image_url photo,
           row_number() over (order by coalesce(p.listeners, 0) desc, md5(t.id || p_day::text)) rk
    from tracks t join artists a on a.id = t.artist_id
    left join track_popularity p on p.track_id = t.id
    where t.parent_track_id is null and t.release_status = 'leaked' and t.leak_date is null
      and t.artist_id in (select artist_id from launch_artists)
      -- not one asked about in the last 8 weeks
      and not exists (select 1 from social_posts s where s.kind = 'help_wanted' and s.post_date > p_day - 56
                      and s.ref -> 'songs' @> jsonb_build_array(jsonb_build_object('id', t.id)))
    order by 6 limit 5) x;
$$;

create or replace function public.sc_social_help_captions(r jsonb) returns jsonb
language sql immutable set search_path to 'public' as $$
  select jsonb_build_object(
    'instagram', 'HELP WANTED // When did these leak?' || E'\n\n'
      || (select string_agg((s ->> 'artist') || ' – ' || (s ->> 'title'), E'\n') from jsonb_array_elements(r -> 'songs') s)
      || E'\n\nKnow the date? Fill it in at static-cuts.com/help (link in bio). Every answer is checked before it goes on the archive.'
      || E'\n\n#leaks #unreleased #helpwanted #staticcuts',
    'tiktok', 'help wanted: when did these leak? fill it in on static-cuts.com/help #leaks #unreleased #fyp #staticcuts',
    'x', 'HELP WANTED // When did these leak?' || E'\n'
      || (select string_agg((s ->> 'artist') || ' – ' || (s ->> 'title'), E'\n') from (select s from jsonb_array_elements(r -> 'songs') s limit 3) y)
      || E'\nstatic-cuts.com/help');
$$;

-- Help posts go out at 18:00.
create or replace function public.sc_social_post_time(p_kind text) returns time
language sql immutable as $$
  select case p_kind when 'on_this_day' then time '12:00' when 'monthly' then time '12:30'
                     when 'song_of_day' then time '17:00' when 'album_of_week' then time '18:30'
                     when 'help_wanted' then time '18:00' end;
$$;

-- Due only once approved.
create or replace function public.sc_social_due(p_platform text) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'post_date', s.post_date,
           'caption', coalesce(s.captions ->> p_platform, s.captions ->> 'x', ''))
           order by sc_social_post_time(s.kind)), '[]'::jsonb)
  from social_posts s
  where s.post_date = (now() at time zone 'Europe/London')::date
    and sc_social_post_time(s.kind) is not null
    and (now() at time zone 'Europe/London')::time >= sc_social_post_time(s.kind)
    and not (s.posted ? p_platform)
    and (s.kind <> 'help_wanted' or s.ref ? 'approved_at')
    and (select count(*) from social_post_log l where l.post_id = s.id and l.platform = p_platform and not l.ok) < 3;
$$;

-- Owner: the help posts waiting, and approve / skip one.
create or replace function public.owner_social_help() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not is_owner() then raise exception 'not authorized'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'post_date', post_date, 'songs', ref -> 'songs',
            'approved', ref ? 'approved_at', 'skipped', ref ? 'skipped_at', 'posted', posted <> '{}'::jsonb,
            'caption', captions ->> 'instagram') order by post_date desc), '[]')
          from social_posts where kind = 'help_wanted' and post_date >= (now() at time zone 'Europe/London')::date - 7);
end $$;

create or replace function public.owner_social_help_decide(p_id uuid, p_approve boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if not is_owner() then raise exception 'not authorized'; end if;
  update social_posts set ref = (ref - 'approved_at' - 'skipped_at')
      || case when p_approve then jsonb_build_object('approved_at', now()) else jsonb_build_object('skipped_at', now()) end
  where id = p_id and kind = 'help_wanted' and posted = '{}'::jsonb;
end $$;
grant execute on function public.owner_social_help() to authenticated;
grant execute on function public.owner_social_help_decide(uuid, boolean) to authenticated;

-- Thursday: make Sunday's help post.
do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.sc_social_build(date)'::regprocedure);
  n := replace(d, $a$  return made;
end $function$$a$, $a$  if extract(isodow from d) = 4 and not exists (select 1 from social_posts where post_date = d + 3 and kind = 'help_wanted') then
    r := sc_social_help(d + 3);
    if jsonb_array_length(r -> 'songs') >= 3 then
      insert into social_posts (post_date, kind, ref, captions) values (d + 3, 'help_wanted', r, sc_social_help_captions(r));
      made := made + 1;
    end if;
  end if;
  return made;
end $function$$a$);
  if n = d then raise exception 'anchor not found'; end if;
  execute n;
end $m$;
