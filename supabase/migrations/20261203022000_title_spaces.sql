-- 23 song titles with double spaces ("Rend It  (Albini Session)"), found in
-- the 3 Dec audit (of 600,000). Collapsed to one space (undoable batch).
-- The new daily check (owner alerts) flags it if more appear.
select sc_begin_batch('cleanup', 'Double spaces removed from song titles (3 Dec audit)');
update tracks set title = btrim(regexp_replace(title, '\s{2,}', ' ', 'g'))
where title ~ '^\s|\s$|\s{2,}';
select set_config('static_cuts.batch_id', '', true);
