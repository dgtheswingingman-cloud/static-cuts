-- Real visitors (owner said yes 1 Dec). Vercel's analytics counted ~7,000
-- visitors a week, but almost all were desktop browsers from a handful of
-- countries viewing one page each, with 15 on phones: scrapers. The site now
-- counts people itself (app/HumanBeacon.tsx): a visit counts once the
-- visitor touches the page (scroll, tap, click, key). One row per visitor
-- per day: a random id from their browser (no cookie, no IP), first page,
-- pages seen, the referring site's name and whether it's a phone.
-- The Monday round-up says how many real people came, from where.

create table if not exists public.site_visits (
  day date not null default (now() at time zone 'Europe/London')::date,
  visitor uuid not null,
  first_path text,
  pages int not null default 1,
  ref text,
  mobile boolean,
  at timestamptz not null default now(),
  primary key (day, visitor)
);
alter table public.site_visits enable row level security;
create policy "admins read visits" on public.site_visits for select using (is_admin());

create or replace function public.sc_visit_log(p_visitor uuid, p_path text, p_ref text, p_mobile boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  -- a flood of made-up ids can't grow it without end
  if (select count(*) from site_visits where day = (now() at time zone 'Europe/London')::date) > 50000 then return; end if;
  insert into site_visits (visitor, first_path, ref, mobile)
  values (p_visitor, left(p_path, 200), left(nullif(p_ref, ''), 100), p_mobile)
  on conflict (day, visitor) do update set pages = least(site_visits.pages + 1, 10000);
end $$;
revoke execute on function public.sc_visit_log(uuid, text, text, boolean) from public;
grant execute on function public.sc_visit_log(uuid, text, text, boolean) to anon, authenticated;

-- Old rows go after a year.
create or replace function public.sc_visits_trim() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  delete from site_visits where day < current_date - 366;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.sc_visits_trim() from public, anon, authenticated;
insert into nix_tasks (name, every, max_every, enabled, at_time, steps)
values ('visits-trim', interval '1 day', interval '1 day', true, time '04:17',
        '[{"sql": "public.sc_visits_trim()", "name": "trimmed"}]'::jsonb)
on conflict (name) do nothing;

-- Round-up line.
do $do$
declare
  d text := pg_get_functiondef('public.sc_owner_weekly_text()'::regprocedure);
  o text := $p$  select count(*) into waiting from nix_suggestions$p$;
begin
  if position('Real visitors this week' in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'sc_owner_weekly_text: anchor not found'; end if;
  execute replace(d, o, $p$  if exists (select 1 from site_visits where at > since) then
    msg := msg || (select format('Real visitors this week: %s people (%s on phones, %s from Google), %s pages, %s came back on another day.',
                     count(distinct visitor), count(distinct visitor) filter (where mobile), count(distinct visitor) filter (where ref like '%google.%'),
                     sum(pages), count(*) - count(distinct visitor))
                   from site_visits where at > since);
  end if;

$p$ || o);
end $do$;
