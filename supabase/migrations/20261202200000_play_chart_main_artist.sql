-- Artist chart: credit the main artist. Phones report features as one name
-- ("LUCKI, F1LTHY"), which would otherwise count as its own artist.
create or replace function public.rpc_my_play_chart(p_from timestamptz, p_to timestamptz, p_limit int default 1000)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'total', (select count(*) from plays where user_id = auth.uid() and played_at >= p_from and played_at < p_to),
    'tracks', coalesce((select jsonb_agg(t order by (t->>'plays')::int desc) from (
      select jsonb_build_object('artist', min(artist), 'title', min(title), 'plays', count(*)) t
      from plays where user_id = auth.uid() and played_at >= p_from and played_at < p_to
      group by lower(artist), lower(title) order by count(*) desc limit least(p_limit, 2000)) s), '[]'::jsonb),
    'artists', coalesce((select jsonb_agg(a order by (a->>'plays')::int desc) from (
      select jsonb_build_object('name', min(btrim(split_part(artist, ', ', 1))), 'plays', count(*)) a
      from plays where user_id = auth.uid() and played_at >= p_from and played_at < p_to
      group by lower(btrim(split_part(artist, ', ', 1))) order by count(*) desc limit 50) s), '[]'::jsonb),
    'latest', coalesce((select jsonb_agg(l) from (
      select jsonb_build_object('artist', artist, 'title', title, 'played_at', played_at, 'app', app) l
      from plays where user_id = auth.uid() order by played_at desc limit 10) s), '[]'::jsonb));
$$;
