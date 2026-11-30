-- When a leaked / unreleased song comes out (found by the Deezer release
-- check), the song already switched to "released" with its date, album and
-- cover, but silently (no history line, no alerts). Owner asked 30 Nov for
-- "leaked songs auto-switch to released" so the archive keeps itself up to
-- date. Now:
--   - a recent release (last 30 days) is written to the song's history
--     ("Came out 28 Nov 2026 on <album> (found on Deezer)"), which sends the
--     usual follower / Discord alerts and shows in the Monday round-up;
--     older matches (reading an artist's back catalogue) stay quiet;
--   - main artists and followed artists have their releases checked daily
--     instead of weekly, so new drops show within a day.

do $do$
declare
  d text := pg_get_functiondef('public.sc_deezer_album_save(text,text,text,jsonb)'::regprocedure);
  a1 text := $p$v_keys jsonb; v_track text;$p$;
  a2 text := $p$    v_track := v_keys ->> v_key;
    if v_track is not null then
$p$;
  a3 text := $p$      if found then v_matched := v_matched + 1; end if;$p$;
  n text := pg_get_functiondef('public.sc_deezer_next(text)'::regprocedure);
  b1 text := $p$a.deezer_listed_at < now() - interval '7 days'$p$;
begin
  if position('v_old' in d) = 0 then
    if position(a1 in d) = 0 or position(a2 in d) = 0 or position(a3 in d) = 0 then raise exception 'sc_deezer_album_save: anchor not found'; end if;
    d := replace(d, a1, a1 || ' v_old text;');
    d := replace(d, a2, a2 || $p$      select release_status into v_old from tracks where id = v_track;
$p$);
    d := replace(d, a3, a3 || $p$
      if found and coalesce(v_old, 'unconfirmed') in ('leaked', 'snippet', 'teased', 'announced', 'rumored')
         and al.release_date >= current_date - 30 then
        insert into track_status_events (track_id, from_status, to_status, source_note)
        values (v_track, v_old, 'released',
                'Came out ' || to_char(al.release_date, 'FMDD Mon YYYY') || coalesce(' on ' || nullif(v_album, ''), '') || ' (found on Deezer).');
      end if;$p$);
    execute d;
  end if;
  if position('launch_artists' in n) = 0 then
    if position(b1 in n) = 0 then raise exception 'sc_deezer_next: anchor not found'; end if;
    execute replace(n, b1, $p$a.deezer_listed_at < now() - case when coalesce(w.weight, 0) > 0 or exists (select 1 from launch_artists l where l.artist_id = a.id) then interval '1 day' else interval '7 days' end$p$);
  end if;
end;
$do$;

-- The Monday round-up names the leaks that came out.
do $do$
declare
  d text := pg_get_functiondef('public.sc_owner_weekly_text()'::regprocedure);
  o text := $p$  select count(*) into waiting from nix_suggestions$p$;
begin
  if position('finally came out' in d) = 0 then
    if position(o in d) = 0 then raise exception 'sc_owner_weekly_text: anchor not found'; end if;
    execute replace(d, o, $p$  if exists (select 1 from track_status_events e where e.created_at > since and e.to_status = 'released'
             and e.from_status in ('leaked', 'snippet', 'teased', 'announced', 'rumored')) then
    msg := msg || ('Leaks that finally came out: ' || (
      select string_agg(x, ', ') from (
        select distinct on (t.id) coalesce(a.name, '?') || ' – ' || t.title x
        from track_status_events e join tracks t on t.id = e.track_id left join artists a on a.id = t.artist_id
        where e.created_at > since and e.to_status = 'released' and e.from_status in ('leaked', 'snippet', 'teased', 'announced', 'rumored')
        limit 8) z) || '.');
  end if;

$p$ || o);
  end if;
end;
$do$;
