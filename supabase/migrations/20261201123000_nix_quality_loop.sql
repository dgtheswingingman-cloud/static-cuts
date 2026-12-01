-- NIX quality loop (owner said yes 1 Dec):
--  A. Daily: NIX's feature / alias / leak-date suggestions that pass the
--     tight checks and that Claude agrees with go through on their own, like
--     producers and titles (sc_apply_agreed_notes, 'agreed-titles' task).
--  B. Re-check what's already on the site: features and leak dates that came
--     from NIX before today's tighter checks and now fail them become fix
--     suggestions on the review page ('recheck': featured_fix / leak_fix).
--     Nothing changes until someone accepts one.
--  C. Quality alarm for the matching jobs: 1 in 10 of the Genius / tracker
--     matches goes to Claude's check ('matches' notes); if Claude disagrees
--     with more than 15% of the last 20+ checked for a job, the job switches
--     itself off and the owner is told (sc_match_quality_check, hourly).

-- A. ---------------------------------------------------------------------
create or replace function public.sc_apply_agreed_notes()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare ids bigint[]; n int;
begin
  select array_agg(s.id order by s.id) into ids
  from nix_suggestions s join tracks t on t.id = s.track_id
  where s.state = 'open' and s.kind = 'notes' and s.field in ('featured_artists', 'aliases', 'leak_date')
    and s.check_verdict = 'agree' and coalesce(s.final_side, 'nix') = 'nix'
    and sc_nix_notes_ok(s.field, s.suggested, t.notes, t.credited_as, t.artist_id)
    and (s.field <> 'featured_artists' or nullif(t.featured_artists, '') is null)
    and (s.field <> 'leak_date' or (t.leak_date is null and (coalesce(t.release_status, '') <> 'released'
         or (t.release_date is not null and s.suggested::date < t.release_date))))
    and (s.field <> 'aliases' or sc_title_key(regexp_replace(s.suggested, '\s*[\(\[][^)\]]*[\)\]]', '', 'g'))
                                 <> sc_title_key(regexp_replace(t.title, '\s*[\(\[][^)\]]*[\)\]]', '', 'g')));
  if ids is null then return 0; end if;
  perform set_config('static_cuts.system_job', 'nix-auto-accept', true);
  n := admin_nix_suggestions_decide(ids, true);
  perform set_config('static_cuts.system_job', '', true);
  perform set_config('static_cuts.batch_id', '', true);
  return n;
end $$;
revoke execute on function public.sc_apply_agreed_notes() from public, anon, authenticated;
update nix_tasks set steps = steps || '[{"sql": "public.sc_apply_agreed_notes()", "name": "agreed-notes"}]'::jsonb
where name = 'agreed-titles' and steps::text not like '%sc_apply_agreed_notes%';

-- B. ---------------------------------------------------------------------
-- Accepting a fix replaces the field only if it still holds what was checked.
do $do$
declare d text := pg_get_functiondef('public.admin_nix_suggestions_decide(bigint[],boolean)'::regprocedure);
  o text := $p$    elsif s.field = 'aliases' then$p$;
  n text := $p$    elsif s.field = 'featured_fix' then
      update tracks set featured_artists = nullif(coalesce(s.corrected, s.suggested), '') where id = s.track_id and featured_artists = s.current_value; applied := found;
    elsif s.field = 'leak_fix' then
      update tracks set leak_date = nullif(coalesce(s.corrected, s.suggested), '')::date where id = s.track_id and leak_date::text = s.current_value; applied := found;
    elsif s.field = 'aliases' then$p$;
