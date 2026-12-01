-- NIX finds songs on Genius that the exact-title check missed. Owner asked
-- 1 Dec: NIX should get NEW info right, not guess. NIX is a small model; it
-- can't know credits, but it can tell which of a few Genius songs is the same
-- song as ours ("Kid Cudi [V2]" = Genius "Kid Cudi", "Song (prod. X)" =
-- "Song"). Once matched, the Genius credits job (genius-credits) fills the
-- empty producers / features / date / album / artwork from that Genius page,
-- as it does for exact matches. Nothing is ever overwritten.
--
-- genius-match (every 3 minutes while NIX is online):
--   - takes main songs Genius was checked for and had no exact match
--     (main artists and followed artists first);
--   - searches Genius; keeps only results by the song's own artist (by
--     Genius artist id or exact name, main or featured);
--   - one result with the same title once tags are removed: matched straight
--     away; several or a looser title: NIX picks one or says none;
--   - NIX's pick must be one of the offered results and share most of the
--     title's words, or it's thrown out.

create table if not exists public.genius_match_tries (
  track_id text primary key references public.tracks (id) on delete cascade,
  tried_at timestamptz not null default now(),
  outcome text not null,            -- 'auto' | 'nix' | 'none' | 'nix-none' | 'taken' | 'pending' (sent to NIX)
  genius_song_id bigint,
  genius_url text,
  note text
);
alter table public.genius_match_tries enable row level security;
create policy "moderators read genius matches" on public.genius_match_tries for select using (is_moderator());

-- Songs to try next.
create or replace function public.sc_genius_match_next(p_secret text, p_limit int default 10)
returns table (track_id text, title text, artist_id text, artist text, genius_artist_id text, status text, notes text)
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if p_secret is null or p_secret <> (select value from sc_private_settings where key = 'cron_secret') then raise exception 'not authorized'; end if;
  return query
  select t.id, t.title, t.artist_id, ar.name, ar.genius_artist_id, t.release_status, left(coalesce(t.notes, ''), 300)
  from tracks t
  join artists ar on ar.id = t.artist_id
  left join sc_artist_weights() w on w.artist_id = t.artist_id
  where t.parent_track_id is null
    and t.genius_checked_at is not null and t.genius_song_id is null
    and not exists (select 1 from genius_match_tries g where g.track_id = t.id
                    and (g.outcome not in ('pending', 'none') or g.tried_at > now() - case g.outcome when 'pending' then interval '1 day' else interval '30 days' end))
    and (t.producers is null or t.featured_artists is null or t.cover_url is null or t.album is null)
  order by exists (select 1 from launch_artists l where l.artist_id = t.artist_id) desc,
           coalesce(w.weight, 0) desc, (t.release_status in ('leaked', 'snippet', 'released')) desc, t.id
  limit greatest(1, least(coalesce(p_limit, 10), 50));
end $$;

-- Results: [{track_id, outcome, genius_song_id?, url?, note?}]. A match sets
-- the song's Genius id and clears genius_checked_at, so genius-credits reads
-- it next (it only fills empty fields).
create or replace function public.sc_genius_match_save(p_secret text, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare x jsonb; v_id bigint; v_artist text; matched int := 0; tried int := 0; v_out text;
begin
  if p_secret is null or p_secret <> (select value from sc_private_settings where key = 'cron_secret') then raise exception 'not authorized'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    v_id := nullif(x ->> 'genius_song_id', '')::bigint;
    v_out := coalesce(x ->> 'outcome', 'none');
    select artist_id into v_artist from tracks where id = x ->> 'track_id';
    continue when v_artist is null;
    -- Another of the artist's songs already has this Genius page: leave it.
    if v_id is not null and exists (select 1 from tracks t where t.artist_id = v_artist and t.genius_song_id = v_id and t.id <> x ->> 'track_id') then
      v_out := 'taken';
    end if;
    insert into genius_match_tries (track_id, outcome, genius_song_id, genius_url, note)
    values (x ->> 'track_id', v_out, v_id, x ->> 'url', left(x ->> 'note', 300))
    on conflict (track_id) do update set outcome = excluded.outcome, genius_song_id = excluded.genius_song_id,
      genius_url = excluded.genius_url, note = excluded.note, tried_at = now();
    tried := tried + 1;
    if v_id is not null and v_out in ('auto', 'nix') then
      update tracks set genius_song_id = v_id, genius_checked_at = null
      where id = x ->> 'track_id' and genius_song_id is null;
      if found then matched := matched + 1; end if;
    end if;
  end loop;
  return jsonb_build_object('tried', tried, 'matched', matched);
end $$;

revoke execute on function public.sc_genius_match_next(text, int), public.sc_genius_match_save(text, jsonb) from public, anon, authenticated;

insert into nix_tasks (name, fn, body, every, max_every, enabled)
values ('genius-match', 'genius-match', '{}', interval '3 minutes', interval '30 minutes', true)
on conflict (name) do nothing;
