-- Genius credits, follow-up (3 Dec). After the song-list change nothing came
-- from the lists: the queue took released songs of every artist before any
-- unreleased songs, so followed artists' leaks waited behind 250,000
-- released songs by artists with no Genius ID (which need a search each).
--   * Followed artists' songs now go first, whatever their status (all 47
--     have a Genius ID, so their ~20,000 songs use the song lists).
--   * A search that finds an artist's own song saves that artist's Genius ID
--     (if no other artist has it), so the rest of their songs use the list.
do $$
declare d text := pg_get_functiondef('public.sc_genius_credit_next(text, integer)'::regprocedure); n text;
begin
  if position('a.wt > 0' in d) > 0 then return; end if;
  n := replace(d, 'for a in select ar.id, ar.name, ar.genius_artist_id from artists ar',
                  'for a in select ar.id, ar.name, ar.genius_artist_id, coalesce(w.weight, 0) wt from artists ar');
  n := replace(n, 'and (pass = 2 or (t.parent_track_id is null', 'and (pass = 2 or a.wt > 0 or (t.parent_track_id is null');
  if n = d or position('a.wt > 0' in n) = 0 or position('coalesce(w.weight, 0) wt' in n) = 0 then raise exception 'patch missed: credit_next'; end if;
  execute n;
end $$;

create or replace function public.sc_genius_learn_artist(p_secret text, p_track text, p_gid bigint) returns boolean
language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  if p_secret is null or p_secret <> (select value from sc_private_settings where key = 'cron_secret') then raise exception 'not authorized'; end if;
  update artists a set genius_artist_id = p_gid::text
  where a.id = (select artist_id from tracks where id = p_track)
    and (a.genius_artist_id is null or a.genius_artist_id !~ '^\d+$')
    and not exists (select 1 from artists o where o.genius_artist_id = p_gid::text);
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke execute on function sc_genius_learn_artist(text, text, bigint) from public, anon, authenticated;
grant execute on function sc_genius_learn_artist(text, text, bigint) to service_role;
