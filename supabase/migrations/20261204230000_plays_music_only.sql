-- Phone scrobbling counts music, not videos (4 Dec, owner: "why are youtube
-- videos showing up?"). Plays from video, browser and social apps are
-- ignored. YouTube Music is a music app and still counts. The app does the
-- same check itself from v0.1.48; this covers older versions.
create or replace function public.sc_play_app_ok(p_app text) returns boolean
language sql immutable as $$
  select coalesce(p_app, '') !~* '^(com\.google\.android\.youtube(\.tv|\.tvkids)?|com\.google\.android\.apps\.youtube\.(kids|creator)|com\.android\.chrome|com\.chrome\..*|org\.mozilla\..*|com\.sec\.android\.app\.sbrowser|com\.microsoft\.emmx|com\.opera\..*|com\.brave\.browser|com\.duckduckgo\..*|com\.netflix\..*|tv\.twitch\..*|com\.zhiliaoapp\.musically|com\.ss\.android\.ugc\..*|com\.instagram\..*|com\.facebook\..*|com\.twitter\.android|com\.reddit\.frontpage|com\.snapchat\.android|com\.discord|com\.amazon\.avod\..*|com\.disney\..*|com\.google\.android\.apps\.photos|com\.google\.android\.videos|com\.whatsapp)$'
$$;

do $$
declare d text := pg_get_functiondef('public.rpc_scrobble(text,jsonb)'::regprocedure); n text;
begin
  if position('sc_play_app_ok' in d) > 0 then return; end if;
  n := replace(d, $p$    where coalesce(btrim(x->>'artist'), '') <> ''$p$, $p$    where coalesce(btrim(x->>'artist'), '') <> '' and sc_play_app_ok(x->>'app')$p$);
  if n = d then raise exception 'patch missed: rpc_scrobble'; end if;
  execute n;
end $$;

-- The video plays already logged.
delete from plays where not sc_play_app_ok(app);
