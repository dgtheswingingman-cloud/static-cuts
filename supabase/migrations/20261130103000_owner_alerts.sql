-- Alarms and a Monday round-up for the owner, by Discord DM and email, so the
-- site can be left alone. (Owner asked 30 Nov: "do email and discord".)
--
-- owner_alerts: one row per message. The owner-notify edge function (every
-- 10 minutes, nix_tasks 'owner-notify') calls sc_owner_alerts_scan(), then
-- sends whatever hasn't been sent: a DM from the Static-Cuts bot to the
-- owner's linked Discord, and an email through Resend (RESEND_API_KEY).
-- Alarms only when something is actually broken; each says what to do; a
-- short "fixed" note when it clears. The same alarm isn't repeated for 12
-- hours. The round-up goes out once each Monday after 8am (UK).

create table if not exists public.owner_alerts (
  id bigint generated always as identity primary key,
  kind text not null,                 -- alarm | fixed | weekly
  key text not null,                  -- what it's about (job:nix-check, nix-offline, site-down, weekly:2026-11-30)
  title text not null,
  body text,
  link text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  sent_discord_at timestamptz,
  sent_email_at timestamptz,
  tries int not null default 0
);
create index if not exists owner_alerts_open_idx on public.owner_alerts (key) where resolved_at is null;
create index if not exists owner_alerts_unsent_idx on public.owner_alerts (created_at) where sent_discord_at is null and sent_email_at is null;
alter table public.owner_alerts enable row level security;
revoke all on public.owner_alerts from anon, authenticated;

-- Raise an alarm (no repeat of the same open alarm within 12 hours).
create or replace function public.sc_owner_alarm(p_key text, p_title text, p_body text, p_link text default null)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $f$
begin
  if exists (select 1 from owner_alerts where key = p_key and kind = 'alarm' and resolved_at is null
             and created_at > now() - interval '12 hours') then
    return false;
  end if;
  insert into owner_alerts (kind, key, title, body, link) values ('alarm', p_key, p_title, p_body, p_link);
  return true;
end $f$;

-- Clear an alarm; sends a short "fixed" note if one was raised.
create or replace function public.sc_owner_alarm_clear(p_key text, p_title text)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $f$
declare n int;
begin
  update owner_alerts set resolved_at = now() where key = p_key and kind = 'alarm' and resolved_at is null;
  get diagnostics n = row_count;
  if n > 0 then
    insert into owner_alerts (kind, key, title, resolved_at) values ('fixed', p_key, p_title, now());
  end if;
  return n > 0;
end $f$;

-- The checks. Jobs: the last 5 runs of a job in the past 3 hours all failed.
create or replace function public.sc_owner_alerts_scan()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $f$
declare r record; msg text; seen timestamptz; raised int := 0; cleared int := 0; wk date;
begin
  for r in
    with recent as (
      select coalesce(label, job) j, status, error, result, started_at,
             row_number() over (partition by coalesce(label, job) order by started_at desc) rn
      from job_runs where started_at > now() - interval '3 hours')
    select j,
           bool_and(status <> 200 or error is not null) filter (where rn <= 5) all_failed,
           count(*) filter (where rn <= 5) n,
           max(coalesce(error, substring(result from '"error"\s*:\s*"((?:[^"\\]|\\.)*)"'), left(result, 300))) filter (where rn = 1) last_msg
    from recent group by j
  loop
    if r.n >= 5 and r.all_failed then
      msg := coalesce(r.last_msg, 'no message');
      if msg ilike '%credit balance%' then
        raised := raised + sc_owner_alarm('job:' || r.j, 'Claude credit has run out',
          'The Claude checker (' || r.j || ') can''t run until the Anthropic credit is topped up. NIX keeps working, but nothing gets checked.',
          'https://console.anthropic.com/settings/billing')::int;
      elsif msg ilike '%quota%' or msg ilike '%rate limit%' or msg ilike '%429%' then
        raised := raised + sc_owner_alarm('job:' || r.j, r.j || ' hit a usage limit',
          'It keeps failing with: ' || left(msg, 200) || '. It usually recovers by itself once the limit resets.', null)::int;
      else
        raised := raised + sc_owner_alarm('job:' || r.j, r.j || ' keeps failing',
          'Its last 5 runs failed. Last message: ' || left(msg, 300), 'https://static-cuts.com/control?tab=nix')::int;
      end if;
    elsif r.n >= 1 and not r.all_failed then
      cleared := cleared + sc_owner_alarm_clear('job:' || r.j, r.j || ' is working again')::int;
    end if;
  end loop;

  -- NIX's PC hasn't checked in for a day.
  select max(last_seen) into seen from nix_ai_workers;
  if seen is not null and seen < now() - interval '24 hours' then
    raised := raised + sc_owner_alarm('nix-offline', 'NIX''s PC has been offline for a day',
      'Last seen ' || to_char(seen at time zone 'Europe/London', 'Dy DD Mon HH24:MI') || '. NIX''s AI work is paused until the PC (and the Static-Cuts app on it) is back on.',
      'https://static-cuts.com/control?tab=nix')::int;
  elsif seen is not null then
    cleared := cleared + sc_owner_alarm_clear('nix-offline', 'NIX''s PC is back online')::int;
  end if;

  -- Monday round-up, once a week after 8am UK time.
  wk := (date_trunc('week', now() at time zone 'Europe/London'))::date;
  if extract(isodow from now() at time zone 'Europe/London') = 1
     and extract(hour from now() at time zone 'Europe/London') >= 8
     and not exists (select 1 from owner_alerts where key = 'weekly:' || wk) then
    insert into owner_alerts (kind, key, title, body, link, resolved_at)
    values ('weekly', 'weekly:' || wk, 'Your week on Static-Cuts', sc_owner_weekly_text(), 'https://static-cuts.com/control', now());
  end if;

  return jsonb_build_object('raised', raised, 'cleared', cleared);
