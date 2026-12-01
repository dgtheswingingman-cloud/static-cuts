-- Contributors are only named on social media if they opt in. Owner asked
-- 1 Dec ("so we're not doxxing people"): the monthly round-up's top
-- contributors used to show anyone with public contributions (on by
-- default). Now a new setting, off for everyone, decides it; everyone else
-- shows as "Anonymous" with no picture, and the caption only names people
-- who opted in.

alter table public.profiles add column if not exists show_on_social boolean not null default false;
grant update (show_on_social) on public.profiles to authenticated;

create or replace function public.sc_social_top_contributors(p_month date)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  with m as (select (date_trunc('month', p_month)::date)::timestamp at time zone 'Europe/London' s,
                    ((date_trunc('month', p_month) + interval '1 month')::date)::timestamp at time zone 'Europe/London' e),
  ev as (select e.user_id from m, sc_contribution_events(null, m.s) e where e.at < m.e),
  c as (select ev.user_id, count(*) n from ev group by 1),
  top as (select c.* from c join profiles p on p.id = c.user_id
          where not exists (select 1 from moderators mo where mo.user_id = c.user_id)
            and c.user_id::text is distinct from (select value from sc_private_settings where key = 'owner_user_id')
          order by c.n desc limit 3)
  select coalesce(jsonb_agg(case when p.show_on_social
           then jsonb_build_object('user_id', top.user_id, 'name', coalesce(p.display_name, 'unnamed'), 'avatar', p.avatar_url, 'n', top.n)
           else jsonb_build_object('user_id', null, 'name', 'Anonymous', 'avatar', null, 'n', top.n) end
         order by top.n desc), '[]')
  from top join profiles p on p.id = top.user_id;
$$;

-- The round-up caption names only those who opted in.
do $do$
declare
  d text := replace(pg_get_functiondef('public.sc_social_build'::regproc), E'\r\n', E'\n');
  o text := $p$(select string_agg(x ->> 'name', ', ') from jsonb_array_elements(r -> 'contributors') x)$p$;
  n text := $p$(select string_agg(x ->> 'name', ', ') from jsonb_array_elements(r -> 'contributors') x where x ->> 'user_id' is not null)$p$;
begin
  if position(n in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'sc_social_build: anchor not found'; end if;
  execute replace(d, o, n);
end $do$;

-- Today's round-up (already built) gets the same treatment.
update social_posts sp
set ref = jsonb_set(sp.ref, '{contributors}', sc_social_top_contributors(sp.post_date - 1)),
    captions = jsonb_set(sp.captions, '{instagram}', to_jsonb(regexp_replace(sp.captions ->> 'instagram', E'\n\nTop contributors: [^\n]*', E'\n\nThank you to this month''s top contributors!')))
where sp.kind = 'monthly' and sp.post_date = date '2026-12-01';
