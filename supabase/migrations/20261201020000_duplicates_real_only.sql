-- Duplicates page: only real candidates. 15,700 of the ~15,900 groups were
-- different artists who happen to have a song with the same name ("Into
-- You": Ariana Grande / Stevie Wonder), because the artist-pair check
-- ("share 5+ titles") is loose for big catalogues. Owner asked 1 Dec.
-- A different-artist group now only shows when there's real evidence it's
-- the same song: same ISRC / Spotify / Deezer link, one artist credited on
-- the other's song (appearances or featured artists), or someone reported
-- it as the same. Same-artist groups show as before. Nothing is deleted;
-- hidden groups come back as soon as evidence appears.

create or replace function public.sc_dup_cross_evidence(p_ids text[]) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from tracks a join tracks b on a.id < b.id
    where a.id = any (p_ids) and b.id = any (p_ids) and a.artist_id is distinct from b.artist_id
      and ( (a.isrc is not null and a.isrc = b.isrc)
         or (a.spotify_url is not null and a.spotify_url = b.spotify_url)
         or (a.deezer_url is not null and a.deezer_url = b.deezer_url)
         or exists (select 1 from track_appearances ap where (ap.track_id = a.id and ap.artist_id = b.artist_id) or (ap.track_id = b.id and ap.artist_id = a.artist_id))
         or exists (select 1 from artists x where x.id = b.artist_id and coalesce(a.featured_artists::text, '') ilike '%' || x.name || '%')
         or exists (select 1 from artists x where x.id = a.artist_id and coalesce(b.featured_artists::text, '') ilike '%' || x.name || '%')));
$$;

-- Worked out after each hourly refresh (it takes ~10s for all groups), so
-- the page stays fast.
create table if not exists public.duplicate_evidence (
  group_id text primary key,
  ids text[] not null,
  ok boolean not null,
  checked_at timestamptz not null default now()
);
alter table public.duplicate_evidence enable row level security;

create or replace function public.sc_dup_mark_evidence() returns integer
language plpgsql security definer set search_path to 'public' set statement_timeout to '100s' as $$
declare n int;
begin
  delete from duplicate_evidence e where not exists (select 1 from duplicate_candidates d where d.group_id = e.group_id);
  insert into duplicate_evidence (group_id, ids, ok, checked_at)
  select d.group_id, d.ids, sc_dup_cross_evidence(d.ids), now()
  from duplicate_candidates d
  where cardinality(d.artists) > 1 and cardinality(d.ids) > 1
    and not exists (select 1 from duplicate_evidence e where e.group_id = d.group_id and e.ids = d.ids and e.checked_at > now() - interval '1 day')
  on conflict (group_id) do update set ids = excluded.ids, ok = excluded.ok, checked_at = excluded.checked_at;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.sc_dup_mark_evidence(), public.sc_dup_cross_evidence(text[]) from public, anon, authenticated;

update nix_tasks set steps = steps || '[{"sql": "public.sc_dup_mark_evidence()", "name": "evidence"}]'::jsonb
where name = 'duplicates' and steps::text not like '%sc_dup_mark_evidence%';

select public.sc_dup_mark_evidence();

do $do$
declare d text := pg_get_functiondef('public.find_duplicate_groups(text,integer,integer)'::regprocedure);
  o text := $p$      and not exists (select 1 from duplicate_dismissals dd where dd.group_id = d.group_id)$p$;
  n text := $p$      and not exists (select 1 from duplicate_dismissals dd where dd.group_id = d.group_id)
      and (cardinality(d.artists) = 1
           or exists (select 1 from duplicate_evidence e where e.group_id = d.group_id and e.ok)
           or exists (select 1 from duplicate_reports r where r.group_id = d.group_id and r.verdict = 'same'))$p$;
begin
  if position('duplicate_evidence' in d) > 0 then return; end if;
  if position(o in d) = 0 then raise exception 'find_duplicate_groups: anchor not found'; end if;
  execute replace(d, o, n);
end $do$;
