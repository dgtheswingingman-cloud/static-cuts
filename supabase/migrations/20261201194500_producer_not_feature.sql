-- A producer isn't a feature just because the notes say "collab with X" or
-- "Brandon x Clibbo": when the name is already one of the song's producers,
-- a feature from the notes needs a clear performing word (feat., verse,
-- vocals, hook, rap, sings, guest...). "collab", "with" and "x" aren't enough.
create or replace function public.sc_nix_feature_strong(p_name text, p_notes text) returns boolean
language plpgsql immutable set search_path to 'public' as $$
declare s text;
begin
  foreach s in array regexp_split_to_array(
      regexp_replace(lower(coalesce(p_notes, '')), '\m(ft|feat|prod|w)\.', '\1', 'g'), '(\.\s|\n|;)') loop
    continue when position(lower(p_name) in s) = 0;
    if s ~ '(\mfeat\M|\mft\M|featuring|featured|\mfeature\M|verse|vocal|\mhook|chorus|\mrap|\msings?\M|adlib|ad-lib|duet|guest|\mbars\M)' then
      return true;
    end if;
  end loop;
  return false;
end $$;

do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.sc_nix_suggest_save(text,text,text,jsonb,text)'::regprocedure);
  n := replace(d,
    $a$sc_nix_notes_ok('featured_artists', val, t.notes, t.credited_as, t.artist_id) then$a$,
    $a$sc_nix_notes_ok('featured_artists', val, t.notes, t.credited_as, t.artist_id)
       and (position(lower(val) in lower(coalesce(t.producers, ''))) = 0 or sc_nix_feature_strong(val, t.notes)) then$a$);
  if n = d then raise exception 'anchor not found'; end if;
  execute n;
end $m$;
