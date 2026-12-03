-- NIX's status check (is this unconfirmed song released, leaked, a copy...)
-- covered launch artists only, and they're all done. Now also every artist
-- someone follows (their own songs, not feature credits): about 9,000 more.
-- Results go through the same Claude check and auto-accept guards.
do $$
declare d text := pg_get_functiondef('public.sc_nix_work_seed()'::regprocedure); n text;
begin
  n := replace(d, $p$  perform sc_nix_focus_launch();$p$,
$p$  insert into nix_work (kind, item_key)
  select 'status', t.id from tracks t
  where t.parent_track_id is null and coalesce(t.release_status, 'unconfirmed') = 'unconfirmed'
    and not coalesce(t.is_featured, false)
    and exists (select 1 from follows f where f.artist_id = t.artist_id)
    and not exists (select 1 from nix_notes n where n.kind = 'status' and n.item_key = t.id)
  on conflict do nothing;

  perform sc_nix_focus_launch();$p$);
  if n = d then raise exception 'patch missed: seed'; end if;
  execute n;
end $$;
select public.sc_nix_work_seed();
