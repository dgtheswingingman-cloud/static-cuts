-- NIX reviews suggested songs (Review -> Imports) (owner, 3 Dec: "let's
-- utilise NIX to its fullest potential"). 5,244 were waiting with no AI
-- check. A new NIX review job "imports", like duplicates or links: NIX
-- reads each suggestion with what's already on the artist's page and says
--   add           a real song by this artist that isn't on the page yet
--   version       another version (remix, live, sped up...) of a song there
--   already_there the same song already on the page under another spelling
--   not_song      not a song (interview, tracklist, full album, live set...)
--   wrong_artist  not this artist's song (a namesake, someone else's track)
--   unsure
-- Claude checks every one (and a second, careful pass where they disagree).
-- Once both agree: add/version are added (the usual import, which still
-- skips anything already there and files versions), the others dismissed.
-- Everything else stays in Review -> Imports for a person.

-- 1. NIX's possible answers.
do $$
declare d text := pg_get_functiondef('public.sc_nix_valid_verdict(text, text)'::regprocedure); n text;
begin
  n := replace(d, $p$when 'links' then array['match', 'wrong_version', 'wrong_song', 'unsure']$p$,
    $p$when 'links' then array['match', 'wrong_version', 'wrong_song', 'unsure']
    when 'imports' then array['add', 'version', 'already_there', 'not_song', 'wrong_artist', 'unsure']$p$);
  if n = d then raise exception 'patch missed: valid_verdict'; end if;
  execute n;
end $$;

-- 2. What NIX is shown: the suggestion, where it came from, and songs on the
-- page with the same base title. Most-followed artists first.
do $$
declare d text := pg_get_functiondef('public.sc_nix_review_items(text, integer)'::regprocedure); n text;
begin
  n := replace(d, $p$  return coalesce(v, '[]');$p$, $p$  if p_kind = 'imports' then
    select coalesce(jsonb_agg(jsonb_build_object('key', x.id, 'line', x.line)), '[]') into v from (
      select s.id::text id,
        format('artist page: %s | suggested song: "%s"%s | from: %s%s%s%s | on the page with the same base title: %s',
          a.name, s.title,
          case when s.main_artist_name is not null and lower(s.main_artist_name) <> lower(a.name) then ' (main artist: ' || s.main_artist_name || ')' else '' end,
          case s.source when 'genius' then 'Genius' when 'lastfm' then 'Last.fm' when 'sheet' then 'a fan tracker' when 'local' then 'a listener''s file' when 'plays' then 'phone plays' else s.source end,
          case when s.album is not null then ' | album: "' || s.album || '"' else '' end,
          case when s.release_date is not null then ' | date ' || s.release_date else '' end,
          case when s.extra ->> 'listeners' is not null then ' | Last.fm listeners ' || (s.extra ->> 'listeners')
               when s.extra ->> 'pageviews' is not null then ' | Genius views ' || (s.extra ->> 'pageviews')
               when s.extra ->> 'plays' is not null then ' | played ' || (s.extra ->> 'plays') || ' times' else '' end,
          coalesce((select string_agg('"' || q.title || '" (' || coalesce(q.release_status, '?') || ')', '; ')
                    from (select distinct on (coalesce(t.parent_track_id, t.id)) t.title, t.release_status
                          from track_title_keys k join tracks t on t.id = k.track_id
                          where k.artist_id = s.artist_id and sc_song_key(s.title) <> '' and k.song_key = sc_song_key(s.title)
                          limit 3) q), 'none')) line
      from import_suggestions s join artists a on a.id = s.artist_id
      where s.state = 'open'
        and not exists (select 1 from nix_notes n where n.kind = 'imports' and n.item_key = s.id::text)
        and not exists (select 1 from nix_ai_jobs j where j.kind = 'review:imports' and j.status in ('queued', 'running') and j.payload -> 'keys' ? s.id::text)
      order by (select count(*) from follows f where f.artist_id = s.artist_id) desc, s.created_at
      limit p_limit) x;
  end if;
  return coalesce(v, '[]');$p$);
  if n = d then raise exception 'patch missed: review_items'; end if;
  execute n;
end $$;

