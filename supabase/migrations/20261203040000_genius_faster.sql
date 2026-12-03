-- Genius credits, faster with the same allowance (owner, 3 Dec: "over 200
-- [days] is ages and it'll only grow"). Genius has slowed us down before
-- when we went faster, so instead of more calls, fewer wasted ones:
--   1. Each song cost ~2.5 calls (search, then the song) and 28% of searches
--      found nothing. Now, for artists Genius knows, their song list is read
--      once (50 songs a call) and titles matched here: no search, and a song
--      that isn't in a complete list costs nothing.
--   2. Versions that are the same recording (remastered, sped up, slowed,
--      explicit, clean, radio edit, instrumental, mono...) take the main
--      song's credits instead of their own calls.
--   3. The Control room estimate uses the real pace (it assumed 2,160 a day).

-- 1. Artists' Genius song lists (only the job reads these).
create table if not exists genius_artist_lists (
  genius_artist_id bigint primary key,
  listed_at timestamptz not null default now(),
  complete boolean not null default false,
  songs int not null default 0
);
create table if not exists genius_artist_songs (
  genius_artist_id bigint not null,
  song_key text not null,
  song_id bigint not null,
  primary key (genius_artist_id, song_key)
);
alter table genius_artist_lists enable row level security;
alter table genius_artist_songs enable row level security;

-- 2. Same-recording versions.
create or replace function public.sc_same_recording(p_title text) returns boolean
language sql immutable set search_path to 'public' as $$
  select coalesce((sc_version_info(p_title)).version, '') ~* '(remaster|album version|single version|radio (edit|version)|explicit|clean|dirty|sped|slowed|reverb|nightcore|chopped|screwed|\mmono\M|stereo|instrumental|acapella|a cappella|bass boost|8d|\medit\M|extended|bonus track|original mix)'
     and coalesce((sc_version_info(p_title)).version, '') !~* '(remix|\mmix\M|live|acoustic|demo|cover|version \d|\mv\d)';
$$;

create or replace function public.sc_genius_inherit_versions() returns int
language plpgsql security definer set search_path to 'public' as $$
declare n int;
begin
  with x as (
    select v.id, p.producers, p.featured_artists
    from tracks v join tracks p on p.id = v.parent_track_id
    where v.genius_checked_at is null and p.genius_checked_at is not null and sc_same_recording(v.title)
    limit 5000)
  update tracks t set producers = coalesce(t.producers, x.producers),
                      featured_artists = coalesce(t.featured_artists, x.featured_artists),
                      genius_checked_at = now()
  from x where t.id = x.id;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function sc_genius_inherit_versions() from public, anon, authenticated;

insert into nix_tasks (name, fn, body, every, max_every, steps, enabled)
values ('genius-versions', null, '{}', '1 hour', '1 hour', '[{"name": "inherited", "sql": "public.sc_genius_inherit_versions()"}]', true)
on conflict (name) do nothing;

-- The job no longer spends calls on those versions.
do $$
declare d text := pg_get_functiondef('public.sc_genius_credit_next(text, integer)'::regprocedure); n text;
begin
  if position('sc_same_recording' in d) > 0 then return; end if;
  n := replace(d, 'where t.genius_checked_at is null and t.genius_song_id is not null',
                  'where t.genius_checked_at is null and t.genius_song_id is not null and not (t.parent_track_id is not null and sc_same_recording(t.title))');
  n := replace(n, 'where t.artist_id = a.id and t.genius_checked_at is null and t.genius_song_id is null',
                  'where t.artist_id = a.id and t.genius_checked_at is null and t.genius_song_id is null and not (t.parent_track_id is not null and sc_same_recording(t.title))');
  if n = d or (length(n) - length(replace(n, 'sc_same_recording', ''))) / length('sc_same_recording') <> 2 then
    raise exception 'patch missed: credit_next';
  end if;
  execute n;
end $$;

-- 3. The real pace for the estimate.
do $$
declare d text := pg_get_functiondef('public.admin_job_progress()'::regprocedure); n text;
begin
  if position('''per_day''' in d) > 0 then return; end if;
  n := replace(d, $p$'left', count(*) filter (where genius_checked_at is null and (producers is null or featured_artists is null or cover_url is null))$p$,
    $p$'left', count(*) filter (where genius_checked_at is null and (producers is null or featured_artists is null or cover_url is null)),
        'per_day', (select count(*) / 7 from tracks x where x.genius_checked_at > now() - interval '7 days')$p$);
  if n = d then raise exception 'patch missed: job_progress'; end if;
  execute n;
end $$;