begin
  if position('featured_fix' in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'decide anchor'; end if;
  execute replace(d, o, n);
end $do$;

insert into nix_suggestions (kind, track_id, field, current_value, suggested, note, model, confidence)
select 'recheck', t.id, 'featured_fix', t.featured_artists,
       coalesce((select string_agg(btrim(f), ', ') from unnest(regexp_split_to_array(t.featured_artists, '\s*,\s*')) f
                 where btrim(f) <> '' and sc_nix_notes_ok('featured_artists', btrim(f), t.notes, t.credited_as, t.artist_id)), ''),
       left('Re-checked 1 Dec: the notes don''t say ' || coalesce((select string_agg(btrim(f), ', ') from unnest(regexp_split_to_array(t.featured_artists, '\s*,\s*')) f
             where btrim(f) <> '' and not sc_nix_notes_ok('featured_artists', btrim(f), t.notes, t.credited_as, t.artist_id)), '?')
            || ' performs on this song (host artist, instrument, mixing or production credit).', 200),
       'recheck', 'medium'
from nix_suggestions s join tracks t on t.id = s.track_id
where s.state = 'accepted' and s.kind in ('notes', 'titles') and s.field = 'featured_artists'
  and t.featured_artists = coalesce(s.corrected, s.suggested)
  and not sc_nix_notes_ok('featured_artists', t.featured_artists, t.notes, t.credited_as, t.artist_id)
on conflict (kind, track_id, field) do nothing;

insert into nix_suggestions (kind, track_id, field, current_value, suggested, note, model, confidence)
select 'recheck', t.id, 'leak_fix', t.leak_date::text, '',
       'Re-checked 1 Dec: released ' || coalesce(t.release_date::text, '(date unknown)') || ', so a leak date of ' || t.leak_date
       || ' is another version leaking later. Clear it?', 'recheck', 'medium'
from nix_suggestions s join tracks t on t.id = s.track_id
where s.state = 'accepted' and s.kind = 'notes' and s.field = 'leak_date'
  and t.leak_date::text = coalesce(s.corrected, s.suggested)
  and t.release_status = 'released' and (t.release_date is null or t.leak_date >= t.release_date)
on conflict (kind, track_id, field) do nothing;

-- C. ---------------------------------------------------------------------
do $do$
declare d text := pg_get_functiondef('public.sc_nix_check_rules(text)'::regprocedure);
  o text := $p$  select case p_kind
$p$;
  n text := $p$  select case p_kind
    when 'matches' then 'MATCH items: an archive song was matched to a Genius page or a fan tracker row, and that match filled the song''s empty details (shown). NIX says "match". Agree when it is clearly the same song (tags like [V2], (prod. X), (feat. X), OG, snippet, small spelling differences are fine). Disagree when it is a different song (e.g. "Drain" vs "Draino"), a different version that changes the details, or when a filled detail is wrong for this song (for example the song''s own artist listed as a feature). When you disagree the right answer is "different song" or "wrong detail".'
$p$;
begin
  if position('MATCH items' in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'rules anchor'; end if;
  execute replace(d, o, n);
end $do$;

do $do$
declare d text := pg_get_functiondef('public.sc_nix_check_batch(text,integer)'::regprocedure);
begin
  if position('''matches''' in d) > 0 then return; end if;
  d := replace(d, $p$kind in ('cleanup', 'mixups', 'deezer', 'links', 'duplicates')$p$, $p$kind in ('cleanup', 'mixups', 'deezer', 'links', 'duplicates', 'matches')$p$);
  d := replace(d, $p$array['cleanup', 'mixups', 'deezer', 'links', 'duplicates']$p$, $p$array['cleanup', 'mixups', 'deezer', 'links', 'duplicates', 'matches']$p$);
  execute d;
end $do$;
update nix_tasks set only_if = replace(only_if, $p$kind in ('cleanup', 'mixups', 'deezer', 'links', 'duplicates')$p$, $p$kind in ('cleanup', 'mixups', 'deezer', 'links', 'duplicates', 'matches')$p$)
where name = 'nix-check' and only_if not like '%''matches''%';

-- A sample of each job's matches goes to Claude's check.
create or replace function public.sc_match_sample(p_job text, p_track text, p_line text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if random() >= 0.1 then return; end if;
  insert into nix_notes (kind, item_key, verdict, note, model, line)
  values ('matches', p_job || '-' || p_track, 'match', p_job, p_job, left(p_line, 900))
  on conflict do nothing;
end $$;
revoke execute on function public.sc_match_sample(text, text, text) from public, anon, authenticated;

do $do$
declare d text := pg_get_functiondef('public.sc_tracker_match_save(text,jsonb)'::regprocedure);
  o text := $p$        n_fill := n_fill + 1;$p$;
  n text := $p$        n_fill := n_fill + 1;
        perform sc_match_sample('tracker-match', t.id, 'Archive song: "' || t.title || '" by ' || (select name from artists where id = t.artist_id)
          || ' (' || coalesce(t.release_status, '?') || ') | matched to tracker row: "' || r.title || '"' || coalesce(' | era ' || r.album, '')
          || coalesce(' | leaked ' || r.leak_date, '') || ' | filled: ' || filled || coalesce(' | our notes: ' || left(t.notes, 200), ''));$p$;
begin
  if position('sc_match_sample' in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'tracker save anchor'; end if;
  execute replace(d, o, n);
end $do$;

do $do$
declare d text := pg_get_functiondef('public.sc_genius_match_save(text,jsonb)'::regprocedure);
  o text := $p$      if found then matched := matched + 1; end if;$p$;
  n text := $p$      if found then
        matched := matched + 1;
        perform sc_match_sample('genius-match', x ->> 'track_id', 'Archive song: "' || (select title from tracks where id = x ->> 'track_id') || '" by '
          || (select a.name from tracks t join artists a on a.id = t.artist_id where t.id = x ->> 'track_id')
          || ' | matched to Genius page: ' || coalesce(x ->> 'url', '?') || ' | ' || coalesce(x ->> 'note', ''));
      end if;$p$;
begin
  if position('sc_match_sample' in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'genius save anchor'; end if;
  execute replace(d, o, n);
end $do$;

-- The alarm: too many disagreements, the job stops itself.
create or replace function public.sc_match_quality_check()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare j text; tot int; bad int; out jsonb := '{}';
begin
  foreach j in array array['genius-match', 'tracker-match'] loop
    select count(*), count(*) filter (where check_verdict = 'disagree') into tot, bad
    from (select check_verdict from nix_notes where kind = 'matches' and model = j and checked_at is not null
          and check_verdict in ('agree', 'disagree') order by checked_at desc limit 40) x;
    out := out || jsonb_build_object(j, jsonb_build_object('checked', tot, 'disagreed', bad));
    if tot >= 20 and bad::numeric / tot > 0.15
       and exists (select 1 from nix_tasks where name = j and enabled) then
      update nix_tasks set enabled = false where name = j;
      perform sc_owner_alarm(j || '-quality', 'NIX ' || j || ' switched itself off',
        'Claude disagreed with ' || bad || ' of the last ' || tot || ' matches it checked (over 15%), so the job has stopped until someone looks. Ask Claude in chat to look at what went wrong; switch it back on in the NIX room once fixed.',
        'https://static-cuts.com/review/nix');
    end if;
  end loop;
  return out;
end $$;
revoke execute on function public.sc_match_quality_check() from public, anon, authenticated;

insert into nix_tasks (name, every, max_every, enabled, steps)
values ('match-quality', interval '1 hour', interval '1 hour', true, '[{"sql": "public.sc_match_quality_check()", "name": "quality"}]'::jsonb)
on conflict (name) do nothing;
