-- Duplicates review: a third choice besides "merge" and "not duplicates".
-- "Link as version" keeps each copy (a leak, say, with its own leak date,
-- history and collections) and puts it under the kept song as one of its
-- versions, so one song page shows the leak and the release together.
-- Nothing is deleted; it can be undone from the change log.

create or replace function public.admin_link_as_version(p_parent text, p_children text[], p_group text[] default null)
returns integer language plpgsql security definer set search_path to 'public' as $$
declare
  s tracks%rowtype;
  c tracks%rowtype;
  v_child text;
  linked int := 0;
begin
  if not is_moderator() then raise exception 'not authorized'; end if;
  select * into s from tracks where id = p_parent;
  if s.id is null then raise exception 'track to keep not found'; end if;
  -- Always link to the top-level song.
  if s.parent_track_id is not null then
    select * into s from tracks where id = s.parent_track_id;
  end if;

  perform sc_begin_batch('versions', 'Link versions of ' || s.title);

  foreach v_child in array coalesce(p_children, '{}') loop
    continue when v_child = s.id;
    select * into c from tracks where id = v_child;
    continue when c.id is null;

    -- The copy's own versions move up with it (versions are one level deep).
    insert into track_appearances (track_id, artist_id)
    select v.id, v.artist_id from tracks v
    where v.parent_track_id = c.id and v.artist_id is distinct from s.artist_id and v.artist_id is not null
    on conflict do nothing;
    update tracks set parent_track_id = s.id, artist_id = s.artist_id where parent_track_id = c.id;

    -- A copy from another artist's page stays linked to that artist.
    if c.artist_id is distinct from s.artist_id and c.artist_id is not null then
      insert into track_appearances (track_id, artist_id) values (c.id, c.artist_id) on conflict do nothing;
    end if;
    update tracks set parent_track_id = s.id, artist_id = s.artist_id where id = c.id;
    linked := linked + 1;
  end loop;

  -- The review group is settled, so it doesn't come back.
  insert into duplicate_dismissals (group_id, track_ids, dismissed_by)
  select sc_group_id(g), g, auth.uid() from (select coalesce(p_group, array_prepend(p_parent, p_children)) g) x
  on conflict (group_id) do nothing;

  return linked;
end;
$$;

revoke execute on function admin_link_as_version(text, text[], text[]) from public;
grant execute on function admin_link_as_version(text, text[], text[]) to authenticated;
