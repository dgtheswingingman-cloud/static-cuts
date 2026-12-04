-- Songs you play that aren't on the site get added (owner, 4 Dec: "would
-- there be a way for Static Cuts ... automatically add songs?").
-- Already there since 2 Dec: plays of songs missing from an artist's page
-- became import suggestions (source "plays"), once a night, after 3 plays.
-- Now:
--   * one play is enough (a play only counts after half the song or 4
--     minutes), and it runs every 15 minutes instead of nightly
--   * the Spotify job (match-spotify, step 0) searches each one once. Same
--     title with the archive's artist as the main artist on Spotify -> the
--     suggestion is filled in as released with its Spotify link, album and
--     date, ready to approve in one tap on /review/imports. Not on Spotify ->
--     marked as played from a local file (a possible leak) to check first.
--     A person still approves each one; nothing goes on a page by itself.
-- Still counts only, never who played them.

create or replace function public.sc_plays_to_suggestions() returns int
language plpgsql security definer set search_path to 'public' as $$
declare r record; n int := 0; k text; s text;
begin
  for r in
    select artist_id, min(title) title, count(*) plays, count(distinct user_id) people, min(album) album
    from plays
    where track_id is null and artist_id is not null and played_at > now() - interval '60 days'
    group by artist_id, sc_title_key(title)
    limit 500
  loop
    k := sc_title_key(r.title); s := sc_song_key(r.title);
    continue when coalesce(k, '') = '';
    -- Matched since (a song added later), or already known under its song name.
    continue when exists (select 1 from track_title_keys tk where tk.artist_id = r.artist_id and (tk.key = k or (s <> '' and tk.song_key = s)));
    insert into import_suggestions (artist_id, source, title, title_key, status_guess, extra)
    values (r.artist_id, 'plays', r.title, k, 'unconfirmed', jsonb_build_object('plays', r.plays, 'people', r.people, 'played_album', r.album))
    on conflict (artist_id, title_key) do update
      set extra = import_suggestions.extra || jsonb_build_object('plays', excluded.extra -> 'plays', 'people', excluded.extra -> 'people')
      where import_suggestions.source = 'plays' and import_suggestions.state = 'open';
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

-- Next ones for the Spotify job to look up (each only once).
create or replace function public.sc_play_finds_next(p_limit int default 1)
returns table(id uuid, title text, artist text)
language sql stable security definer set search_path to 'public' as $$
  select s.id, s.title, a.name
  from import_suggestions s join artists a on a.id = s.artist_id
  where s.source = 'plays' and s.state = 'open' and not (coalesce(s.extra, '{}'::jsonb) ? 'spotify_checked')
  order by (s.extra ->> 'plays')::int desc nulls last, s.created_at
  limit greatest(1, least(coalesce(p_limit, 1), 10))
$$;
revoke execute on function sc_play_finds_next(int) from public, anon, authenticated;

-- What Spotify said. Returns true when it was found on Spotify.
create or replace function public.sc_play_find_checked(p_id uuid, p_url text, p_album text default null,
  p_release_date date default null, p_featuring text default null) returns boolean
language plpgsql security definer set search_path to 'public' as $$
begin
  if p_url is null or p_url !~ '^https://open\.spotify\.com/track/' then
    update import_suggestions set
      extra = coalesce(extra, '{}'::jsonb) || jsonb_build_object('spotify_checked', now(),
        'notes', 'Played on Spotify from a local file and not found on Spotify: possibly a leak or unreleased song. Check before adding.')
    where id = p_id and source = 'plays' and state = 'open';
    return false;
  end if;
  update import_suggestions set
    url = p_url, status_guess = 'released',
    album = coalesce(album, p_album), release_date = coalesce(release_date, p_release_date),
    extra = coalesce(extra, '{}'::jsonb) || jsonb_build_object('spotify_checked', now(), 'listen_url', p_url)
            || case when p_featuring is not null then jsonb_build_object('featuring', p_featuring) else '{}'::jsonb end
  where id = p_id and source = 'plays' and state = 'open';
  return found;
end $$;
revoke execute on function sc_play_find_checked(uuid, text, text, date, text) from public, anon, authenticated;

select cron.unschedule('plays-to-suggestions');
select cron.schedule('plays-to-suggestions', '7,22,37,52 * * * *', 'select public.sc_plays_to_suggestions()');
