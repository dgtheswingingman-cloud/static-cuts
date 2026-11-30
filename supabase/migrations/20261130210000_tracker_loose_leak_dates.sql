-- Tracker re-checks fill missing leak dates by a looser title match. 642
-- leaked songs on the main artists' pages had no leak date; most were added
-- by hand with titles a little different from the trackers' ("Kid Cudi" vs
-- "Kid Cudi [V2]", "(prod. X)"), so the exact match skipped them.
-- After the normal pass, sc_sheet_reconcile now also matches on the title
-- without anything in brackets, for leak dates only:
--   - only leaked / snippet songs with no leak date get one;
--   - only when exactly one main song on the page has that base title
--     (counting dated ones too, so "Song (Remix)" never takes "Song"'s date);
--   - several tracker rows for the same base title (V1, V2...): the earliest.
-- It goes into the run's undo batch. Owner said ok 30 Nov.

do $do$
declare
  d text := replace(pg_get_functiondef('public.sc_sheet_reconcile(uuid,text,jsonb)'::regprocedure), E'\r\n', E'\n');
  a1 text := $p$  v_other boolean;
begin$p$;
  a2 text := $p$  perform set_config('static_cuts.status_note', '', true);
  return jsonb_build_object('statuses', v_statuses, 'details', v_filled, 'disagree', v_disagree, 'agreed', v_same);$p$;
begin
  if position('_sc_loose_keys' in d) > 0 then return; end if;
  if position(a1 in d) = 0 or position(a2 in d) = 0 then raise exception 'sc_sheet_reconcile: anchor not found'; end if;
  d := replace(d, a1, $p$  v_other boolean;
  v_loose int := 0;
begin$p$);
  d := replace(d, a2, $p$  -- Leak dates by base title (no brackets), see 20261130210000.
  create temp table if not exists _sc_loose_keys (track_id text, key text, fillable boolean) on commit drop;
  truncate _sc_loose_keys;
  insert into _sc_loose_keys
  select tr.id, sc_title_key(regexp_replace(tr.title, '\s*[\(\[].*$', '')),
         tr.leak_date is null and tr.release_status in ('leaked', 'snippet')
  from tracks tr where tr.artist_id = p_home and tr.parent_track_id is null;
  create temp table if not exists _sc_tracker_loose (key text, d date) on commit drop;
  truncate _sc_tracker_loose;
  insert into _sc_tracker_loose
  select k, min(dt) from (
    select sc_title_key(regexp_replace(x ->> 'title', '\s*[\(\[].*$', '')) k,
           case when (x -> 'extra' ->> 'leak_date') ~ '^\d{4}-\d{2}-\d{2}$' then (x -> 'extra' ->> 'leak_date')::date end dt
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x) z
  where dt is not null and dt between date '1990-01-01' and current_date and length(coalesce(k, '')) >= 3
  group by k;
  if exists (select 1 from _sc_loose_keys l join _sc_tracker_loose tl on tl.key = l.key where l.fillable) then
    if not v_batch then
      perform sc_begin_batch('tracker', 'Tracker update: ' || coalesce(src.title, 'community tracker'));
      v_batch := true;
    end if;
    update tracks t set leak_date = tl.d
    from _sc_loose_keys l join _sc_tracker_loose tl on tl.key = l.key
    where t.id = l.track_id and l.fillable and t.leak_date is null
      and (select count(*) from _sc_loose_keys l2 where l2.key = l.key) = 1;
    get diagnostics v_loose = row_count;
  end if;

  perform set_config('static_cuts.status_note', '', true);
  return jsonb_build_object('statuses', v_statuses, 'details', v_filled, 'disagree', v_disagree, 'agreed', v_same, 'leak_dates_by_base_title', v_loose);$p$);
  execute d;
end;
$do$;
