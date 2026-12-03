-- The phone app's tables: policies that check who you are once per query
-- (not once per row), and indexes for their links (Supabase's speed check).
alter policy "own plays" on plays using (user_id = (select auth.uid()));
alter policy "delete own plays" on plays using (user_id = (select auth.uid()));
alter policy "own keys" on scrobble_keys using (user_id = (select auth.uid()));
create index if not exists scrobble_keys_user_idx on scrobble_keys (user_id);
create index if not exists phone_push_tokens_key_idx on phone_push_tokens (key_id);
