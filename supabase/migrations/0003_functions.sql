-- Fixed-window rate limiter. Returns true if the hit is allowed.
create or replace function public.rl_hit(p_key text, p_window_seconds int, p_limit int)
returns boolean language plpgsql security definer set search_path = public as $$
declare ws timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
        c int;
begin
  insert into rate_limits(key, window_start, count) values (p_key, ws, 1)
  on conflict (key, window_start) do update set count = rate_limits.count + 1
  returning count into c;
  return c <= p_limit;
end $$;
revoke all on function public.rl_hit(text, int, int) from public, anon, authenticated;

-- Anonymised client labels: Client A..Z, AA..AZ, ...
create or replace function public.next_client_label(ws uuid) returns text
language plpgsql security definer set search_path = public as $$
declare n int; s text := ''; begin
  select count(*) into n from clients where workspace_id = ws;
  n := n + 1;
  while n > 0 loop s := chr(65 + ((n - 1) % 26)) || s; n := (n - 1) / 26; end loop;
  return 'Client ' || s;
end $$;

-- Allocate next version number atomically (call inside the insert transaction).
create or replace function public.next_quote_version(p_job uuid) returns int
language plpgsql volatile security definer set search_path = public as $$
declare v int;
begin
  perform pg_advisory_xact_lock(hashtext(p_job::text));   -- serialises concurrent drafts per job
  select coalesce(max(version), 0) + 1 into v from quote_versions where job_id = p_job;
  return v;
end $$;
-- Single RPC used by the pipeline to persist a draft atomically.
create or replace function public.create_quote_version(
  p_job uuid, p_parent uuid, p_spec jsonb, p_snapshot jsonb, p_rate_card uuid,
  p_engine text, p_inbound uuid, p_change uuid, p_source event_source, p_user uuid)
returns quote_versions language plpgsql security definer set search_path = public as $$
declare ws uuid; v int; qv quote_versions;
begin
  select workspace_id into ws from jobs where id = p_job;
  v := public.next_quote_version(p_job);
  insert into quote_versions(workspace_id, job_id, version, parent_version_id, spec, snapshot,
    subtotal_sen, tax_sen, total_sen, deposit_required_sen, amount_paid_sen, balance_due_sen,
    rate_card_id, engine_version, inbound_message_id, change_request_id, source, created_by)
  values (ws, p_job, v, p_parent, p_spec, p_snapshot,
    (p_snapshot->'totals'->>'subtotal_sen')::bigint, (p_snapshot->'totals'->>'tax_sen')::bigint,
    (p_snapshot->'totals'->>'total_sen')::bigint, (p_snapshot->'totals'->>'deposit_required_sen')::bigint,
    (p_snapshot->'totals'->>'amount_paid_sen')::bigint, (p_snapshot->'totals'->>'balance_due_sen')::bigint,
    p_rate_card, p_engine, p_inbound, p_change, p_source, p_user)
  returning * into qv;
  update jobs set current_version_id = qv.id, spec = p_spec, status = 'draft_ready' where id = p_job;
  return qv;
end $$;

-- FR-35 hard deletion. Called only by DELETE /api/jobs/:id and DELETE /api/workspaces/:id (owner, after assertMember);
-- the route also removes Storage objects under quotes/{ws}/{job}/ (or every bucket prefix {ws}/ for a workspace).
create or replace function public.delete_job(p_job uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('setia.allow_purge', 'on', true);          -- transaction-local
  delete from quote_acceptances where quote_version_id in (select id from quote_versions where job_id = p_job);
  delete from events            where job_id = p_job;
  delete from inbound_messages  where job_id = p_job;           -- transcripts
  delete from jobs              where id = p_job;               -- cascades versions, approvals, questions, payments, bookings, runs
end $$;
create or replace function public.delete_workspace(p_ws uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('setia.allow_purge', 'on', true);
  delete from workspaces where id = p_ws;                       -- cascades every workspace-scoped table
end $$;

-- SECURITY DEFINER functions are executable by PUBLIC by default: lock every one of them to the secret-key client.
revoke all on function public.next_client_label(uuid)       from public, anon, authenticated;
revoke all on function public.next_quote_version(uuid)      from public, anon, authenticated;
revoke all on function public.create_quote_version(uuid, uuid, jsonb, jsonb, uuid, text, uuid, uuid, event_source, uuid)
  from public, anon, authenticated;
revoke all on function public.delete_job(uuid)              from public, anon, authenticated;
revoke all on function public.delete_workspace(uuid)        from public, anon, authenticated;
