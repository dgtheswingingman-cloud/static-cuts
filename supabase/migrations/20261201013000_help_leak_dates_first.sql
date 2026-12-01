-- Help wanted, "Leaks" tab: songs missing their leak date now come first
-- (main artists first as before). 524 leaked songs on the main artists had
-- no date after the tracker re-check; owner said yes 1 Dec to sending them
-- to Help wanted. They were already listed, mixed in with songs only
-- missing an era.
do $do$
declare d text := replace(pg_get_functiondef('public.rpc_help_wanted(text,boolean,integer,text)'::regprocedure), E'\r\n', E'\n');
  o text := $p$select id, title, artist_id, artist, missing, status from leaks
        order by launch desc, followers desc$p$;
  n text := $p$select id, title, artist_id, artist, missing, status from leaks
        order by launch desc, ('leak date' = any(missing)) desc, followers desc$p$;
begin
  if position(n in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'rpc_help_wanted: anchor not found'; end if;
  execute replace(d, o, n);
end $do$;
