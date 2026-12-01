-- Control room > Health: "Real visitors" card (VisitorsPanel.tsx), from
-- site_visits (20261201140000). Admins only.
create or replace function public.admin_visits_summary(p_days int default 14)
returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare d int := least(greatest(coalesce(p_days, 14), 1), 90); v_from date;
begin
  if not is_admin() then raise exception 'not authorized'; end if;
  v_from := (now() at time zone 'Europe/London')::date - (d - 1);
  return jsonb_build_object(
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', g.day::date, 'people', coalesce(x.people, 0), 'phones', coalesce(x.phones, 0),
                                                       'pages', coalesce(x.pages, 0)) order by g.day), '[]')
             from generate_series(v_from, v_from + (d - 1), interval '1 day') g(day)
             left join (select day, count(*) people, count(*) filter (where mobile) phones, sum(pages) pages
                        from site_visits where day >= v_from group by day) x on x.day = g.day::date),
    'total', (select count(distinct visitor) from site_visits where day >= v_from),
    'refs', (select coalesce(jsonb_agg(jsonb_build_object('ref', ref, 'n', n) order by n desc), '[]')
             from (select coalesce(ref, 'direct / app') ref, count(*) n from site_visits where day >= v_from group by 1 order by 2 desc limit 8) r),
    'pages', (select coalesce(jsonb_agg(jsonb_build_object('path', first_path, 'n', n) order by n desc), '[]')
              from (select first_path, count(*) n from site_visits where day >= v_from group by 1 order by 2 desc limit 8) p)
  );
end $$;
revoke execute on function public.admin_visits_summary(int) from public, anon;
grant execute on function public.admin_visits_summary(int) to authenticated;