-- 3. What NIX is asked (Claude's check reads the same rules).
do $$
declare d text := pg_get_functiondef('public.sc_nix_review_prompt(text, jsonb)'::regprocedure); n text;
begin
  n := replace(d, $p$  if p_kind = 'duplicates' then$p$, $p$  if p_kind = 'imports' then
    head := 'You help the admins of a fan music archive (every song by an artist: released, leaked, snippets, features). Each line is a song that an automatic import from Genius, Last.fm, a fan tracker or listeners'' plays suggests adding to an artist''s page, with the songs already on that page that share its base title. Decide:
"add": a real song by this artist (their own, or one they are featured on) that is not on the page yet.
"version": another version of a song already on the page (remix, live, demo, sped up, slowed, instrumental, a numbered version).
"already_there": the same song already on the page, only spelled differently (punctuation, feat. credits, brackets, a typo).
"not_song": not a piece of music: an interview, a skit list, a tracklist, a full album or mixtape upload, a live set, a playlist, a notice.
"wrong_artist": not this artist''s song: a different act with the same name, or someone else''s song with no part for this artist.
"unsure": you can''t tell. A song you don''t know is not a reason for wrong_artist; say add only when the line makes it believable, otherwise unsure.';
    opts := 'add|version|already_there|not_song|wrong_artist|unsure';
  elsif p_kind = 'duplicates' then$p$);
  if n = d then raise exception 'patch missed: review_prompt'; end if;
  execute n;
end $$;

-- 4. NIX's review loop picks the new job up (20 at a time).
do $$
declare d text := pg_get_functiondef('public.sc_nix_review()'::regprocedure); n text;
begin
  n := replace(d, $p$array['duplicates', 'cleanup', 'mixups', 'deezer', 'links']$p$, $p$array['duplicates', 'cleanup', 'mixups', 'deezer', 'links', 'imports']$p$);
  n := replace(n, $p$when 'links' then 25 when 'duplicates' then 20$p$, $p$when 'links' then 25 when 'imports' then 20 when 'duplicates' then 20$p$);
  if n = d or position($p$when 'imports' then 20$p$ in n) = 0 then raise exception 'patch missed: review'; end if;
  execute n;
end $$;

-- 5. Claude checks them like the other review notes.
do $$
declare d text := pg_get_functiondef('public.sc_nix_check_batch(text, integer)'::regprocedure); n text;
begin
  n := replace(d, $p$kind in ('cleanup', 'mixups', 'deezer', 'links', 'duplicates', 'matches')$p$, $p$kind in ('cleanup', 'mixups', 'deezer', 'links', 'duplicates', 'matches', 'imports')$p$);
  n := replace(n, $p$array['cleanup', 'mixups', 'deezer', 'links', 'duplicates', 'matches']$p$, $p$array['cleanup', 'mixups', 'deezer', 'links', 'duplicates', 'matches', 'imports']$p$);
  if n = d or position($p$'matches', 'imports')$p$ in n) = 0 then raise exception 'patch missed: check_batch'; end if;
  execute n;
end $$;

-- 6. What a person decided (for NIX's lessons).
do $$
declare d text := pg_get_functiondef('public.sc_nix_review_outcome(text, text)'::regprocedure); n text;
begin
  n := replace(d, $p$    when 'cleanup' then case$p$, $p$    when 'imports' then (select case s.state when 'applied' then 'add' when 'dismissed' then 'dismissed' end
                         from import_suggestions s where s.id::text = p_key)
    when 'cleanup' then case$p$);
  if n = d then raise exception 'patch missed: outcome'; end if;
  execute n;
end $$;

-- 7. Acting on the ones NIX and Claude agree on (daily, with the other
-- agreed jobs). Adds go through the normal import (skips what's there,
-- files versions); the rest are dismissed (they stay listed as dismissed).
create or replace function public.sc_apply_agreed_imports() returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare adds uuid[]; drops uuid[]; a int := 0; d int := 0;
begin
  with x as (
    select s.id,
      case when n.final_side in ('checker', 'neither') then n.final_answer
           when n.final_side = 'nix' or n.check_verdict = 'agree' then n.verdict else 'unsure' end settled
    from import_suggestions s join nix_notes n on n.kind = 'imports' and n.item_key = s.id::text
    where s.state = 'open')
  select array_agg(id) filter (where settled in ('add', 'version')),
         array_agg(id) filter (where settled in ('already_there', 'not_song', 'wrong_artist'))
  into adds, drops from x;
  perform set_config('static_cuts.system_job', 'import-bulk', true);
  while coalesce(array_length(adds, 1), 0) > 0 loop
    a := a + admin_apply_import_suggestions(adds[1:300], null);
    adds := adds[301:];
  end loop;
  if drops is not null then d := admin_dismiss_import_suggestions(drops); end if;
  perform set_config('static_cuts.system_job', '', true);
  perform set_config('static_cuts.batch_id', '', true);
  return jsonb_build_object('added', a, 'dismissed', d);
end $$;
revoke execute on function sc_apply_agreed_imports() from public, anon, authenticated;

update nix_tasks set steps = steps || '[{"name": "agreed-imports", "sql": "public.sc_apply_agreed_imports()"}]'::jsonb
where name = 'agreed-titles' and not steps::text like '%sc_apply_agreed_imports%';
