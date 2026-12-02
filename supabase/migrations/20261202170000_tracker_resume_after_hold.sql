-- A paused tracker that then went through cleanly (someone pressed
-- re-check) stayed switched off without anyone noticing: Uzi's Unreleased
-- tab hadn't updated since 31 Oct, City Morgue's since 30 Nov. Now a clean
-- run after a pause switches automatic re-checks back on.

create or replace function public.sheet_sources_schedule() returns trigger
language plpgsql set search_path to 'public' as $function$
begin
  if new.last_synced_at is distinct from old.last_synced_at then
    -- A tracker that was paused and has now gone through cleanly (someone
    -- pressed re-check, or the fix worked) switches its automatic
    -- re-checks back on, instead of staying off unnoticed.
    if not new.auto_sync and coalesce((old.last_result->>'held')::boolean, false) and not (new.last_result ? 'error') then
      new.auto_sync := true;
    end if;
    if new.last_result ? 'error' then
      new.next_check_at := now() + interval '1 day';
    elsif coalesce((new.last_result ->> 'suggested')::int, 0) > 0 then
      new.quiet_streak := 0;
      new.next_check_at := now() + sc_sheet_wait(0);
    else
      new.quiet_streak := old.quiet_streak + 1;
      new.next_check_at := now() + sc_sheet_wait(new.quiet_streak);
    end if;
  end if;
  return new;
end;
$function$;

-- The two tabs left switched off after a pause went through: back on, due now.
update sheet_sources set auto_sync = true, next_check_at = now()
where not auto_sync and not (last_result ? 'error')
  and title in ('City Morgue Tracker (Unreleased)', 'Updated Lil Uzi Vert Tracker (💿 Unreleased)');
