-- Auto-posting the daily social posts (owner asked 30 Nov: "automate posts on
-- socials"). The posts, captions and pictures already exist (social_posts,
-- /social/slide); the social-post edge function (every 5 minutes, nix_tasks
-- 'social-post') sends today's ones once their time comes and ticks them off
-- on Posts & picks, the same tick as posting by hand.
--   on this day       12:00 UK
--   last month        12:30 on the 1st
--   song of the day   17:00
--   album of the week 18:30 on Mondays
-- Each platform has an on/off switch (Posts & picks), off until the owner
-- turns it on. A post is tried at most 3 times per platform; failures raise an
-- owner alarm (owner_alerts).

create table if not exists public.social_post_log (
  id bigint generated always as identity primary key,
  post_id uuid not null references public.social_posts (id) on delete cascade,
  platform text not null,
  ok boolean not null,
  external_id text,
  error text,
  at timestamptz not null default now()
);
create index if not exists social_post_log_post_idx on public.social_post_log (post_id, platform);
alter table public.social_post_log enable row level security;
revoke all on public.social_post_log from anon, authenticated;

-- Public bucket for the JPEG copies Instagram needs (it only takes JPEGs from a URL).
insert into storage.buckets (id, name, public) values ('social', 'social', true) on conflict (id) do nothing;

create or replace function public.sc_social_post_time(p_kind text)
returns time language sql immutable as $$
  select case p_kind when 'on_this_day' then time '12:00' when 'monthly' then time '12:30'
                     when 'song_of_day' then time '17:00' when 'album_of_week' then time '18:30' end;
$$;

-- Today's posts due on a platform (time passed, not posted there, < 3 failures).
create or replace function public.sc_social_due(p_platform text)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'post_date', s.post_date,
           'caption', coalesce(s.captions ->> p_platform, s.captions ->> 'x', ''))
           order by sc_social_post_time(s.kind)), '[]'::jsonb)
  from social_posts s
  where s.post_date = (now() at time zone 'Europe/London')::date
    and sc_social_post_time(s.kind) is not null
    and (now() at time zone 'Europe/London')::time >= sc_social_post_time(s.kind)
    and not (s.posted ? p_platform)
    and (select count(*) from social_post_log l where l.post_id = s.id and l.platform = p_platform and not l.ok) < 3;
$$;

create or replace function public.sc_social_done(p_id uuid, p_platform text, p_ok boolean, p_external text, p_error text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into social_post_log (post_id, platform, ok, external_id, error) values (p_id, p_platform, p_ok, p_external, left(p_error, 1000));
  if p_ok then
    update social_posts set posted = posted || jsonb_build_object(p_platform, now()) where id = p_id;
  end if;
end $$;

-- Switches and status for Posts & picks.
create or replace function public.admin_social_auto()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  if not is_admin() then raise exception 'not authorized'; end if;
  return jsonb_build_object(
    'on', jsonb_build_object(
      'x', coalesce((select value from sc_private_settings where key = 'social_auto_x'), 'off') = 'on',
      'instagram', coalesce((select value from sc_private_settings where key = 'social_auto_instagram'), 'off') = 'on',
      'tiktok', coalesce((select value from sc_private_settings where key = 'social_auto_tiktok'), 'off') = 'on'),
    'status', coalesce((select value::jsonb from sc_private_settings where key = 'social_auto_status'), '{}'::jsonb),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object('platform', l.platform, 'ok', l.ok, 'error', l.error, 'at', l.at, 'kind', s.kind)
                                         order by l.at desc), '[]'::jsonb)
               from (select * from social_post_log order by at desc limit 10) l join social_posts s on s.id = l.post_id));
end $$;

create or replace function public.admin_social_auto_set(p_platform text, p_on boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not sc_is_owner_account() then raise exception 'only the owner can switch auto-posting'; end if;
  if p_platform not in ('x', 'instagram', 'tiktok') then raise exception 'unknown platform'; end if;
  insert into sc_private_settings (key, value) values ('social_auto_' || p_platform, case when p_on then 'on' else 'off' end)
  on conflict (key) do update set value = excluded.value;
end $$;

revoke execute on function public.sc_social_due(text), public.sc_social_done(uuid, text, boolean, text, text) from public, anon, authenticated;
revoke execute on function public.admin_social_auto(), public.admin_social_auto_set(text, boolean) from public, anon;

insert into nix_tasks (name, fn, body, every, max_every, enabled)
values ('social-post', 'social-post', '{}'::jsonb, interval '5 minutes', interval '5 minutes', true)
on conflict (name) do nothing;
