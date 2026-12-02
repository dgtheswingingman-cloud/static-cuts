-- The Static-Cuts Android app's extras (owner, 2 Dec: "All of them sound
-- good"). All are reached with the phone's key (scrobble_keys), through the
-- scrobble edge function, so the app needs no separate login:
--   * rpc_phone_lookup: what's playing, in the archive (status, year,
--     other versions), for the "now playing" notification
--   * rpc_phone_feed: new notifications since the phone last looked (for real
--     phone notifications) and your top songs this week (for the widget)
--   * rpc_link_lookup: a shared Spotify / Deezer / Apple Music / other link
--     to its song in the archive (Share to Static-Cuts)

create or replace function public.sc_phone_user(p_key text) returns uuid
language sql stable security definer set search_path to 'public' as $$
  select user_id from scrobble_keys
  where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex') and revoked_at is null;
$$;
revoke execute on function sc_phone_user(text) from public, anon, authenticated;

-- One song by artist and title (as a music app reports it) to the archive.
create or replace function public.sc_match_song(p_artist text, p_title text) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare a text; k text := sc_title_key(p_title); s text := sc_song_key(p_title); t text;
begin
  if coalesce(k, '') = '' then return null; end if;
  -- "LUCKI, F1LTHY": the whole name first, then the main artist.
  a := coalesce(sc_find_artist(p_artist), sc_find_artist(btrim(split_part(p_artist, ', ', 1))));
  if a is null then return null; end if;
  select tk.track_id into t from track_title_keys tk where tk.artist_id = a and tk.key = k order by tk.is_main desc limit 1;
  if t is null and coalesce(s, '') <> '' then
    select tk.track_id into t from track_title_keys tk where tk.artist_id = a and tk.song_key = s order by tk.is_main desc limit 1;
  end if;
  if t is null then
    select tk.track_id into t from track_title_keys tk
    where tk.is_main and tk.key = k
      and exists (select 1 from track_appearances ap where ap.track_id = tk.track_id and ap.artist_id = a) limit 1;
  end if;
  return t;
end;
$$;
revoke execute on function sc_match_song(text, text) from public, anon, authenticated;

-- A song's card for the phone: title, artist, status, year, other versions.
create or replace function public.sc_song_card(p_track text) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'track_id', t.id, 'title', t.title, 'artist', a.name, 'artist_id', t.artist_id,
    'status', coalesce(t.release_status, case when t.is_official then 'released' else 'unconfirmed' end),
    'year', extract(year from coalesce(t.leak_date, t.release_date))::int,
    'album', t.album, 'cover_url', t.cover_url,
    'versions', (select count(*) from tracks v where v.id <> t.id
                 and (v.parent_track_id = coalesce(t.parent_track_id, t.id) or v.id = t.parent_track_id)))
  from tracks t left join artists a on a.id = t.artist_id
  where t.id = p_track;
$$;
revoke execute on function sc_song_card(text) from public, anon, authenticated;

create or replace function public.rpc_phone_lookup(p_key text, p_artist text, p_title text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare t text;
begin
  if sc_phone_user(p_key) is null then raise exception 'unknown or unlinked phone key'; end if;
  t := sc_match_song(left(p_artist, 300), left(p_title, 300));
  return case when t is null then jsonb_build_object('found', false) else sc_song_card(t) || jsonb_build_object('found', true) end;
end;
$$;

create or replace function public.rpc_phone_feed(p_key text, p_since timestamptz) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare u uuid := sc_phone_user(p_key);
begin
  if u is null then raise exception 'unknown or unlinked phone key'; end if;
  return jsonb_build_object(
    'now', now(),
    -- New and unread (not the site-health and NIX alerts for admins), from the last two days at most (a phone switched off
    -- for a week doesn't get a pile of old ones).
    'notifications', coalesce((select jsonb_agg(n order by n->>'created_at') from (
      select jsonb_build_object('id', id, 'kind', kind, 'title', title, 'body', body, 'link', link, 'created_at', created_at) n
      from notifications
      where user_id = u and read_at is null and kind not in ('admin', 'nix')
        and created_at > greatest(coalesce(p_since, now() - interval '1 hour'), now() - interval '2 days')
      order by created_at desc limit 10) s), '[]'::jsonb),
    'unread', (select count(*) from notifications where user_id = u and read_at is null and kind not in ('admin', 'nix')),
    -- This week's top songs, for the home screen widget.
    'week', (select count(*) from plays where user_id = u and played_at > now() - interval '7 days'),
    'top', coalesce((select jsonb_agg(x order by (x->>'plays')::int desc) from (
      select jsonb_build_object('artist', min(btrim(split_part(artist, ', ', 1))), 'title', min(title), 'plays', count(*)) x
      from plays where user_id = u and played_at > now() - interval '7 days'
      group by lower(artist), lower(title) order by count(*) desc, max(played_at) desc limit 5) s), '[]'::jsonb));
end;
$$;

revoke execute on function rpc_phone_lookup(text, text, text), rpc_phone_feed(text, timestamptz) from public, anon, authenticated;
grant execute on function rpc_phone_lookup(text, text, text), rpc_phone_feed(text, timestamptz) to service_role;

-- A shared link to its song: a Spotify, Deezer or Apple Music link the
-- archive already has, or (when the link-lookup function has read the
-- link's title) artist and title matched like a play. Public: songs only.
create or replace function public.rpc_link_lookup(p_url text, p_artist text default null, p_title text default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare sid text := substring(p_url, 'track/([A-Za-z0-9]{22})'); t text; u text := btrim(coalesce(p_url, ''));
begin
  if sid is not null then
    select id into t from tracks where spotify_url is not null and substring(spotify_url, 'track/([A-Za-z0-9]{22})') = sid
    order by parent_track_id is not null, id limit 1;
  end if;
  if t is null and u ~* '^https?://(www\.)?deezer\.com/' then
    select id into t from tracks where deezer_url = u limit 1;
  end if;
  if t is null and coalesce(p_title, '') <> '' and coalesce(p_artist, '') <> '' then
    t := sc_match_song(left(p_artist, 300), left(p_title, 300));
  end if;
  return case when t is null then null else sc_song_card(t) end;
end;
$$;
revoke execute on function rpc_link_lookup(text, text, text) from public;
grant execute on function rpc_link_lookup(text, text, text) to anon, authenticated;
