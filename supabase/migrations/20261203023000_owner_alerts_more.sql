-- Catch problems before the owner has to (3 Dec audit: "it's taking a lot
-- of prompting to find issues like this"). The owner alerts (every 10 min,
-- phone + email) already cover a job failing 5 times in a row, NIX's PC
-- offline and the Monday summary. The audit found three blind spots:
--   1. Database timers (pg_cron) failing: contributor rewards failed on
--      1 Dec and nobody heard. Now: an alarm when a timer's latest run
--      failed (within a day); cleared when it next succeeds.
--   2. A background task that silently stops running (no runs for 3x its
--      slowest pace, or stuck "running" for 30 min). Tasks that only run
--      when there's something to do aren't counted.
--   3. Data drifting (once a day): hidden characters or double spaces in
--      titles, versions under another artist's song with no credit link,
--      artists with no songs, NIX jobs failing. Each has a limit just above
--      today's (known, reviewed) level, so only new problems alert.

create or replace function public.sc_owner_health_checks() returns int
language plpgsql security definer set search_path to 'public' as $$
declare r record; raised int := 0; n bigint; today text := (now() at time zone 'Europe/London')::date::text;
begin
  -- 1. Database timers.
  for r in
    select j.jobname, d.status, d.start_time, left(coalesce(d.return_message, ''), 300) msg
    from cron.job j cross join lateral (select * from cron.job_run_details x where x.jobid = j.jobid order by start_time desc limit 1) d
  loop
    if r.status = 'failed' and r.start_time > now() - interval '26 hours' then
      raised := raised + sc_owner_alarm('cron:' || r.jobname, 'Timer "' || r.jobname || '" failed',
        'Its last run (' || to_char(r.start_time at time zone 'Europe/London', 'Dy DD Mon HH24:MI') || ') failed: ' || r.msg, 'https://static-cuts.com/control?tab=nix')::int;
    elsif r.status = 'succeeded' then
      perform sc_owner_alarm_clear('cron:' || r.jobname, 'Timer "' || r.jobname || '" is working again');
    end if;
  end loop;

  -- 2. Background tasks that stopped.
  for r in select name, last_run_at, running_since from nix_tasks where enabled loop
    if r.running_since < now() - interval '30 minutes' then
      raised := raised + sc_owner_alarm('stalled:' || r.name, r.name || ' is stuck',
        'It has been running since ' || to_char(r.running_since at time zone 'Europe/London', 'HH24:MI') || ' without finishing.', 'https://static-cuts.com/control?tab=nix')::int;
    elsif exists (select 1 from nix_tasks t where t.name = r.name and t.only_if is null and t.last_run_at is not null and (
                    (t.at_time is null and t.last_run_at < now() - greatest(t.max_every, t.every) * 3 - interval '15 minutes')
                    or (t.at_time is not null and t.last_run_at < now() - interval '26 hours'))) then
      raised := raised + sc_owner_alarm('stalled:' || r.name, r.name || ' has stopped running',
        'Last ran ' || to_char(r.last_run_at at time zone 'Europe/London', 'Dy DD Mon HH24:MI') || '.', 'https://static-cuts.com/control?tab=nix')::int;
    else
      perform sc_owner_alarm_clear('stalled:' || r.name, r.name || ' is running again');
    end if;
  end loop;

  -- 3. Data, once a day.
  if coalesce((select value from sc_private_settings where key = 'data_check_day'), '') <> today then
    insert into sc_private_settings (key, value) values ('data_check_day', today)
      on conflict (key) do update set value = excluded.value;
    for r in select * from (values
      ('titles-hidden', 'Song titles with hidden characters', 0,
       $q$select count(*) from tracks where title ~ '[­​-‏‪-‮⁠-⁤﻿]'$q$),
      ('titles-spaces', 'Song titles with double spaces', 5,
       $q$select count(*) from tracks where title ~ '^\s|\s$|\s{2,}'$q$),
      ('versions-cross', 'Versions under another artist''s song with no credit linking them', 30,
       $q$select count(*) from tracks c join tracks p on p.id = c.parent_track_id where c.artist_id <> p.artist_id and not sc_version_link_ok(c.id, c.artist_id, p.id)$q$),
      ('artists-empty', 'Artists with no songs', 15,
       $q$select count(*) from artists a where not exists (select 1 from tracks t where t.artist_id = a.id)$q$),
      ('nix-failed', 'NIX jobs that failed in the last day', 25,
       $q$select count(*) from nix_ai_jobs where status = 'failed' and created_at > now() - interval '1 day'$q$)
    ) v(key, label, lim, q) loop
      begin
        execute r.q into n;
        if n > r.lim then
          raised := raised + sc_owner_alarm('data:' || r.key, r.label || ': ' || n,
            'The daily check found ' || n || ' (normal is ' || r.lim || ' or fewer). Ask Claude to look into it.', 'https://static-cuts.com/control')::int;
        else
          perform sc_owner_alarm_clear('data:' || r.key, r.label || ': back to normal');
        end if;
      exception when others then
        raised := raised + sc_owner_alarm('data:' || r.key, 'Daily check "' || r.key || '" broke', sqlerrm, null)::int;
      end;
    end loop;
  end if;
  return raised;
end $$;
revoke execute on function sc_owner_health_checks() from public, anon, authenticated;

-- Run with the existing scan.
do $$
declare d text := pg_get_functiondef('public.sc_owner_alerts_scan()'::regprocedure); n text;
begin
  if position('sc_owner_health_checks' in d) > 0 then return; end if;
  n := replace(d, $p$  wk := (date_trunc('week'$p$, $p$  begin
    raised := raised + sc_owner_health_checks();
  exception when others then
    raised := raised + sc_owner_alarm('health-checks', 'The extra health checks broke', sqlerrm, null)::int;
  end;

  wk := (date_trunc('week'$p$);
  if n = d then raise exception 'patch missed: alerts_scan'; end if;
  execute n;
end $$;
