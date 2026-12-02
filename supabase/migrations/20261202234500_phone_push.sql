-- Instant phone notifications for the Android app (owner, 2 Dec), through
-- Firebase Cloud Messaging. The app registers its push token with its phone
-- key (scrobble function, action "push_token") when "Phone notifications" is
-- on; send-push (every 2 minutes) now also sends each new notification to
-- those tokens, alongside the existing web push. The Firebase service
-- account is the FCM_SERVICE_ACCOUNT edge function secret.

create table if not exists phone_push_tokens (
  token text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  key_id bigint references scrobble_keys(id) on delete cascade,
  updated_at timestamptz not null default now(),
  failed_at timestamptz
);
create index if not exists phone_push_tokens_user_idx on phone_push_tokens (user_id) where failed_at is null;
alter table phone_push_tokens enable row level security;

-- Register (or, with p_on false, remove) this phone's push token.
create or replace function public.rpc_phone_push_token(p_key text, p_token text, p_on boolean default true)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare kr scrobble_keys%rowtype;
begin
  select * into kr from scrobble_keys
  where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex') and revoked_at is null;
  if kr.id is null then raise exception 'unknown or unlinked phone key'; end if;
  if coalesce(p_token, '') = '' or length(p_token) > 4096 then raise exception 'no push token'; end if;
  if p_on then
    insert into phone_push_tokens (token, user_id, key_id) values (p_token, kr.user_id, kr.id)
    on conflict (token) do update set user_id = excluded.user_id, key_id = excluded.key_id, updated_at = now(), failed_at = null;
  else
    delete from phone_push_tokens where token = p_token;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;
revoke execute on function rpc_phone_push_token(text, text, boolean) from public, anon, authenticated;
grant execute on function rpc_phone_push_token(text, text, boolean) to service_role;

create or replace function public.sc_push_next(p_secret text, p_limit integer default 50)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v jsonb;
begin
  if p_secret is null or p_secret <> (select value from sc_private_settings where key = 'cron_secret') then
    raise exception 'not authorized';
  end if;
  with picked as (
    select n.id from notifications n
    where n.pushed_at is null and n.kind <> 'admin' and n.created_at > now() - interval '1 day'
      and (exists (select 1 from push_subscriptions s where s.user_id = n.user_id and s.failed_at is null)
           or (n.kind <> 'nix' and exists (select 1 from phone_push_tokens t where t.user_id = n.user_id and t.failed_at is null)))
    order by n.created_at limit greatest(1, least(coalesce(p_limit, 50), 200))
  ),
  marked as (
    update notifications n set pushed_at = now() from picked where n.id = picked.id
    returning n.id, n.user_id, n.kind, n.title, n.body, n.link
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'body', m.body, 'link', m.link,
           'subs', (select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
                    from push_subscriptions s where s.user_id = m.user_id and s.failed_at is null),
           -- The Android app (not NIX's weekly report).
           'tokens', case when m.kind <> 'nix' then (select jsonb_agg(t.token) from phone_push_tokens t
                    where t.user_id = m.user_id and t.failed_at is null) end)), '[]'::jsonb)
  into v from marked m;
  update notifications set pushed_at = now() where pushed_at is null and created_at <= now() - interval '1 day';
  return v;
end;
$$;

create or replace function public.sc_phone_push_failed(p_secret text, p_tokens text[])
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if p_secret is null or p_secret <> (select value from sc_private_settings where key = 'cron_secret') then
    raise exception 'not authorized';
  end if;
  update phone_push_tokens set failed_at = now() where token = any(p_tokens);
end;
$$;
revoke execute on function sc_phone_push_failed(text, text[]) from public, anon, authenticated;
