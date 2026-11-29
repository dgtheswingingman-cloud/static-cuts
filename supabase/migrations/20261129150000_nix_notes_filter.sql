-- NIX (qwen3:4b-instruct) keeps making the same "from notes" mistakes, which
-- Claude then rejects (other names: 74 agreed vs 659 rejected in a day):
--   - other names: the OG filename ("osamason dumb money") or a whole sentence
--   - featuring: "Feature on Avie's song" read backwards (Avie is the main
--     artist, not a feature), "Credited to X" taken as a feature, or a name
--     that's nowhere in the notes
--   - producers / featuring: names that aren't in the notes at all
-- The prompt already says not to; the small model ignores it, so these are
-- now thrown out in code before they're saved (sc_nix_notes_ok).
-- Tested on the last 7 days: it removes 93% of the rejected other names and
-- 59% of the rejected features, and keeps the real ones (a real other name is
-- quoted in the notes: originally titled "Allah high").

create or replace function public.sc_nix_notes_ok(p_field text, p_val text, p_notes text, p_credited text)
returns boolean
language plpgsql
immutable
set search_path to 'public'
as $f$
declare notes text := lower(coalesce(p_notes, '')); cred text; n text; inv text; v text;
begin
  if p_field not in ('producers', 'featured_artists', 'aliases') then return true; end if;
  if p_field = 'aliases' then
    -- A real other name is a short name quoted in the notes.
    if length(p_val) > 60 or p_val ~ '\.\s*$' then return false; end if;
    foreach v in array regexp_split_to_array(lower(p_val), '\s*,\s*') loop
      v := btrim(v, ' "“”''');
      continue when v = '';
      if position('"' || v || '"' in notes) = 0 and position('“' || v || '”' in notes) = 0
         and position('''' || v || '''' in notes) = 0 then
        return false;
      end if;
    end loop;
    return true;
  end if;
  cred := lower(btrim(coalesce(nullif(p_credited, ''), substring(p_notes from 'Credited to ([^.]+)\.'))));
  inv := lower(btrim(substring(p_notes from '(?i)feature on (.+?)''s song')));
  foreach n in array regexp_split_to_array(lower(p_val), '\s*(,|&|/|\+|\mand\M)\s*') loop
    n := btrim(n);
    continue when n = '';
    if position(n in notes) = 0 then return false; end if;
    if p_field = 'featured_artists' and (n = cred or n = inv) then return false; end if;
  end loop;
  return true;
end $f$;

do $do$
declare
  d text := pg_get_functiondef('public.sc_nix_suggest_save(text,text,text,jsonb,text)'::regprocedure);
  p_old text := $p$val := sc_nix_clean_name(r ->> 'producers');
    if nullif(t.producers, '') is null and val is not null and length(val) <= 200 and lower(val) not in ('null', 'none', 'unknown') then$p$;
  f_old text := $p$val := sc_nix_clean_name(r ->> 'featuring');
    if nullif(t.featured_artists, '') is null and val is not null and length(val) <= 200 and lower(val) not in ('null', 'none', 'unknown') then$p$;
  a_old text := $p$if val is not null and length(val) <= 150 and lower(val) not in ('null', 'none', 'unknown') and lower(val) <> lower(t.title)$p$;
begin
  if position('sc_nix_notes_ok' in d) > 0 then return; end if;
  if position(p_old in d) = 0 or position(f_old in d) = 0 or position(a_old in d) = 0 then
    raise exception 'sc_nix_suggest_save: anchor not found';
  end if;
  d := replace(d, p_old, replace(p_old, ' then', ' and sc_nix_notes_ok(''producers'', val, t.notes, t.credited_as) then'));
  d := replace(d, f_old, replace(f_old, ' then', ' and sc_nix_notes_ok(''featured_artists'', val, t.notes, t.credited_as) then'));
  d := replace(d, a_old, a_old || ' and sc_nix_notes_ok(''aliases'', val, t.notes, t.credited_as)');
  execute d;
end;
$do$;
