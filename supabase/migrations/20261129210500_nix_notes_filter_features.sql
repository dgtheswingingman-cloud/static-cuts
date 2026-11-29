-- More "from notes" feature mistakes that slipped past Claude's check:
--   "A song by Lil Anto, written by Ed Sheeran"  -> Lil Anto is the main artist
--   "Produced for Edo Hunnidz"                    -> not a feature
--   the page's own artist listed as a feature (Che featuring on Che's song)
-- sc_nix_notes_ok gets the song's artist and throws these out too.

drop function if exists public.sc_nix_notes_ok(text, text, text, text);

create or replace function public.sc_nix_notes_ok(p_field text, p_val text, p_notes text, p_credited text, p_artist_id text default null)
returns boolean
language plpgsql
stable
set search_path to 'public'
as $f$
declare notes text := lower(coalesce(p_notes, '')); cred text; n text; inv text; v text; songby text; prodfor text; me text;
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
  songby := lower(coalesce(substring(p_notes from '(?i)^a song by (.+?), (?:written|produced)'), ''));
  prodfor := lower(coalesce(substring(p_notes from '(?i)produced for ([^.,]+)'), ''));
  if p_artist_id is not null then select lower(name) into me from artists where id = p_artist_id; end if;
  foreach n in array regexp_split_to_array(lower(p_val), '\s*(,|&|/|\+|\mand\M)\s*') loop
    n := btrim(n);
    continue when n = '';
    if position(n in notes) = 0 then return false; end if;
    if p_field = 'featured_artists' then
      if n = cred or n = inv or n = me then return false; end if;
      if songby <> '' and position(n in songby) > 0 then return false; end if;
      if prodfor <> '' and position(n in prodfor) > 0 then return false; end if;
    end if;
  end loop;
  return true;
end $f$;

do $do$
declare
  d text := pg_get_functiondef('public.sc_nix_suggest_save(text,text,text,jsonb,text)'::regprocedure);
  f_old text := $p$sc_nix_notes_ok('featured_artists', val, t.notes, t.credited_as)$p$;
begin
  if position(f_old in d) = 0 then raise exception 'sc_nix_suggest_save: anchor not found'; end if;
  execute replace(d, f_old, $p$sc_nix_notes_ok('featured_artists', val, t.notes, t.credited_as, t.artist_id)$p$);
end;
$do$;
