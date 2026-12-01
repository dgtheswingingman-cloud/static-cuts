-- From the 50-sample audit of NIX's fills (1 Dec):
-- 1. Name lists are written "A, B, C": "A, B and C", "A/B" and a trailing
--    "and" become commas, only in lists that already have a comma or slash
--    (so "Francis and the Lights" or "Simon and Garfunkel" stay whole).
-- 2. A name before "ft"/"feat" in the OG filename ("Nezzus Ft Lone - ...")
--    is the song's main artist, never its feature.
create or replace function public.sc_nix_clean_name(v text) returns text
language sql immutable as $function$
  select case when v is null or v ~* '(@|https?:|www\.|\.com\b)' or lower(trim(v)) in ('null', 'none', 'unknown', 'n/a', '-', '?') or length(trim(v)) > 200
              then null
         else nullif(trim(
           case when v ~* 'and the lights' or v !~ '[,/]' then w else regexp_replace(regexp_replace(w, '\s*/\s*', ', ', 'g'), ',?\s+and\s+', ', ', 'gi') end), '')
         end
  from (select regexp_replace(v, '^\s*(prod(uced)?\.?\s*(by)?|feat\.?|ft\.?)\s*', '', 'i') w) x;
$function$;

create or replace function public.sc_nix_host_in_filename(p_name text, p_notes text) returns boolean
language sql immutable set search_path to 'public' as $$
  select coalesce(p_notes, '') ~* ('filename:\s*' || regexp_replace(p_name, '([\.\$\(\)\[\]\*\+\?\^\|\\])', '\\\1', 'g') || '\s+(ft|feat)\M');
$$;

do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.sc_nix_suggest_save(text,text,text,jsonb,text)'::regprocedure);
  n := replace(d,
    $a$and (position(lower(val) in lower(coalesce(t.producers, ''))) = 0 or sc_nix_feature_strong(val, t.notes)) then$a$,
    $a$and (position(lower(val) in lower(coalesce(t.producers, ''))) = 0 or sc_nix_feature_strong(val, t.notes))
       and not sc_nix_host_in_filename(val, t.notes) then$a$);
  if n = d then raise exception 'suggest anchor'; end if;
  execute n;
  d := pg_get_functiondef('public.sc_apply_agreed_notes()'::regprocedure);
  n := replace(d, $a$or sc_nix_feature_strong(s.suggested, t.notes))))$a$,
    $a$or sc_nix_feature_strong(s.suggested, t.notes))
             and not sc_nix_host_in_filename(s.suggested, t.notes)))$a$);
  if n = d then raise exception 'apply anchor'; end if;
  execute n;
end $m$;
