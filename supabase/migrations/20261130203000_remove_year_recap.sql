-- Owner, 30 Nov: get rid of the "year in leaks" recap entirely (the archive
-- isn't accurate enough for it). Removes its database parts; the page,
-- footer link and sitemap entry go in the same PR.
delete from nix_tasks where name = 'recap';
delete from site_cache where key like 'recap\_%';
drop function if exists public.rpc_recap(int);
drop function if exists public.sc_recap_build(int);
