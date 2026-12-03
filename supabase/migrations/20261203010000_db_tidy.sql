-- Supabase's speed and security checks, tidied (owner, 3 Dec: "fix them all").

-- 1. Rating and completion summaries without "security definer" views.
-- Ratings stay private (who rated what), so the per-song totals are kept in
-- their own table by a trigger, readable by everyone; the views read that.
create table if not exists track_rating_totals (
  track_id text primary key references tracks(id) on delete cascade,
  total bigint not null default 0,
  n bigint not null default 0
);
alter table track_rating_totals enable row level security;
drop policy if exists "rating totals are public" on track_rating_totals;
create policy "rating totals are public" on track_rating_totals for select using (true);
grant select on track_rating_totals to anon, authenticated;

create or replace function public.sc_rating_totals_sync() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    update track_rating_totals set total = total - old.value, n = n - 1 where track_id = old.track_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    insert into track_rating_totals (track_id, total, n) values (new.track_id, new.value, 1)
    on conflict (track_id) do update set total = track_rating_totals.total + excluded.total, n = track_rating_totals.n + 1;
  end if;
  return null;
end;
$$;
drop trigger if exists ratings_totals on ratings;
create trigger ratings_totals after insert or update of value, track_id or delete on ratings
  for each row execute function sc_rating_totals_sync();
-- Fresh from what's there now.
delete from track_rating_totals;
insert into track_rating_totals (track_id, total, n)
select track_id, sum(value), count(*) from ratings r where exists (select 1 from tracks t where t.id = r.track_id) group by track_id;

create or replace view public.track_rating_stats with (security_invoker = true) as
  select r.track_id, t.artist_id, round(r.total::numeric / r.n, 2) as avg_rating, r.n as rating_count
  from track_rating_totals r join tracks t on t.id = r.track_id
  where r.n > 0;
create or replace view public.artist_rating_stats with (security_invoker = true) as
  select t.artist_id, sum(r.total)::numeric / sum(r.n) as avg_rating, sum(r.n)::bigint as rating_count
  from track_rating_totals r join tracks t on t.id = r.track_id
  where r.n > 0
  group by t.artist_id;

-- Completion (people who show it): counted by a function that may read
-- follows and collections, for that one person.
create or replace function public.sc_completion(p_user uuid)
returns table (total_tracks bigint, collected_tracks bigint, followed_artists bigint)
language sql stable security definer set search_path to 'public' as $$
  select (select count(*) from tracks t join follows f on f.artist_id = t.artist_id and f.user_id = p_user),
         (select count(*) from track_ownership o join tracks t on t.id = o.track_id
            join follows f on f.artist_id = t.artist_id and f.user_id = p_user where o.user_id = p_user),
         (select count(*) from follows f where f.user_id = p_user)
  where exists (select 1 from profiles p where p.id = p_user and p.show_completion_pct);
$$;
create or replace view public.user_completion_stats with (security_invoker = true) as
  select p.id as user_id, c.total_tracks, c.collected_tracks, c.followed_artists
  from profiles p cross join lateral sc_completion(p.id) c
  where p.show_completion_pct = true;
revoke insert, update, delete, truncate on track_rating_stats, artist_rating_stats, user_completion_stats from anon, authenticated;

-- 2. Indexes for links between tables that had none.
create index if not exists album_edition_candidates_artist_idx on album_edition_candidates (artist_id);
create index if not exists album_suggestions_artist_idx on album_suggestions (artist_id);
create index if not exists album_track_overrides_track_idx on album_track_overrides (track_id);
create index if not exists artist_mixup_flags_other_idx on artist_mixup_flags (other_artist_id);
create index if not exists contributor_rewards_user_idx on contributor_rewards (user_id);
create index if not exists discord_daily_sent_post_idx on discord_daily_sent (post_id);
create index if not exists social_posts_track_idx on social_posts (track_id);

-- 3. Primary keys for the two tables without one.
alter table spotify_liked_imports add column if not exists id bigint generated always as identity primary key;
alter table spotify_user_calls add column if not exists id bigint generated always as identity primary key;

-- 4. Song lists: one read policy each (the write ones also covered reading).
do $$
declare t text; using_ text; check_ text;
begin
  foreach t in array array['song_lists', 'song_list_items', 'song_list_follows'] loop
    select qual, with_check into using_, check_ from pg_policies where tablename = t and policyname = t || '_write';
    continue when using_ is null;
    execute format('drop policy %I on %I', t || '_write', t);
    execute format('create policy %I on %I for insert to authenticated with check (%s)', t || '_insert', t, check_);
    execute format('create policy %I on %I for update to authenticated using (%s) with check (%s)', t || '_update', t, using_, check_);
    execute format('create policy %I on %I for delete to authenticated using (%s)', t || '_delete', t, using_);
  end loop;
end $$;

-- Left as they are: 25 small helper functions without a fixed search path
-- (they aren't security definer, so it's harmless, and fixing it stops the
-- database inlining them, which would slow matching), the unused indexes
-- (they back links between tables, e.g. deleting an account quickly), and
-- pg_prewarm in public (an extension: moving it isn't worth the risk).
