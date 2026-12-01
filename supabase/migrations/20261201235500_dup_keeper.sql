-- Which copy of a duplicate group to keep when merging (used for the
-- 1 Dec clear-up of 443 NIX + Claude agreed duplicates): the main artist's
-- copy (its title or album credits another member's artist as "feat."),
-- then one with a real release (released + album), then the bigger artist.
-- The other copies' artists get the kept song as an appearance, so it still
-- shows on their pages.
create or replace function public.sc_dup_keeper(p_ids text[]) returns text language sql stable set search_path to 'public' as $$
  select t.id from tracks t left join artists a on a.id = t.artist_id
  where t.id = any(p_ids)
  order by
    exists (select 1 from tracks o join artists oa on oa.id = o.artist_id where o.id = any(p_ids) and o.id <> t.id
            and (t.title || ' ' || coalesce(t.album,'')) ~* ('(feat|ft|with)\.?\s[^)\]]*' || regexp_replace(oa.name, '([\.\$\(\)\[\]\*\+\?\^\|\\])', '\\\1', 'g'))) desc,
    ((t.title || ' ' || coalesce(t.album,'')) ~* ('(feat|ft|with)\.?\s[^)\]]*' || regexp_replace(coalesce(a.name,'#'), '([\.\$\(\)\[\]\*\+\?\^\|\\])', '\\\1', 'g'))) asc,
    (t.release_status = 'released' and t.album is not null) desc,
    coalesce(a.deezer_fans, 0) desc,
    (t.genius_song_id is not null) desc, t.created_at nulls last, t.id
  limit 1
$$;
revoke execute on function public.sc_dup_keeper(text[]) from public, anon, authenticated;
