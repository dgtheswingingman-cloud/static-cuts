-- Posts & picks, redesigned around auto-posting (owner, 3 Dec: "posts are
-- now automated, maybe we redesign it with that in mind instead of the
-- manual original"; help wanted should work like the other posts).
--   * The help wanted post goes out by itself (Sundays 18:00) like the
--     others; no separate approval. Any post can be skipped instead.
--   * The calendar says, for each post, when it goes out and what happened
--     on each platform (posted, failed, tries left), so the page can show
--     status rather than download / copy / mark posted.

-- Skipped posts don't go out; help wanted no longer waits for approval.
do $$
declare d text := pg_get_functiondef('public.sc_social_due(text)'::regprocedure); n text;
begin
  n := replace(d, $p$(s.kind <> 'help_wanted' or s.ref ? 'approved_at')$p$, $p$not (s.ref ? 'skipped_at')$p$);
  if n = d then raise exception 'patch missed: social_due'; end if;
  execute n;
end $$;

create or replace function public.admin_social_skip(p_id uuid, p_skip boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if not is_admin() then raise exception 'not authorized'; end if;
  update social_posts set ref = case when p_skip then ref || jsonb_build_object('skipped_at', now()) else ref - 'skipped_at' end
  where id = p_id;
end $$;
revoke execute on function admin_social_skip(uuid, boolean) from public, anon;
grant execute on function admin_social_skip(uuid, boolean) to authenticated;

-- Calendar: each post with its time and what happened on each platform;
-- plus which platforms post by themselves.
create or replace function public.admin_social_calendar(p_month date) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare s date := date_trunc('month', p_month)::date; e date := (date_trunc('month', p_month) + interval '1 month')::date;
begin
  if not is_admin() then raise exception 'not authorized'; end if;
  return jsonb_build_object(
    'today', (now() at time zone 'Europe/London')::date,
    'now', to_char(now() at time zone 'Europe/London', 'HH24:MI'),
    'auto', jsonb_build_object(
      'x', coalesce((select value from sc_private_settings where key = 'social_auto_x'), 'off') = 'on'
           and coalesce((select value::jsonb -> 'x' ->> 'ready' from sc_private_settings where key = 'social_auto_status'), 'false') = 'true',
      'instagram', coalesce((select value from sc_private_settings where key = 'social_auto_instagram'), 'off') = 'on'
           and coalesce((select value::jsonb -> 'instagram' ->> 'ready' from sc_private_settings where key = 'social_auto_status'), 'false') = 'true',
      'tiktok', false),
    'posts', coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object(
        'time', to_char(sc_social_post_time(p.kind), 'HH24:MI'),
        'log', coalesce((select jsonb_object_agg(l.platform, jsonb_build_object('ok', l.ok, 'error', l.error, 'at', l.at, 'fails', l.fails))
                         from (select distinct on (platform) platform, ok, error, at,
                                      count(*) filter (where not ok) over (partition by platform) fails
                               from social_post_log where post_id = p.id order by platform, at desc) l), '{}'::jsonb))
        order by p.post_date) from social_posts p where p.post_date >= s and p.post_date < e), '[]'),
    'aotw', coalesce((select jsonb_agg(jsonb_build_object('week_start', a.week_start, 'title', a.title, 'artist', ar.name, 'cover', a.cover) order by a.week_start)
      from aotw_picks a join artists ar on ar.id = a.artist_id where a.week_start >= s - 6 and a.week_start < e), '[]'));
end $$;
