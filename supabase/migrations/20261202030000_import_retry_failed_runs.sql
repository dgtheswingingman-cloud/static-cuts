-- 2 Dec: Last.fm refused every call from 1 Dec 11:00 until the owner got
-- Pro (~320 artists failed). A failed run counted as a check, so those
-- artists waited days before being tried again. Only runs that worked
-- count now; failed ones are retried on the next turn.
do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.sc_scheduled_import_next(text,text)'::regprocedure);
  n := replace(d, 'from import_runs r where r.artist_id = q.artist_id and r.source = p_source) last_run',
                  'from import_runs r where r.artist_id = q.artist_id and r.source = p_source and r.error is null) last_run');
  if n = d then raise exception 'anchor not found'; end if;
  execute n;
end $m$;
