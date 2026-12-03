-- Song matching ignores invisible characters (found in the 3 Dec audit).
-- Genius often puts left-to-right marks or zero-width spaces in titles
-- ("eyes closed" + two hidden marks), so the same song didn't match what was
-- already on the page: duplicate checks, imports and play matching all
-- missed it. Now the title key drops them, and the 86 song titles and 10
-- Deezer album titles that had them are cleaned (undoable batch), which also
-- refreshes their stored keys and indexes. Waiting import suggestions get
-- their keys redone (ones that now clash with another are already covered).
create or replace function public.sc_normalize_title(t text) returns text
language sql immutable set search_path to 'public' as $function$
  select trim(regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            regexp_replace(
              lower(regexp_replace(coalesce(t, ''), '[­​-‏‪-‮⁠-⁤﻿]', '', 'g')),
              -- (feat. X) [ft X] (with X) (prod. X) ...
              '\s*[\(\[]\s*(feat\.|ft\.|feat\s|ft\s|featuring\s|with\s|prod\.|prod\s|produced by\s)[^\)\]]*[\)\]]', '', 'g'),
            -- notes that aren't part of the song name
            '\s*[\(\[]\s*(official (music )?video|official audio|official visuali[sz]er|visuali[sz]er|audio|lyric video|lyrics|from the (series|film|movie|game|soundtrack)[^\)\]]*)\s*[\)\]]', '', 'g'),
          -- "Song feat. X" / "Song ft X" without brackets, to the end
          '\s+(feat\.?|ft\.?|featuring)\s.*$', ''),
        '\s*&\s*', ' and ', 'g'),
      '[*''’‘ꞌ"“”.,!?:]+', '', 'g'),
    '\s+', ' ', 'g'));
$function$;

select sc_begin_batch('cleanup', 'Hidden characters removed from song titles (3 Dec audit)');
update tracks set title = btrim(regexp_replace(title, '[­​-‏‪-‮⁠-⁤﻿]', '', 'g'))
where title ~ '[­​-‏‪-‮⁠-⁤﻿]';
update deezer_albums set title = btrim(regexp_replace(title, '[­​-‏‪-‮⁠-⁤﻿]', '', 'g'))
where title ~ '[­​-‏‪-‮⁠-⁤﻿]';
select set_config('static_cuts.batch_id', '', true);

-- Waiting suggestions: clean title and key; one that now matches a song
-- on the page is left for the import (which skips it) / NIX.
update import_suggestions s set title = btrim(regexp_replace(s.title, '[­​-‏‪-‮⁠-⁤﻿]', '', 'g')),
  title_key = sc_title_key(s.title)
where s.state = 'open' and s.title ~ '[­​-‏‪-‮⁠-⁤﻿]'
  and not exists (select 1 from import_suggestions o where o.artist_id = s.artist_id and o.id <> s.id and o.title_key = sc_title_key(s.title));
