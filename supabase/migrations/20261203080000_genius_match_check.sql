-- NIX genius-match switched itself off on 3 Dec: Claude disagreed with 4 of
-- the last 20 matches. All 4 were right: our artist is featured on another
-- artist's song (SZA & Kendrick "Lack of Better Words", The Cleveland Show
-- "Trend Starters" with Kanye, A$AP Mob "What Happens" with Carti, Kap G "RR
-- Activities" with 03 Greedo), and Claude was only shown the Genius address,
-- which names the main artist.
--   * The sample Claude checks now has our song's featured artists, and the
--     job's note has the Genius song's main and featured artists.
--   * Those 4 are recorded as NIX being right (reviewed in chat).
--   * The quality check no longer counts a disagreement that was overruled
--     (NIX shown right on a second look).
--   * The job is switched back on.

do $$
declare d text := pg_get_functiondef('public.sc_genius_match_save(text, jsonb)'::regprocedure); n text;
begin
  if position('(credits: ' in d) > 0 then return; end if;
  n := replace(d, $p$|| (select a.name from tracks t join artists a on a.id = t.artist_id where t.id = x ->> 'track_id')$p$,
    $p$|| (select a.name || coalesce(' (credits: ' || nullif(t.featured_artists, '') || ')', '') from tracks t join artists a on a.id = t.artist_id where t.id = x ->> 'track_id')
          || ' | (if our artist is featured on the Genius song, it is still the same song)'$p$);
  if n = d then raise exception 'patch missed: match_save'; end if;
  execute n;
end $$;

do $$
declare d text := pg_get_functiondef('public.sc_match_quality_check()'::regprocedure); n text;
begin
  n := replace(d, $p$count(*) filter (where check_verdict = 'disagree')$p$,
                  $p$count(*) filter (where check_verdict = 'disagree' and final_side is distinct from 'nix')$p$);
  n := replace(n, $p$select check_verdict from nix_notes$p$, $p$select check_verdict, final_side from nix_notes$p$);
  if n = d then raise exception 'patch missed: quality_check'; end if;
  execute n;
end $$;

update nix_notes set final_side = 'nix', final_answer = 'match',
  final_note = 'Reviewed in chat (3 Dec): our artist is featured on this Genius song; same song.'
where kind = 'matches' and item_key in (
  'genius-match-03-greedo-1fd0bdd1-8d40bdfe49', 'genius-match-kendrick-lamar-fb0f07e2-dc6a19031c',
  'genius-match-kanye-west-3405', 'genius-match-playboi-carti-1512');

update nix_tasks set enabled = true where name = 'genius-match';
