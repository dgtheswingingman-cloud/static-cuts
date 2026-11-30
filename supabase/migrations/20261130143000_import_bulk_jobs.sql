-- "Approve all" / "dismiss all" on Import review now means ALL: every waiting
-- song that matches the page's artist filter and search, not just the 1,000
-- the page can load. (Owner, 30 Nov: "make approve all actually approve ALL".)
-- The page starts a job; the server works through it in the background, 20
-- songs at a time for up to ~30 seconds a minute (nix_tasks 'import-bulk'),
-- so it keeps going when the page is closed. Approvals go into one undo batch.

create table if not exists public.import_bulk_jobs (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('approve', 'dismiss')),
  ids uuid[] not null,
  total int not null,
  done int not null default 0,
  added int not null default 0,
  skipped int not null default 0,
  failed int not null default 0,
  label text,
  batch_id uuid,
  requested_by uuid,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  cancelled boolean not null default false,
  error text
);
alter table public.import_bulk_jobs enable row level security;
revoke all on public.import_bulk_jobs from anon, authenticated;

-- Let the background job use the same approve/dismiss code as the page.
do $do$
declare
  fn text;
  d text;
  o text := $p$if not is_moderator() then raise exception 'not authorized'; end if;$p$;
  n text := $p$if not (is_moderator() or current_setting('static_cuts.system_job', true) = 'import-bulk') then raise exception 'not authorized'; end if;$p$;
begin
  foreach fn in array array['public.admin_apply_import_suggestions(uuid[],text)', 'public.admin_dismiss_import_suggestions(uuid[])'] loop
    d := pg_get_functiondef(fn::regprocedure);
    if position('import-bulk' in d) = 0 then
      if position(o in d) = 0 then raise exception '% : anchor not found', fn; end if;
      execute replace(d, o, n);
    end if;
  end loop;
end;
$do$;

create or replace function public.sc_import_bulk_ids(p_artist text, p_search text)
returns uuid[]
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(array_agg(s.id order by coalesce((s.extra ->> 'listeners')::numeric, (s.extra ->> 'pageviews')::numeric, -1) desc, s.title), '{}')
  from import_suggestions s join artists a on a.id = s.artist_id
  where s.state = 'open'
    and (nullif(p_artist, '') is null or a.name = p_artist)
    and (nullif(btrim(p_search), '') is null or exists (
      select 1 from unnest(array[s.title, a.name, s.album, s.main_artist_name, s.extra ->> 'featuring', s.extra ->> 'producers']) x
      where x ilike '%' || btrim(p_search) || '%'));
$$;

-- How many "all" means right now (for the button).
create or replace function public.admin_import_bulk_count(p_artist text default null, p_search text default null)
returns int
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  if not is_moderator() then raise exception 'not authorized'; end if;
  return coalesce(array_length(sc_import_bulk_ids(p_artist, p_search), 1), 0);
end $$;

create or replace function public.admin_import_bulk_start(p_kind text, p_artist text default null, p_search text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_ids uuid[]; v_job bigint; v_batch uuid; v_label text;
begin
  if not is_moderator() then raise exception 'not authorized'; end if;
  if p_kind not in ('approve', 'dismiss') then raise exception 'unknown action'; end if;
  if exists (select 1 from import_bulk_jobs where finished_at is null and not cancelled) then
    raise exception 'another "all" is still running';
  end if;
  v_ids := sc_import_bulk_ids(p_artist, p_search);
  if coalesce(array_length(v_ids, 1), 0) = 0 then return jsonb_build_object('total', 0); end if;
  v_label := 'Import review: ' || p_kind || ' all ' || array_length(v_ids, 1)
             || coalesce(' by ' || nullif(p_artist, ''), '') || coalesce(' matching "' || nullif(btrim(p_search), '') || '"', '');
  if p_kind = 'approve' then
    perform set_config('static_cuts.batch_id', '', true);
    v_batch := sc_begin_batch('import', v_label);
  end if;
  insert into import_bulk_jobs (kind, ids, total, label, batch_id, requested_by)
  values (p_kind, v_ids, array_length(v_ids, 1), v_label, v_batch, auth.uid())
  returning id into v_job;
  return jsonb_build_object('id', v_job, 'total', array_length(v_ids, 1));
end $$;

create or replace function public.admin_import_bulk_status()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  if not is_moderator() then raise exception 'not authorized'; end if;
  return (select to_jsonb(j) - 'ids' - 'batch_id' - 'requested_by' from import_bulk_jobs j order by id desc limit 1);
end $$;

create or replace function public.admin_import_bulk_cancel()
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not is_moderator() then raise exception 'not authorized'; end if;
  update import_bulk_jobs set cancelled = true, finished_at = now() where finished_at is null;
end $$;

-- The background step: up to ~30 seconds of 20-song chunks.
create or replace function public.sc_import_bulk_step()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare j import_bulk_jobs; chunk uuid[]; n int; t0 timestamptz := clock_timestamp(); did int := 0;
begin
  select * into j from import_bulk_jobs where finished_at is null and not cancelled order by id limit 1 for update skip locked;
  if not found then return jsonb_build_object('idle', true); end if;
  perform set_config('static_cuts.system_job', 'import-bulk', true);
  while j.done < j.total and clock_timestamp() - t0 < interval '30 seconds' loop
    chunk := j.ids[j.done + 1 : j.done + 20];
    begin
      if j.kind = 'approve' then
        perform set_config('static_cuts.batch_id', coalesce(j.batch_id::text, ''), true);
        n := admin_apply_import_suggestions(chunk, null);
        j.added := j.added + n;
        -- Ones not added were already on the site (or no longer waiting).
        j.skipped := j.skipped + (cardinality(chunk) - n);
      else
        n := admin_dismiss_import_suggestions(chunk);
        j.added := j.added + n;
      end if;
    exception when others then
      j.failed := j.failed + cardinality(chunk);
      j.error := left(sqlerrm, 300);
    end;
    j.done := j.done + cardinality(chunk);
    did := did + cardinality(chunk);
  end loop;
  update import_bulk_jobs set done = j.done, added = j.added, skipped = j.skipped, failed = j.failed, error = j.error,
    finished_at = case when j.done >= j.total then now() end
  where id = j.id;
  perform set_config('static_cuts.system_job', '', true);
  return jsonb_build_object('job', j.id, 'did', did, 'done', j.done, 'total', j.total);
end $$;

revoke execute on function public.sc_import_bulk_ids(text, text), public.sc_import_bulk_step() from public, anon, authenticated;
revoke execute on function public.admin_import_bulk_count(text, text), public.admin_import_bulk_start(text, text, text),
  public.admin_import_bulk_status(), public.admin_import_bulk_cancel() from public, anon;

insert into nix_tasks (name, every, max_every, enabled, steps)
values ('import-bulk', interval '1 minute', interval '1 minute', true, '[{"sql": "public.sc_import_bulk_step()", "name": "step"}]'::jsonb)
on conflict (name) do nothing;
