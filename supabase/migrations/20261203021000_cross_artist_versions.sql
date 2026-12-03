-- Versions filed under another artist's song (3 Dec audit): 948 found.
-- Cause: when a song moves to another artist (artist merge, credit or mix-up
-- fix) it kept its "version of" link to the old artist's song, e.g. a
-- will.i.am remix still under Sizzla's unrelated song.
-- Owner's rule: versions belong to the same artist, or are linked through a
-- feature, remix or producer credit. So these stay as they are:
--   * the main song credits the version's artist (feature/producer),
--   * the version credits the main song's artist,
--   * the version is the artist's own remix of someone else's song
--     ("P.I.M.P. (Hedegaard Remix)" under Hedegaard, main song 50 Cent's).
-- Fixed:
--   * From now on: moving a song to another artist moves its link to that
--     artist's own main song with the same title, when there is one.
--   * Now (one undoable batch): 15 moved to their own artist's main song.
--   933 stay (linked through a credit). Nothing is unlinked on a guess; the
--   15 left with no credit and no own song (covers like "Love for Sale",
--   remixes missing a credit) are for review.

create or replace function public.sc_version_link_ok(p_child text, p_artist text, p_parent text) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from tracks p where p.id = p_parent and p.artist_id = p_artist)
      or exists (select 1 from track_appearances ap where ap.track_id = p_parent and ap.artist_id = p_artist)
      or exists (select 1 from track_appearances ap join tracks p on p.id = p_parent where ap.track_id = p_child and ap.artist_id = p.artist_id)
      or exists (select 1 from tracks p join artists ca on ca.id = p_artist join artists pa on pa.id = p.artist_id join tracks c on c.id = p_child
                 where p.id = p_parent and (
                   position(lower(ca.name) in lower(coalesce(p.title, '') || ' ' || coalesce(p.featured_artists, '') || ' ' || coalesce(p.producers, ''))) > 0
                   or position(lower(pa.name) in lower(coalesce(c.title, '') || ' ' || coalesce(c.featured_artists, '') || ' ' || coalesce(c.producers, ''))) > 0
                   or position(lower(ca.name) in lower(coalesce((sc_version_info(c.title)).version, ''))) > 0));
$$;

create or replace function public.tracks_reparent_on_artist_move() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_new text;
begin
  if new.parent_track_id is null or new.artist_id is not distinct from old.artist_id then return new; end if;
  if sc_version_link_ok(new.id, new.artist_id, new.parent_track_id) then return new; end if;
  v_new := sc_main_song(new.artist_id, coalesce((sc_version_info(new.title)).base, new.title));
  if v_new is not null and v_new <> new.id then new.parent_track_id := v_new; end if;
  return new;
end;
$$;
drop trigger if exists tracks_reparent_on_move on tracks;
create trigger tracks_reparent_on_move before update of artist_id on tracks
  for each row execute function tracks_reparent_on_artist_move();

-- The ones there now.
create temp table _xv on commit drop as
select c.id, sc_main_song(c.artist_id, coalesce((sc_version_info(c.title)).base, c.title)) own
from tracks c join tracks p on p.id = c.parent_track_id
where c.artist_id <> p.artist_id and not sc_version_link_ok(c.id, c.artist_id, p.id);

select sc_begin_batch('versions', 'Versions under another artist''s song moved to their own artist''s song (3 Dec audit)');
update tracks t set parent_track_id = x.own from _xv x where t.id = x.id and x.own is not null and x.own <> x.id;
select set_config('static_cuts.batch_id', '', true);
