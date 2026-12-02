-- Phone scrobbling (owner, 2 Dec: "make Static-Cuts an app for phones, then
-- also make it a scrobbler"). The Android app notices what's playing on the
-- phone (Spotify and other players, local files included) and sends each
-- play here, so Static-Cuts has people's real listening without Last.fm.
--
-- The app signs in with a key made for that phone (not the person's login),
-- so it keeps working in the background; only a hash of the key is stored.

create table if not exists public.plays (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  played_at timestamptz not null,
  artist text not null,
  title text not null,
  album text,
  duration_ms int,
  listened_ms int,
  app text,            -- the player it came from (e.g. com.spotify.music)
  device_key_id bigint,
  created_at timestamptz not null default now()
);
create unique index if not exists plays_once on public.plays (user_id, played_at, lower(title));
create index if not exists plays_user_time on public.plays (user_id, played_at desc);
alter table public.plays enable row level security;
drop policy if exists "own plays" on public.plays;
create policy "own plays" on public.plays for select using (user_id = auth.uid());
drop policy if exists "delete own plays" on public.plays;
create policy "delete own plays" on public.plays for delete using (user_id = auth.uid());

create table if not exists public.scrobble_keys (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  key_hash text not null unique,
  label text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
alter table public.scrobble_keys enable row level security;
drop policy if exists "own keys" on public.scrobble_keys;
create policy "own keys" on public.scrobble_keys for select using (user_id = auth.uid());

-- A key for this phone. The key itself is only ever returned here, once.
create or replace function public.rpc_scrobble_key_create(p_label text default null) returns text
language plpgsql security definer set search_path to 'public' as $$
declare k text;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if (select count(*) from scrobble_keys where user_id = auth.uid() and revoked_at is null) >= 10 then
    raise exception 'Too many phones linked. Unlink one in Settings first.';
  end if;
  k := 'scp_' || encode(extensions.gen_random_bytes(24), 'hex');
  insert into scrobble_keys (user_id, key_hash, label)
  values (auth.uid(), encode(sha256(convert_to(k, 'UTF8')), 'hex'), left(coalesce(p_label, 'Phone'), 60));
  return k;
end;
$$;

create or replace function public.rpc_scrobble_key_revoke(p_id bigint) returns void
language sql security definer set search_path to 'public' as $$
  update scrobble_keys set revoked_at = now() where id = p_id and user_id = auth.uid() and revoked_at is null;
$$;

-- The app sends plays in batches: [{played_at, artist, title, album?,
-- duration_ms?, listened_ms?, app?}]. Repeats are ignored, so it can safely
-- send again after a dropped connection.
create or replace function public.rpc_scrobble(p_key text, p_plays jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare kr scrobble_keys%rowtype; n int;
begin
  select * into kr from scrobble_keys
  where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex') and revoked_at is null;
  if kr.id is null then raise exception 'unknown or unlinked phone key'; end if;
  if jsonb_typeof(p_plays) <> 'array' then raise exception 'plays must be a list'; end if;
  insert into plays (user_id, played_at, artist, title, album, duration_ms, listened_ms, app, device_key_id)
  select kr.user_id, (x->>'played_at')::timestamptz, left(btrim(x->>'artist'), 300), left(btrim(x->>'title'), 300),
         nullif(left(btrim(coalesce(x->>'album', '')), 300), ''), nullif(x->>'duration_ms', '')::int,
         nullif(x->>'listened_ms', '')::int, left(x->>'app', 120), kr.id
  from (select x from jsonb_array_elements(p_plays) x limit 500) s
  where coalesce(btrim(x->>'artist'), '') <> '' and coalesce(btrim(x->>'title'), '') <> ''
    and (x->>'played_at')::timestamptz between now() - interval '60 days' and now() + interval '1 day'
  on conflict do nothing;
  get diagnostics n = row_count;
  update scrobble_keys set last_used_at = now() where id = kr.id;
  return jsonb_build_object('saved', n);
end;
$$;

-- Your own plays as a chart, for Unwrapped and Settings: songs and artists
-- by plays between two times.
create or replace function public.rpc_my_play_chart(p_from timestamptz, p_to timestamptz, p_limit int default 1000)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'total', (select count(*) from plays where user_id = auth.uid() and played_at >= p_from and played_at < p_to),
    'tracks', coalesce((select jsonb_agg(t order by (t->>'plays')::int desc) from (
      select jsonb_build_object('artist', min(artist), 'title', min(title), 'plays', count(*)) t
      from plays where user_id = auth.uid() and played_at >= p_from and played_at < p_to
      group by lower(artist), lower(title) order by count(*) desc limit least(p_limit, 2000)) s), '[]'::jsonb),
    'artists', coalesce((select jsonb_agg(a order by (a->>'plays')::int desc) from (
      select jsonb_build_object('name', min(artist), 'plays', count(*)) a
      from plays where user_id = auth.uid() and played_at >= p_from and played_at < p_to
      group by lower(artist) order by count(*) desc limit 50) s), '[]'::jsonb),
    'latest', coalesce((select jsonb_agg(l) from (
      select jsonb_build_object('artist', artist, 'title', title, 'played_at', played_at, 'app', app) l
      from plays where user_id = auth.uid() order by played_at desc limit 10) s), '[]'::jsonb));
$$;

revoke execute on function rpc_scrobble_key_create(text), rpc_scrobble_key_revoke(bigint), rpc_my_play_chart(timestamptz, timestamptz, int) from public, anon;
grant execute on function rpc_scrobble_key_create(text), rpc_scrobble_key_revoke(bigint), rpc_my_play_chart(timestamptz, timestamptz, int) to authenticated;
-- The phone calls this without a login (the key is its login).
grant execute on function rpc_scrobble(text, jsonb) to anon, authenticated;
