-- Tighter clean-up detector (1 Dec): it flagged real songs just for words
-- like "delete", "trailer", "playlist", "reaction" or "interview" in the
-- title ("DELETE" by Jason Derulo, Lucki's "Interview", "Supa Dupe",
-- "Trailer Park Boys"). Now a word only counts in the shapes that mean a
-- non-song: "X Interview", "[Trailer]", "(dupe)", "Full Album".
create or replace function public.sc_cleanup_kind(p_title text) returns text
language sql immutable parallel safe as $function$
  select case
    when (p_title ~* '\minterview\M'
          and p_title !~* '^\s*(the |my |an? )?interview(\s*(\(skit\)|pt\.?\s*\d+|part\s*\d+|#?\d+))?\s*$')
      or (p_title ~* '\mpodcast\M' and p_title ~* '(\mep(isode)?\.?\s*\d|\mintro/outro\M|xlr8r|soundboy|\mpodcast\s*:)')
      or (p_title ~* '\mtrailer\M' and p_title !~* 'trailer (park|anthem)'
          and p_title ~* '(\mofficial\M|\malbum\M|\mfilm\M|\mmovie\M|[\[\(]trailer[\]\)]|-\s*trailer\M|\mtrailer\s*\d|\mtrailer\s*$)')
      or p_title ~* '([\[\(]documentary[\]\)]|studio documentary|documentary trailer)'
      or p_title ~* '\m(q ?& ?a|behind the scenes|vlog|unboxing|press conference|radio show)\M'
      or p_title ~* '\m(full (album|tape|ep|mixtape|project|leak)|tracklist|track list|cover art|album art|snippet compilation|all snippets|snippets compilation)\M'
      or p_title ~ '( dupe| DUPE| duplicate| DUPLICATE)\s*\d*$|\((dupe|DUPE|duplicate|Duplicate|DUPLICATE)\)|^\s*(dupe|duplicate)\s*\d*\s*$|^\(Duplicate\)'
      or p_title ~ '\*\s*delete\s*$|\((delete|DELETE)\)'
      then 'not_song'
    when p_title ~* '^\s*(unknown|untitled|\?+|tba|tbd|n/?a|none|null|-+)\s*(song|track)?s?\s*[#\d\s]*$'
      or p_title ~* '^\s*(two |three |\d+ )?unknown songs?\M'
      or p_title !~ '[[:alnum:]]'
      or p_title ~* '^\s*[\[\(]\s*(v\s*\d+|alt(ernate)?|og|demo|\?+)\s*[\]\)]\s*$'
      then 'placeholder'
  end
$function$;
