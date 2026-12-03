-- 23 song titles with double spaces ("Rend It  (Albini Session)"), found in
-- the 3 Dec audit. Collapsed to one space (undoable batch). Titles added
-- from now on are already tidied by the importers.
select sc_begin_batch('cleanup', 'Double spaces removed from song titles (3 Dec audit)');
update tracks set title = btrim(regexp_replace(title, '\s{2,}', ' ', 'g'))
where title ~ '^\s|\s$|\s{2,}';
select set_config('static_cuts.batch_id', '', true);
