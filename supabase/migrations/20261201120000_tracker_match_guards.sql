-- Tracker matching guards after checking its first 8 fills (1 Dec):
--   - a row is only offered when its title has the same words outside
--     brackets as ours (tags like V2 / OG / snippet / feat. / prod. left
--     out): NIX had matched "Drain" to "Draino";
--   - the page's own artist is never filled in as a feature (Bladee's page
--     had got "Bladee, Yung Lean, YSB OG").
-- Both wrong fills were put back by hand.
create or replace function public.sc_words_subset(a text, b text) returns boolean
language sql immutable set search_path to 'public' as $$
  with x as (select array_remove(regexp_split_to_array(regexp_replace(lower(regexp_replace(coalesce(a, ''), '\s*[\(\[].*$', '')), '\m(v\d+|og|snippet|demo|cdq|feat|ft|prod)\M.*$|\m(v\d+|og|snippet|demo|cdq)\M', ' ', 'g'), '[^[:alnum:]]+'), '') wa,
                    array_remove(regexp_split_to_array(regexp_replace(lower(regexp_replace(coalesce(b, ''), '\s*[\(\[].*$', '')), '\m(v\d+|og|snippet|demo|cdq|feat|ft|prod)\M.*$|\m(v\d+|og|snippet|demo|cdq)\M', ' ', 'g'), '[^[:alnum:]]+'), '') wb)
  select cardinality(wa) > 0 and wa <@ wb and wb <@ wa from x;
$$;
do $do$
declare d text := pg_get_functiondef('public.sc_tracker_match_next(text,integer)'::regprocedure);
  o text := $p$          and similarity(lower(regexp_replace(r.title, '\s*[\(\[].*$', '')), s.b) >= 0.4$p$;
  n text := $p$          and similarity(lower(regexp_replace(r.title, '\s*[\(\[].*$', '')), s.b) >= 0.4
          -- same words outside brackets ("Drain" is not "Draino")
          and sc_words_subset(r.title, s.title)$p$;
begin
  if position('sc_words_subset' in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'next anchor'; end if;
  execute replace(d, o, n);
end $do$;
do $do$
declare d text := pg_get_functiondef('public.sc_tracker_match_save(text,jsonb)'::regprocedure);
  o text := $p$      select * into r from tracker_rows where source_id = (x ->> 'source_id')::uuid and row_n = (x ->> 'row_n')::int and artist_id = t.artist_id;$p$;
  n text := $p$      select * into r from tracker_rows where source_id = (x ->> 'source_id')::uuid and row_n = (x ->> 'row_n')::int and artist_id = t.artist_id;
      -- the page's own artist is never one of its features
      r.featuring := nullif((select string_agg(btrim(f), ', ') from unnest(regexp_split_to_array(coalesce(r.featuring, ''), '\s*(,|&)\s*')) f
                             where btrim(f) <> '' and lower(btrim(f)) <> (select lower(name) from artists where id = t.artist_id)), '');$p$;
begin
  if position('never one of its features' in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'save anchor'; end if;
  execute replace(d, o, n);
end $do$;
