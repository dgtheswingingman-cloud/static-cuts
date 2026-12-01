-- The review count (Monday round-up, Control room) counted every
-- different-artist duplicate group (~16,000), while the list itself only
-- shows ones with real evidence (20261201020000). Same filter here: ~3,000.
do $do$
declare d text := pg_get_functiondef('public.sc_refresh_review_counts()'::regprocedure);
  o text := $p$        and not exists (select 1 from duplicate_dismissals dd where dd.group_id = d.group_id)$p$;
  n text := $p$        and not exists (select 1 from duplicate_dismissals dd where dd.group_id = d.group_id)
        and (cardinality(d.artists) = 1
             or exists (select 1 from duplicate_evidence e where e.group_id = d.group_id and e.ok)
             or exists (select 1 from duplicate_reports r where r.group_id = d.group_id and r.verdict = 'same'))$p$;
begin
  if position('duplicate_evidence' in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'anchor not found'; end if;
  execute replace(d, o, n);
end $do$;
