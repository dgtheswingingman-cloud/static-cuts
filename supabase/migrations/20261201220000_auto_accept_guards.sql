-- Daily auto-accept of Claude-agreed NIX suggestions, tightened (1 Dec):
-- notes features skip producer "collabs" (same rule as when suggested), and
-- title features (never a remixer, never over an existing value) are now
-- accepted too. Suggestions for a field already filled another way: stale.
do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.sc_apply_agreed_notes()'::regprocedure);
  n := replace(d, $a$and (s.field <> 'featured_artists' or nullif(t.featured_artists, '') is null)$a$,
    $a$and (s.field <> 'featured_artists' or (nullif(t.featured_artists, '') is null
             and (position(lower(s.suggested) in lower(coalesce(t.producers, ''))) = 0 or sc_nix_feature_strong(s.suggested, t.notes))))$a$);
  if n = d then raise exception 'notes anchor'; end if;
  execute n;
end $m$;

create or replace function public.sc_apply_agreed_titles() returns integer
language plpgsql security definer set search_path to 'public' as $function$
declare ids bigint[]; n int;
begin
  select array_agg(s.id order by s.id) into ids from nix_suggestions s join tracks t on t.id = s.track_id
  where s.kind = 'titles' and s.state = 'open' and s.check_verdict = 'agree' and coalesce(s.final_side, 'nix') = 'nix'
    and (s.field in ('title', 'producers')
         -- features from the title: never a remixer, never over an existing value
         or (s.field = 'featured_artists' and nullif(t.featured_artists, '') is null
             and not exists (select 1 from unnest(array[' remix', ' mix', ' edit', ' flip', ' bootleg', ' rework', ' version', ' cover', ' vip']) sfx
                             where position(lower(s.suggested) || sfx in lower(t.title)) > 0)));
  if ids is null then return 0; end if;
  perform set_config('static_cuts.system_job', 'nix-auto-accept', true);
  n := admin_nix_suggestions_decide(ids, true);
  perform set_config('static_cuts.system_job', '', true);
  perform set_config('static_cuts.batch_id', '', true);
  return n;
end $function$;

update nix_suggestions s set state = 'stale', decided_at = now() from tracks t
where t.id = s.track_id and s.state = 'open' and s.check_verdict = 'agree'
  and ((s.field = 'featured_artists' and nullif(t.featured_artists, '') is not null)
       or (s.field = 'producers' and nullif(t.producers, '') is not null)
       or (s.field = 'leak_date' and t.leak_date is not null));
