-- "Lil Peep & Lil Tracy": also try the first name before " & " / " x " /
-- "feat." when matching a play's artist; sc_match_song uses the same.
create or replace function public.sc_play_artist(p_artist text) returns text
language sql stable security definer set search_path to 'public' as $$
  select coalesce(sc_find_artist(p_artist),
                  sc_find_artist(btrim(split_part(p_artist, ', ', 1))),
                  sc_find_artist(btrim((regexp_split_to_array(p_artist, '\s+(?:&|x|X|feat\.?|ft\.?|with)\s+'))[1])));
$$;
create or replace function public.sc_match_song(p_artist text, p_title text) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare a text; k text := sc_title_key(p_title); s text := sc_song_key(p_title); t text;
begin
  if coalesce(k, '') = '' then return null; end if;
  a := sc_play_artist(p_artist);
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
update plays p set artist_id = sc_play_artist(p.artist) where p.artist_id is null;
update plays p set track_id = sc_match_song(p.artist, p.title) where p.track_id is null and p.artist_id is not null;
