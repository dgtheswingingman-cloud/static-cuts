-- Unwrapped: what you're missing from your favourite artists (owner, 3 Dec:
-- "how much of their favourite artists they miss out on because they only
-- use streaming or don't go looking for deep cuts"). For each artist: their
-- songs in the archive (main songs you can hear: not rumoured, announced,
-- teased or removed), how many are leaks or snippets (never on streaming),
-- how many of them you played (any version counts), and three to start with:
-- the ones you haven't played that most people have collected, leaks first.
create or replace function public.rpc_unwrapped_gaps(p_artists text[], p_played text[])
returns jsonb language sql stable security definer set search_path to 'public' as $$
  with played as (
    select distinct coalesce(t.parent_track_id, t.id) id from tracks t where t.id = any(coalesce(p_played, '{}'))
  ),
  arts as (select a, ord from unnest(p_artists[1:5]) with ordinality u(a, ord)),
  songs as (
    select t.id, t.artist_id, t.title, t.release_status, t.cover_url,
           (t.release_status in ('leaked', 'snippet')) off,
           exists (select 1 from played p where p.id = t.id) heard
    from tracks t join arts on arts.a = t.artist_id
    where t.parent_track_id is null
      and coalesce(t.release_status, 'unconfirmed') not in ('rumored', 'announced', 'teased', 'removed')
  )
  select coalesce(jsonb_agg(x order by ord), '[]'::jsonb) from (
    select arts.ord, jsonb_build_object(
      'artist_id', ar.id, 'name', ar.name, 'image', ar.image_url,
      'total', (select count(*) from songs s where s.artist_id = ar.id),
      'off_streaming', (select count(*) from songs s where s.artist_id = ar.id and s.off),
      'heard', (select count(*) from songs s where s.artist_id = ar.id and s.heard),
      'picks', coalesce((select jsonb_agg(p) from (
        select jsonb_build_object('track_id', s.id, 'title', s.title, 'status', s.release_status, 'cover_url', s.cover_url,
               'collectors', (select count(*) from track_ownership o where o.track_id = s.id)) p
        from songs s where s.artist_id = ar.id and not s.heard
        order by s.off desc, (select count(*) from track_ownership o where o.track_id = s.id) desc, s.cover_url is null, s.id
        limit 3) q), '[]'::jsonb)) x
    from arts join artists ar on ar.id = arts.a
  ) y;
$$;
grant execute on function rpc_unwrapped_gaps(text[], text[]) to anon, authenticated;
