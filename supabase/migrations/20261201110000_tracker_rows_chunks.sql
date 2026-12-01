-- Fix for 20261201090000: big trackers reach sc_sheet_reconcile in chunks
-- of ~200 songs, and each chunk cleared the rows the previous chunk kept, so
-- only the last chunk was stored (Carti's unreleased tab: 197 rows). Now rows
-- from earlier runs (over 2 hours old) are cleared and this run's chunks add
-- up; each row's key is a hash of its title, era, leak date and position.
do $do$
declare
  d text := replace(pg_get_functiondef('public.sc_sheet_reconcile(uuid,text,jsonb)'::regprocedure), E'\r\n', E'\n');
  o1 text := $p$  delete from tracker_rows where source_id = p_source and artist_id = p_home;$p$;
  n1 text := $p$  -- Big trackers arrive in several chunks a run: rows from earlier runs
  -- (over 2 hours old) are cleared, this run's chunks add up.
  delete from tracker_rows where source_id = p_source and artist_id = p_home and synced_at < now() - interval '2 hours';$p$;
  o2 text := $p$  select p_source, p_home, x.n::int, left(x.v ->> 'title', 300)$p$;
  n2 text := $p$  select p_source, p_home, abs(hashtext(coalesce(x.v ->> 'title', '') || '|' || coalesce(x.v ->> 'album', '') || '|' || coalesce(x.v -> 'extra' ->> 'leak_date', '') || '|' || x.n)), left(x.v ->> 'title', 300)$p$;
  o3 text := $p$  where coalesce(x.v ->> 'title', '') <> '';$p$;
  n3 text := $p$  where coalesce(x.v ->> 'title', '') <> ''
  on conflict (source_id, artist_id, row_n) do update set synced_at = now();$p$;
begin
  if position(n1 in d) > 0 then return; end if;
  if position(o1 in d) = 0 or position(o2 in d) = 0 or position(o3 in d) = 0 then raise exception 'anchor'; end if;
  execute replace(replace(replace(d, o1, n1), o2, n2), o3, n3);
end $do$;
