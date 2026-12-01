-- NIX's "copy of" and status suggestions go through on their own when
-- Claude's check agrees (owner said yes 1 Dec), like producers and titles
-- already do (sc_apply_agreed_producers). Disagreements and "unsure" stay
-- for the owner.
--   - copy of ("same song" merges, "version" files it under the other song);
--   - status only when the song had no status yet (unconfirmed), so a known
--     status is never changed without a person.
-- Each run is one undo batch (admin_nix_suggestions_decide). Daily with the
-- other agreed suggestions ('agreed-titles' task).

do $do$
declare f text; d text;
  o text := $p$current_setting('static_cuts.system_job', true) in ('version-auto-clear', 'dup-auto-merge')$p$;
  n text := $p$current_setting('static_cuts.system_job', true) in ('version-auto-clear', 'dup-auto-merge', 'nix-auto-accept')$p$;
begin
  foreach f in array array['public.admin_merge_duplicates(text,text[])', 'public.admin_merge_track(text,text,text)'] loop
    d := pg_get_functiondef(f::regprocedure);
    continue when position(n in d) > 0;
    if position(o in d) = 0 then raise exception '%: anchor not found', f; end if;
    execute replace(d, o, n);
  end loop;
end $do$;

create or replace function public.sc_apply_agreed_status()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare ids bigint[]; n int;
begin
  select array_agg(s.id order by s.id) into ids
  from nix_suggestions s join tracks t on t.id = s.track_id
  where s.kind = 'status' and s.state = 'open'
    and s.check_verdict = 'agree' and coalesce(s.final_side, 'nix') = 'nix'
    and (
      (s.field = 'copy_of' and s.suggested in ('same song', 'version') and s.target_track_id is not null
        and exists (select 1 from tracks x where x.id = s.target_track_id) and t.parent_track_id is null)
      or (s.field = 'release_status' and coalesce(t.release_status, 'unconfirmed') = 'unconfirmed'
        and s.suggested in ('leaked', 'snippet', 'released', 'teased', 'rumored', 'announced')));
  if ids is null then return 0; end if;
  perform set_config('static_cuts.system_job', 'nix-auto-accept', true);
  n := admin_nix_suggestions_decide(ids, true);
  perform set_config('static_cuts.system_job', '', true);
  perform set_config('static_cuts.batch_id', '', true);
  return n;
end $$;
revoke execute on function public.sc_apply_agreed_status() from public, anon, authenticated;

update nix_tasks set steps = steps || '[{"sql": "public.sc_apply_agreed_status()", "name": "agreed-status"}]'::jsonb
where name = 'agreed-titles' and steps::text not like '%sc_apply_agreed_status%';
