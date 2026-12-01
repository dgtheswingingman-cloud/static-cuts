-- Monday round-up, "NIX this week": also how many automatic fills Claude
-- spot-checked and disagreed with, and how many NIX changes were undone.
do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.sc_owner_weekly_text()'::regprocedure);
  n := replace(d, $a$       from nix_suggestions where checked_at > since)) || '.');$a$,
    $a$       from nix_suggestions where checked_at > since),
      (select 'Claude spot-checked ' || count(*) || ' automatic fills and disagreed with ' || count(*) filter (where check_verdict = 'disagree')
       from nix_notes where kind = 'matches' and checked_at > since having count(*) > 0),
      (select count(*) || ' NIX changes undone' from change_batches
       where undone_at > since and kind in ('nix', 'tracker', 'genius') having count(*) > 0)) || '.');$a$);
  if n = d then raise exception 'anchor not found'; end if;
  execute n;
end $m$;
