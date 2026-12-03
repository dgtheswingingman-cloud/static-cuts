-- How many songs by an artist (by Genius ID) still need a Genius check, for
-- the genius-credits job. Its own count through the API was ambiguous
-- (tracks link to artists more than one way), so the song lists were never
-- read (3 Dec).
create or replace function public.sc_genius_waiting(p_secret text, p_gid text) returns int
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if p_secret is null or p_secret <> (select value from sc_private_settings where key = 'cron_secret') then raise exception 'not authorized'; end if;
  return (select count(*) from tracks t where t.artist_id in (select id from artists where genius_artist_id = p_gid) and t.genius_checked_at is null);
end $$;
revoke execute on function sc_genius_waiting(text, text) from public, anon, authenticated;
grant execute on function sc_genius_waiting(text, text) to service_role;
