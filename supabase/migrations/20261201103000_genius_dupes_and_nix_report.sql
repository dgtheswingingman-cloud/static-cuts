-- 1. Duplicates found through Genius (owner said yes 1 Dec). When NIX's
-- Genius matching finds that one of an artist's songs points to the same
-- Genius page as another of their songs ('taken'), that's strong proof they
-- are the same song. It now becomes a "copy of" suggestion (same song, the
-- one with the Genius page kept), which Claude checks like NIX's other copy
-- suggestions; agreed ones are merged by the daily run
-- (sc_apply_agreed_status), the rest wait on the review page.
--
-- 2. The Monday round-up gets a NIX report card: what each source-backed
-- job did this week and how often Claude agreed with NIX's suggestions.

create or replace function public.sc_genius_dup_suggest(p_track text, p_genius_id bigint)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare t tracks%rowtype; o tracks%rowtype;
begin
  select * into t from tracks where id = p_track;
  if t.id is null or t.parent_track_id is not null then return false; end if;
  select * into o from tracks where artist_id = t.artist_id and genius_song_id = p_genius_id and id <> t.id and parent_track_id is null
  order by id limit 1;
  if o.id is null then return false; end if;
  insert into nix_suggestions (kind, track_id, field, current_value, suggested, note, model, confidence, target_track_id)
  values ('status', t.id, 'copy_of', o.title, 'same song',
          left('Both point to the same Genius page (genius.com song ' || p_genius_id || '): "' || t.title || '" and "' || o.title || '".', 200),
          'genius-match', 'high', o.id)
  on conflict (kind, track_id, field) do nothing;
  return found;
end $$;
revoke execute on function public.sc_genius_dup_suggest(text, bigint) from public, anon, authenticated;

do $do$
declare d text := pg_get_functiondef('public.sc_genius_match_save(text,jsonb)'::regprocedure);
  o text := $p$      v_out := 'taken';$p$;
  n text := $p$      v_out := 'taken';
      perform sc_genius_dup_suggest(x ->> 'track_id', v_id);$p$;
begin
  if position('sc_genius_dup_suggest' in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'sc_genius_match_save: anchor not found'; end if;
  execute replace(d, o, n);
end $do$;

select count(*) filter (where public.sc_genius_dup_suggest(g.track_id, g.genius_song_id)) from genius_match_tries g where g.outcome = 'taken';

-- NIX report card in the Monday round-up.
do $do$
declare
  d text := pg_get_functiondef('public.sc_owner_weekly_text()'::regprocedure);
  o text := $p$  select count(*) into waiting from nix_suggestions$p$;
begin
  if position('NIX this week' in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'sc_owner_weekly_text: anchor not found'; end if;
  execute replace(d, o, $p$  msg := msg || ('NIX this week: ' || concat_ws(', ',
      (select count(*) || ' Genius matches' from genius_match_tries where tried_at > since and outcome in ('auto', 'nix')),
      (select count(*) || ' tracker matches filled' from tracker_match_tries where tried_at > since and filled is not null),
      (select count(*) || ' suggestions accepted' from nix_suggestions where decided_at > since and state = 'accepted'),
      (select 'Claude agreed with ' || round(100.0 * count(*) filter (where check_verdict = 'agree') / nullif(count(*), 0)) || '% of what it checked'
       from nix_suggestions where checked_at > since)) || '.');

$p$ || o);
end $do$;