end $f$;

-- The Monday round-up text.
create or replace function public.sc_owner_weekly_text()
returns text
language plpgsql
security definer
set search_path to 'public'
set statement_timeout to '60s'
as $f$
declare
  since timestamptz := now() - interval '7 days';
  msg text[] := '{}';
  songs int; artists int; leaks int; releases int; signups int; waiting int; takedowns int;
  misses text; nix jsonb; rc jsonb; queue text;
begin
  select count(*) into songs from tracks where created_at > since and parent_track_id is null;
  select count(distinct artist_id) into artists from tracks t where t.created_at > since
    and not exists (select 1 from tracks o where o.artist_id = t.artist_id and o.created_at <= since);
  select count(*) filter (where to_status = 'leaked'), count(*) filter (where to_status = 'released')
    into leaks, releases from track_status_events where created_at > since;
  select count(*) into signups from profiles where created_at > since;
  msg := msg || format('Added this week: %s songs, %s new artists. %s songs marked leaked, %s released. %s new sign-ups.',
                       to_char(songs, 'FM999,990'), artists, leaks, releases, signups);

  select report into nix from nix_weekly order by week_start desc limit 1;
  if nix is not null then
    msg := msg || ('NIX: ' || coalesce(nix -> 'lines' ->> 0, '') || ' ' || coalesce(nix -> 'lines' ->> 3, ''));
  end if;

  select count(*) into waiting from nix_suggestions where state = 'open' and check_verdict in ('agree', 'corrected');
  rc := sc_refresh_review_counts();
  select string_agg(k || ' ' || v, ', ' order by v::int desc) into queue
  from jsonb_each_text(rc) e(k, v) where v ~ '^\d+$' and v::int > 0;
  select count(*) into takedowns from takedown_requests where handled_at is null;
  msg := msg || format('Waiting for you: %s NIX suggestions Claude agrees with%s%s.',
                       waiting, case when queue is not null then '; review lists: ' || queue else '' end,
                       case when takedowns > 0 then '; ' || takedowns || ' TAKEDOWN request(s)' else '' end);

  select string_agg(format('"%s" (%s)', query, times), ', ' order by times desc) into misses
  from (select query, times from search_misses where last_at > since and times >= 2 order by times desc limit 5) m;
  if misses is not null then msg := msg || ('Searched for but not found: ' || misses || '.'); end if;

  if (select count(*) from owner_alerts where kind = 'alarm' and created_at > since) > 0 then
    msg := msg || ('Alarms this week: ' || (select string_agg(distinct title, '; ') from owner_alerts where kind = 'alarm' and created_at > since) || '.');
  end if;
  return array_to_string(msg, E'\n\n');
end $f$;

-- For the owner-notify function (service role only).
create or replace function public.sc_owner_alerts_pending()
returns table (id bigint, kind text, title text, body text, link text, need_discord boolean, need_email boolean)
language sql
security definer
set search_path to 'public'
as $f$
  select a.id, a.kind, a.title, a.body, a.link, a.sent_discord_at is null, a.sent_email_at is null
  from owner_alerts a
  where (a.sent_discord_at is null or a.sent_email_at is null) and a.tries < 20
    and a.created_at > now() - interval '3 days'
  order by a.id limit 20;
$f$;

create or replace function public.sc_owner_alerts_mark(p_id bigint, p_discord boolean, p_email boolean)
returns void
language sql
security definer
set search_path to 'public'
as $f$
  update owner_alerts set
    sent_discord_at = case when p_discord then coalesce(sent_discord_at, now()) else sent_discord_at end,
    sent_email_at = case when p_email then coalesce(sent_email_at, now()) else sent_email_at end,
    tries = tries + 1
  where id = p_id;
$f$;

-- Where to send: the owner's linked Discord and account email (never shown).
create or replace function public.sc_owner_contact()
returns jsonb
language sql
security definer
set search_path to 'public', 'auth'
as $f$
  select jsonb_build_object(
    'discord_id', (select l.discord_id from discord_links l where l.user_id::text = s.value limit 1),
    'email', (select u.email from auth.users u where u.id::text = s.value))
  from sc_private_settings s where s.key = 'owner_user_id';
$f$;

-- Owner can see recent alerts in the Control room.
create or replace function public.admin_owner_alerts(p_limit int default 30)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $f$
begin
  if not sc_is_owner_account() then raise exception 'not authorized'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(a) - 'tries' order by a.id desc), '[]'::jsonb)
          from (select * from owner_alerts order by id desc limit greatest(1, least(p_limit, 100))) a);
end $f$;

revoke execute on function public.sc_owner_alarm(text, text, text, text), public.sc_owner_alarm_clear(text, text),
  public.sc_owner_alerts_scan(), public.sc_owner_weekly_text(), public.sc_owner_alerts_pending(),
  public.sc_owner_alerts_mark(bigint, boolean, boolean), public.sc_owner_contact()
  from public, anon, authenticated;
revoke execute on function public.admin_owner_alerts(int) from public, anon;

-- Every 10 minutes.
insert into nix_tasks (name, fn, body, every, max_every, enabled)
values ('owner-notify', 'owner-notify', '{}'::jsonb, interval '10 minutes', interval '10 minutes', true)
on conflict (name) do nothing;
