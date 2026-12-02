-- Trackers fix themselves (owner, 2 Dec: "make it fix itself").
-- A tracker paused because its columns changed used to switch its automatic
-- re-checks off, so it stayed stuck until someone re-imported it (2hollis's
-- Unreleased tab sat for 10 days). Now it stays on and is tried again once a
-- day: the column repair or the AI usually sorts it out, or the tracker gets
-- fixed. A pause because one re-check would change hundreds of statuses at
-- once still waits for a person, as before. Each pause sends one
-- notification, not one a day.

create or replace function public.sc_sheet_hold(p_source uuid, p_reason text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare
  src sheet_sources%rowtype;
  v_columns boolean := p_reason ~ '^(The tracker''s columns changed|Couldn''t match up the tracker''s new columns)';
begin
  select * into src from sheet_sources where id = p_source;
  if src.id is null then return; end if;
  update sheet_sources set
         auto_sync = case when v_columns then src.auto_sync else false end,
         next_check_at = case when v_columns then now() + interval '1 day' else next_check_at end,
         last_synced_at = now(),
         -- Worded so the import's timer run treats it as a columns hold and tries the fix again.
         last_result = jsonb_build_object('error', case when v_columns then regexp_replace(p_reason,
           '^Couldn''t match up the tracker''s new columns automatically', 'The tracker''s columns changed and couldn''t be matched up automatically yet')
           else p_reason end, 'held', true)
  where id = p_source;
  insert into notifications (user_id, kind, title, body, link, dedupe_key)
  select a, 'admin',
         (case when v_columns then 'Tracker columns changed: ' else 'Tracker paused: ' end) || coalesce(src.title, 'a tracker'),
         left(case when v_columns then 'It will keep trying to fix itself once a day. ' else '' end || p_reason, 200),
         '/admin/health', 'tracker-hold:' || src.id || ':' || md5(left(p_reason, 60))
  from sc_admin_ids(false) a
  on conflict do nothing;
end;
$$;

-- The hourly retry is for failed fetches, not pauses (those come round daily).
do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.sc_sheet_sync_due(text)'::regprocedure);
  n := replace(d, E'or (s.last_result ? ''error'' and s.last_synced_at < now() - interval ''1 hour''))',
    E'or (s.last_result ? ''error'' and not coalesce((s.last_result->>''held'')::boolean, false)\r\n              and s.last_synced_at < now() - interval ''1 hour''))');
  if n = d then raise exception 'anchor not found'; end if;
  execute n;
end $m$;
