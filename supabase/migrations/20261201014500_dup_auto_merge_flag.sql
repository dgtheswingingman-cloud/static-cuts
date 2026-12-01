-- One-off clear-cut duplicate merge (owner said go 1 Dec): 51 groups, 60
-- songs, same artist + same title + same status, no clashing dates, album or
-- link. Ran in the background under static_cuts.system_job 'dup-auto-merge',
-- in one undo batch. The merge functions now accept that flag as well as
-- 'version-auto-clear'.
do $do$
declare f text; d text;
  o text := $p$current_setting('static_cuts.system_job', true) = 'version-auto-clear'$p$;
  n text := $p$current_setting('static_cuts.system_job', true) in ('version-auto-clear', 'dup-auto-merge')$p$;
begin
  foreach f in array array['public.admin_merge_duplicates(text,text[])', 'public.admin_merge_track(text,text,text)'] loop
    d := pg_get_functiondef(f::regprocedure);
    continue when position(n in d) > 0;
    if position(o in d) = 0 then raise exception '%: anchor not found', f; end if;
    execute replace(d, o, n);
  end loop;
end $do$;
