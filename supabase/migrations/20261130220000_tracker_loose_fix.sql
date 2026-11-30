-- Fix for 20261130210000: the leak-date step used the alias "t", which clashed
-- with a loop variable of the same name in sc_sheet_reconcile ("column
-- reference t.id is ambiguous"), so several tracker syncs failed. Renamed.
do $do$
declare d text := replace(pg_get_functiondef('public.sc_sheet_reconcile(uuid,text,jsonb)'::regprocedure), E'\r\n', E'\n');
  o text := $p$    update tracks t set leak_date = tl.d
    from _sc_loose_keys l join _sc_tracker_loose tl on tl.key = l.key
    where t.id = l.track_id and l.fillable and t.leak_date is null$p$;
  n text := $p$    update tracks lt set leak_date = tl.d
    from _sc_loose_keys l join _sc_tracker_loose tl on tl.key = l.key
    where lt.id = l.track_id and l.fillable and lt.leak_date is null$p$;
begin
  if position(o in d) = 0 then return; end if;
  execute replace(d, o, n);
end $do$;
