-- Monday round-up: name the artists added automatically because people
-- searched for them (sc_queue_searched_artists → guest-artists, host_weight
-- 1000). That part already ran hourly; the owner just never heard about it.
do $do$
declare
  d text := pg_get_functiondef('public.sc_owner_weekly_text()'::regprocedure);
  o text := $p$  select string_agg(format('"%s" (%s)', query, times), ', ' order by times desc) into misses$p$;
begin
  if position('people searched for' in d) = 0 then
    if position(o in d) = 0 then raise exception 'anchor not found'; end if;
    execute replace(d, o, $p$  if exists (select 1 from guest_artists g where g.state in ('created', 'linked') and g.host_weight >= 1000 and g.checked_at > since) then
    msg := msg || ('Added because people searched for them: ' || (
      select string_agg(g.name, ', ' order by g.checked_at desc) from (
        select name, checked_at from guest_artists where state in ('created', 'linked') and host_weight >= 1000 and checked_at > since
        order by checked_at desc limit 10) g) || '.');
  end if;

$p$ || o);
  end if;
end;
$do$;
