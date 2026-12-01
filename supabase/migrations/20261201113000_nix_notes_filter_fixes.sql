-- NIX note-suggestion filters tightened after sampling (owner asked 1 Dec:
-- sample 10, double check, approve if all pass). Applied live:
--   - features: a name inside "Feature on X's song" / "Credited to X" is the
--     host artist, not a feature (was only caught on an exact match, so
--     "DAY6 (데이식스)" and "Midsplit & Lost Capital" slipped through); 96
--     open suggestions removed;
--   - leak dates: a released song's leak date must be before its release
--     date (a later date is another version leaking); 22 removed;
--   - aliases that are just the song's own title without tags: 84 removed.
do $do$
declare d text := pg_get_functiondef('public.sc_nix_notes_ok(text,text,text,text,text)'::regprocedure);
  o text := $p$      if n = cred or n = inv or n = me then return false; end if;$p$;
  n text := $p$      if n = cred or n = me or position(n in coalesce(inv, '')) > 0 or (length(n) >= 3 and position(n in coalesce(cred, '')) > 0) then return false; end if;$p$;
begin
  if position(n in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'anchor'; end if;
  execute replace(d, o, n);
end $do$;
do $do$
declare d text := pg_get_functiondef('public.sc_nix_suggest_save(text,text,text,jsonb,text)'::regprocedure);
  o text := $p$        if val::date between date '1990-01-01' and current_date then$p$;
  n text := $p$        -- A released song's leak date must be before its release (a later date is some other version leaking).
        if val::date between date '1990-01-01' and current_date
           and (coalesce(t.release_status, '') <> 'released' or (t.release_date is not null and val::date < t.release_date)) then$p$;
begin
  if position(n in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'anchor'; end if;
  execute replace(d, o, n);
end $do$;
