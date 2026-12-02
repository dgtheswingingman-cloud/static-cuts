-- Plays from the phone app, put to use (owner, 2 Dec: "Let's do them all"):
--   * each play is matched to its song (plays.track_id) when it arrives
--   * "Add leaks I play to my collection" (profiles.collect_from_plays, off
--     by default): a matched song that isn't officially released is ticked
--     off as collected; you only play a leak if you have the file
--   * release alerts: a song you've played 3+ times in the last 90 days that
--     becomes released tells you (profiles.notify_played_released, on by
--     default), through the existing status notification
--   * missing songs: songs people play by an artist the archive has, but
--     that aren't in it, become import suggestions (source "plays") once
--     played 3+ times, for review like any other import. Counts only, never
--     who played them.

alter table plays add column if not exists track_id text, add column if not exists artist_id text;
create index if not exists plays_track_idx on plays (track_id, user_id) where track_id is not null;
create index if not exists plays_missing_idx on plays (artist_id, created_at) where track_id is null and artist_id is not null;

alter table profiles add column if not exists collect_from_plays boolean not null default false,
  add column if not exists notify_played_released boolean not null default true;
grant update (collect_from_plays, notify_played_released) on profiles to authenticated;

create or replace function public.sc_play_artist(p_artist text) returns text
language sql stable security definer set search_path to 'public' as $$
  select coalesce(sc_find_artist(p_artist), sc_find_artist(btrim(split_part(p_artist, ', ', 1))));
$$;
revoke execute on function sc_play_artist(text) from public, anon, authenticated;

create or replace function public.rpc_scrobble(p_key text, p_plays jsonb)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare kr scrobble_keys%rowtype; n int; ids bigint[];
begin
  select * into kr from scrobble_keys
  where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex') and revoked_at is null;
  if kr.id is null then raise exception 'unknown or unlinked phone key'; end if;
  if jsonb_typeof(p_plays) <> 'array' then raise exception 'plays must be a list'; end if;
  with ins as (
    insert into plays (user_id, played_at, artist, title, album, duration_ms, listened_ms, app, device_key_id)
    select kr.user_id, (x->>'played_at')::timestamptz, left(btrim(x->>'artist'), 300), left(btrim(x->>'title'), 300),
           nullif(left(btrim(coalesce(x->>'album', '')), 300), ''), nullif(x->>'duration_ms', '')::int,
           nullif(x->>'listened_ms', '')::int, left(x->>'app', 120), kr.id
    from (select x from jsonb_array_elements(p_plays) x limit 500) s
    where coalesce(btrim(x->>'artist'), '') <> '' and coalesce(btrim(x->>'title'), '') <> ''
      and (x->>'played_at')::timestamptz between now() - interval '60 days' and now() + interval '1 day'
    on conflict do nothing
    returning id)
  select array_agg(id) into ids from ins;
  n := coalesce(array_length(ids, 1), 0);
  if n > 0 then
    -- Which song each play is (and its artist, for songs the archive is missing).
    update plays p set artist_id = sc_play_artist(p.artist) where p.id = any(ids);
    update plays p set track_id = sc_match_song(p.artist, p.title) where p.id = any(ids) and p.artist_id is not null;
    if (select collect_from_plays from profiles where id = kr.user_id) then
      insert into track_ownership (user_id, track_id)
      select distinct kr.user_id, p.track_id from plays p join tracks t on t.id = p.track_id
      where p.id = any(ids) and coalesce(t.release_status, 'unconfirmed') <> 'released' and not coalesce(t.is_official, false)
      on conflict do nothing;
    end if;
  end if;
  update scrobble_keys set last_used_at = now() where id = kr.id;
  return jsonb_build_object('saved', n);
end;
$$;

-- Status notifications, now also for people who play the song a lot.
create or replace function public.sc_notify_status_change() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  t record;
begin
  if new.to_status is not distinct from new.from_status then return null; end if;
  select tr.id, tr.title, tr.parent_track_id, a.name artist into t from tracks tr join artists a on a.id = tr.artist_id where tr.id = new.track_id;
  if t.id is null then return null; end if;
  insert into notifications (user_id, kind, title, body, link, track_id, dedupe_key)
  select u.user_id, 'status',
         t.artist || ' · ' || t.title || ' is now ' || new.to_status,
         case when new.from_status is not null then 'Was ' || new.from_status || '.' end,
         '/song/' || t.id, t.id, 'status:' || t.id || ':' || new.to_status
  from (
    select user_id from radar_watches where track_id = t.id
    union
    select o.user_id from track_ownership o join profiles p on p.id = o.user_id
    where o.track_id = t.id and p.notify_collected and coalesce(new.from_status, 'unconfirmed') <> 'unconfirmed'
    union
    -- Played it 3+ times in the last 90 days (any version of it), and it's out.
    select pl.user_id from plays pl join profiles p on p.id = pl.user_id
    where new.to_status = 'released' and p.notify_played_released
      and pl.played_at > now() - interval '90 days'
      and pl.track_id in (select t.id union select v.id from tracks v where v.parent_track_id = coalesce(t.parent_track_id, t.id)
                          union select coalesce(t.parent_track_id, t.id))
    group by pl.user_id having count(*) >= 3
  ) u
  where u.user_id is distinct from new.created_by
  on conflict do nothing;
  return null;
end;
$$;

-- Songs people play that the archive is missing, as import suggestions.
create or replace function public.sc_plays_to_suggestions() returns int
language plpgsql security definer set search_path to 'public' as $$
declare r record; n int := 0; k text; s text;
begin
  for r in
    select artist_id, min(title) title, count(*) plays, count(distinct user_id) people
    from plays
    where track_id is null and artist_id is not null and played_at > now() - interval '60 days'
    group by artist_id, sc_title_key(title)
    having count(*) >= 3
    limit 500
  loop
    k := sc_title_key(r.title); s := sc_song_key(r.title);
    continue when coalesce(k, '') = '';
    -- Matched since (a song added later), or already known under its song name.
    continue when exists (select 1 from track_title_keys tk where tk.artist_id = r.artist_id and (tk.key = k or (s <> '' and tk.song_key = s)));
    insert into import_suggestions (artist_id, source, title, title_key, status_guess, extra)
    values (r.artist_id, 'plays', r.title, k, 'unconfirmed', jsonb_build_object('plays', r.plays, 'people', r.people))
    on conflict (artist_id, title_key) do nothing;
    if found then n := n + 1; end if;
  end loop;
  -- Plays of songs added since: matched now.
  update plays p set track_id = sc_match_song(p.artist, p.title)
  where p.track_id is null and p.artist_id is not null and p.played_at > now() - interval '60 days'
    and sc_match_song(p.artist, p.title) is not null;
  return n;
end;
$$;
revoke execute on function sc_plays_to_suggestions() from public, anon, authenticated;

-- Plays saved before matching existed.
update plays p set artist_id = sc_play_artist(p.artist) where p.artist_id is null;
update plays p set track_id = sc_match_song(p.artist, p.title) where p.track_id is null and p.artist_id is not null;

select cron.schedule('plays-to-suggestions', '23 3 * * *', 'select public.sc_plays_to_suggestions()');
