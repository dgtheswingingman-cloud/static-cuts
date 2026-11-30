-- NIX eras, back on with a check in code. Last time NIX (small model) got
-- eras wrong mostly by doing date maths badly ("leaked 2022, fits the
-- 2025-2026 era"); Claude rejected 1,112 vs agreed 467. Now an era is only
-- saved when:
--   - the notes or title name it (not generic names like "Demo", not the
--     artist's own name, not a bare number), or
--   - the song came out the same day as songs on that era, or
--   - the song's date sits inside that era's dates (±6 months) and no other
--     era of the artist fits that date.
-- Tested on last time's checked answers: blocks 1,097 of the 1,112 wrong
-- ones; keeps 282 of the 467 agreed (most of the rest were doubtful).
-- Owner asked 30 Nov: "make it so it doesn't get shit wrong".

create or replace function public.sc_nix_era_ok(p_track text, p_era text)
returns boolean
language plpgsql
stable
set search_path to 'public'
as $f$
declare t tracks; d date; lo date; hi date; e text := lower(btrim(p_era)); me text; hits int;
begin
  select * into t from tracks where id = p_track;
  if not found or e = '' then return false; end if;
  select lower(name) into me from artists where id = t.artist_id;
  if length(e) >= 4 and e !~ '^[0-9 ]+$' and e is distinct from me
     and e not in ('demo', 'demos', 'unreleased', 'leaks', 'singles', 'misc', 'other', 'snippets', 'features')
     and (position(e in lower(coalesce(t.notes, ''))) > 0 or position(e in lower(t.title)) > 0) then
    return true;
  end if;
  d := coalesce(t.leak_date, t.release_date);
  if d is null then return false; end if;
  if exists (select 1 from tracks x where x.artist_id = t.artist_id and lower(x.album) = e and x.id <> t.id and x.release_date = d) then
    return true;
  end if;
  select min(coalesce(x.release_date, x.leak_date)), max(coalesce(x.release_date, x.leak_date)) into lo, hi
  from tracks x where x.artist_id = t.artist_id and lower(x.album) = e and x.id <> t.id;
  if lo is null or d not between lo - interval '6 months' and hi + interval '6 months' then return false; end if;
  select count(*) into hits from (
    select min(coalesce(x.release_date, x.leak_date)) lo2, max(coalesce(x.release_date, x.leak_date)) hi2
    from tracks x where x.artist_id = t.artist_id and nullif(x.album, '') is not null and x.id <> t.id
    group by lower(x.album)) z
  where d between z.lo2 - interval '6 months' and z.hi2 + interval '6 months';
  return hits = 1;
end $f$;

do $do$
declare
  s text := pg_get_functiondef('public.sc_nix_suggest_save(text,text,text,jsonb,text)'::regprocedure);
  o text := $p$if val is not null then
        insert into nix_suggestions (kind, track_id, field, current_value, suggested, note, model, confidence)
        values ('eras'$p$;
begin
  if position('sc_nix_era_ok' in s) = 0 then
    if position(o in s) = 0 then raise exception 'sc_nix_suggest_save: eras anchor not found'; end if;
    execute replace(s, o, replace(o, 'if val is not null then', 'if val is not null and sc_nix_era_ok(t.id, val) then'));
  end if;
end;
$do$;

-- Eras back on (main artists come first via sc_nix_focus_launch).
update sc_private_settings set value = 'titles,notes,status,eras'
where key = 'nix_suggest_kinds' and value not like '%eras%';
