-- What NIX filled in on a song (accepted suggestions and tracker matches),
-- for the "Filled in by NIX · Wrong?" line on song pages (NixFilled.tsx).
create or replace function public.rpc_song_nix_fills(p_id text)
returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(distinct x.f), '[]'::jsonb) from (
    select s.field f from nix_suggestions s join tracks t on t.id = s.track_id
    where s.track_id = p_id and s.state = 'accepted'
      and s.field in ('featured_artists', 'producers', 'leak_date', 'album', 'aliases', 'title', 'release_status')
    union all
    select unnest(array_remove(array[
      case when g.filled ~ 'status' then 'release_status' end,
      case when g.filled ~ 'leak date' then 'leak_date' end,
      case when g.filled ~ 'era' then 'album' end,
      case when g.filled ~ 'producers' then 'producers' end,
      case when g.filled ~ 'features' then 'featured_artists' end], null))
    from tracker_match_tries g where g.track_id = p_id and g.outcome = 'nix' and coalesce(g.filled, '') <> ''
  ) x;
$$;
grant execute on function public.rpc_song_nix_fills(text) to anon, authenticated;
