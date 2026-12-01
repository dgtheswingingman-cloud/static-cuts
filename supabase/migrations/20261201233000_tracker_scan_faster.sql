-- Tracker matching looks through 1,500 songs a run (was 60) for ones with a
-- close tracker row, and runs every 2 minutes without backing off. Most
-- bare songs have no close row, so runs were finding nothing and slowing
-- down; the 21,700 bare songs now get checked in about half an hour.
do $m$ declare d text; n text; begin
  d := pg_get_functiondef('public.sc_tracker_match_next(text, integer)'::regprocedure);
  if position('limit 1500' in d) > 0 then return; end if;
  n := replace(d, $a$    limit 60
  loop$a$, $a$    limit 1500
  loop$a$);
  if n = d then raise exception 'anchor'; end if;
  execute n;
end $m$;
update nix_tasks set max_every = every where name = 'tracker-match';
