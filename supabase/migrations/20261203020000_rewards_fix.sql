-- Contributor rewards failed on 1 Dec (found in the 3 Dec audit): the giver
-- read the social-media list of top contributors, which hides who people are
-- unless they agreed to be named. November's top 3 were all anonymous, so
-- there was no account to reward and the whole job stopped: nobody got their
-- free month. The rewards now use the private list (always the account); the
-- public list stays anonymous.
create or replace function public.sc_top_contributors_private(p_month date)
returns table (user_id uuid, n bigint)
language sql stable security definer set search_path to 'public' as $$
  with m as (select (date_trunc('month', p_month)::date)::timestamp at time zone 'Europe/London' s,
                    ((date_trunc('month', p_month) + interval '1 month')::date)::timestamp at time zone 'Europe/London' e),
  ev as (select e.user_id from m, sc_contribution_events(null, m.s) e where e.at < m.e),
  c as (select ev.user_id, count(*) n from ev group by 1)
  select c.user_id, c.n from c join profiles p on p.id = c.user_id
  where not exists (select 1 from moderators mo where mo.user_id = c.user_id)
    and c.user_id::text is distinct from (select value from sc_private_settings where key = 'owner_user_id')
  order by c.n desc limit 3;
$$;
revoke execute on function sc_top_contributors_private(date) from public, anon, authenticated;

do $$
declare d text := pg_get_functiondef('public.sc_contributor_rewards_give(date)'::regprocedure); n text;
begin
  n := replace(d, $p$  for x in select * from jsonb_array_elements(sc_social_top_contributors(mon)) loop
    i := i + 1;
    u := (x ->> 'user_id')::uuid;$p$, $p$  for x in select to_jsonb(t) from sc_top_contributors_private(mon) t loop
    i := i + 1;
    u := (x ->> 'user_id')::uuid;
    continue when u is null;$p$);
  if n = d then raise exception 'patch missed: rewards'; end if;
  execute n;
end $$;
