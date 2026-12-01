-- Claude said "agree" while its own reason said NIX was wrong (e.g.
-- ExaMelodica: "a version name, not a featured artist"). The check prompt
-- now says an agree must match the reason, nix-check turns any agree whose
-- reason argues against NIX into a disagree (so the careful second pass
-- decides), and the 10 open ones found were sent to that pass.
do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.sc_nix_check_batch(text, integer)'::regprocedure);
  n := replace(d, $a$Reply with exactly one line per item and nothing else, in this form:$a$,
    $a$Agree only when NIX is right as given. If your reason says NIX is wrong (not a feature, not a producer, not an era, not proven), the verdict is disagree, with the right answer (nothing, if the field should stay empty).\n\nReply with exactly one line per item and nothing else, in this form:$a$);
  if n = d then raise exception 'anchor not found'; end if;
  execute n;
end $m$;

update nix_suggestions set check_verdict = 'disagree', check_answer = 'NIX''s value is wrong'
where state = 'open' and check_verdict = 'agree' and id in (342, 30603, 16158, 31756, 31967, 30762, 31363, 30746, 31140, 31260);
