-- Control room -> Work (3 Dec regroup): how many waiting suggested songs NIX
-- and Claude already agree on (sc_apply_agreed_imports acts on them
-- overnight), so the card shows what really needs a person.
do $$
declare d text := pg_get_functiondef('public.rpc_moderation_counts()'::regprocedure); n text;
begin
  if position('imports_settled' in d) > 0 then return; end if;
  n := replace(d, $p$    'covers', (select count(*) from cover_suggestions where status in ('pending', 'failed'))$p$,
    $p$    'covers', (select count(*) from cover_suggestions where status in ('pending', 'failed')),
    'imports_settled', (select count(*) from import_suggestions s join nix_notes n on n.kind = 'imports' and n.item_key = s.id::text
                        where s.state = 'open'
                          and case when n.final_side in ('checker', 'neither') then n.final_answer
                                   when n.final_side = 'nix' or n.check_verdict = 'agree' then n.verdict else 'unsure' end
                              in ('add', 'version', 'already_there', 'not_song', 'wrong_artist'))$p$);
  if n = d then raise exception 'patch missed: moderation_counts'; end if;
  execute n;
end $$;
