-- Leak dates from notes: NIX (and Claude's check, too often) takes release,
-- preview, file or tracklist dates as leak dates. A leak date now needs notes
-- that actually talk about a leak, on a song that isn't only rumoured or
-- confirmed. Tested on 14 days of checked suggestions: throws out 410 of the
-- 454 Claude rejected; most of the agreed ones it throws out were release or
-- preview dates too.

do $do$
declare
  d text := pg_get_functiondef('public.sc_nix_notes_ok(text,text,text,text,text)'::regprocedure);
  o text := $p$if p_field not in ('producers', 'featured_artists', 'aliases') then return true; end if;$p$;
  s text := pg_get_functiondef('public.sc_nix_suggest_save(text,text,text,jsonb,text)'::regprocedure);
  so text := $p$if t.leak_date is null and val ~ '^\d{4}-\d{2}-\d{2}$' then$p$;
begin
  if position('leak_date' in d) = 0 then
    if position(o in d) = 0 then raise exception 'sc_nix_notes_ok: anchor not found'; end if;
    execute replace(d, o, $p$if p_field = 'leak_date' then
    return notes ~ '\mleak' and notes !~ 'available: (rumou?red|confirmed|n/a)';
  end if;
  $p$ || o);
  end if;
  if position('sc_nix_notes_ok(''leak_date''' in s) = 0 then
    if position(so in s) = 0 then raise exception 'sc_nix_suggest_save: anchor not found'; end if;
    execute replace(s, so, replace(so, ' then', $p$ and sc_nix_notes_ok('leak_date', val, t.notes, t.credited_as) then$p$));
  end if;
end;
$do$;
