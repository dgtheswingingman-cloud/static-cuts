-- A remixer isn't a featured artist: "Through the Night - ExaMelodica Remix"
-- or "Arms Around You (Skrillex Remix 4)" no longer gets the remixer
-- suggested as a feature from the title. The one open suggestion like that
-- is dismissed.
do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.sc_nix_suggest_save(text,text,text,jsonb,text)'::regprocedure);
  n := replace(d,
    $a$    if nullif(t.featured_artists, '') is null and val is not null and length(val) <= 200 and lower(val) not in ('null', 'none') then
      insert into nix_suggestions (kind, track_id, field, current_value, suggested, note, model, confidence)
      values ('titles', t.id, 'featured_artists',$a$,
    $a$    if nullif(t.featured_artists, '') is null and val is not null and length(val) <= 200 and lower(val) not in ('null', 'none')
       and not exists (select 1 from unnest(array[' remix', ' mix', ' edit', ' flip', ' bootleg', ' rework', ' version', ' cover', ' vip']) sfx
                       where position(lower(val) || sfx in lower(t.title)) > 0) then
      insert into nix_suggestions (kind, track_id, field, current_value, suggested, note, model, confidence)
      values ('titles', t.id, 'featured_artists',$a$);
  if n = d then raise exception 'anchor not found'; end if;
  execute n;
end $m$;

update nix_suggestions set state = 'rejected', decided_at = now()
where state = 'open' and id in (22247, 342);
