-- Producers NIX found in a song's notes go in by themselves once Claude has
-- checked the notes and agrees (or gave the corrected names), the same way
-- agreed titles do. Only empty producer fields are filled (never overwrites),
-- and each day's lot is one batch that can be undone from the undo history.
-- Leak dates, features, other names and statuses still wait for the owner:
-- in a spot check NIX sometimes took a preview date for a leak date.
-- Owner said yes on 29 Nov 2026.

create or replace function public.sc_apply_agreed_producers()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare ids bigint[]; n int;
begin
  select array_agg(s.id order by s.id) into ids
  from nix_suggestions s join tracks t on t.id = s.track_id
  where s.kind = 'notes' and s.state = 'open' and s.field = 'producers'
    and nullif(t.producers, '') is null
    and ((s.check_verdict = 'agree' and coalesce(s.final_side, 'nix') = 'nix')
         or (s.check_verdict = 'corrected' and s.corrected is not null and coalesce(s.final_side, 'checker') = 'checker'))
    and sc_nix_notes_ok('producers', coalesce(s.corrected, s.suggested), t.notes, t.credited_as);
  if ids is null then return 0; end if;
  perform set_config('static_cuts.system_job', 'nix-auto-accept', true);
  n := admin_nix_suggestions_decide(ids, true);
  perform set_config('static_cuts.system_job', '', true);
  perform set_config('static_cuts.batch_id', '', true);
  return n;
end $function$;

revoke execute on function public.sc_apply_agreed_producers() from public, anon, authenticated;

-- Runs with the agreed titles each morning (05:29).
update nix_tasks
set steps = steps || '[{"sql": "public.sc_apply_agreed_producers()", "name": "producers"}]'::jsonb
where name = 'agreed-titles' and not steps::text like '%sc_apply_agreed_producers%';
