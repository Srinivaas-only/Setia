-- Helpers live in a non-exposed `private` schema, are SECURITY DEFINER with an empty search_path
-- (fully-qualified names), and wrap auth.uid() in a sub-select so it is evaluated once per statement.
create schema if not exists private;
grant usage on schema private to authenticated;

create or replace function private.my_workspace_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.workspace_id from public.memberships m where m.user_id = (select auth.uid());
$$;

create or replace function private.has_role(ws uuid, roles public.member_role[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships m
                 where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.role = any(roles));
$$;
grant execute on function private.my_workspace_ids() to authenticated;
grant execute on function private.has_role(uuid, public.member_role[]) to authenticated;

alter table workspaces enable row level security;
create policy workspaces_select on workspaces for select to authenticated
  using (id in (select private.my_workspace_ids()));
create policy workspaces_update on workspaces for update to authenticated
  using (private.has_role(id, '{owner}')) with check (private.has_role(id, '{owner}'));

alter table memberships enable row level security;
create policy memberships_select on memberships for select to authenticated
  using (user_id = (select auth.uid()) or workspace_id in (select private.my_workspace_ids()));
create policy memberships_owner_write on memberships for all to authenticated
  using (private.has_role(workspace_id, '{owner}')) with check (private.has_role(workspace_id, '{owner}'));

-- Members can READ everything in their workspace.
do $$
declare t text;
begin
  foreach t in array array[
    'rate_cards','rate_items','rate_item_tiers','rules','inventory_items','rate_item_inventory',
    'clients','jobs','bookings','allocations','inbound_messages','pipeline_runs',
    'quote_versions','change_requests','questions','approvals','quote_acceptances',
    'payments','events','telegram_links','ratecard_imports']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy %I on %I for select to authenticated using (workspace_id in (select private.my_workspace_ids()))',
                   t || '_member_select', t);
  end loop;
end $$;

-- Owners/managers may WRITE configuration directly from the browser (rate card editor, calendar).
do $$
declare t text;
begin
  foreach t in array array[
    'rate_cards','rate_items','rate_item_tiers','rules','inventory_items','rate_item_inventory',
    'bookings','allocations','clients']
  loop
    execute format(
      'create policy %I on %I for all to authenticated using (private.has_role(workspace_id, %L)) with check (private.has_role(workspace_id, %L))',
      t || '_editor_write', t, '{owner,manager}', '{owner,manager}');
  end loop;
end $$;

-- pipeline_run_events has no workspace_id: join through the run.
alter table pipeline_run_events enable row level security;
create policy pre_member_select on pipeline_run_events for select to authenticated
  using (exists (select 1 from pipeline_runs r where r.id = run_id and r.workspace_id in (select private.my_workspace_ids())));

-- Every policy column (workspace_id) is indexed in 0001 (explicit index block before the immutability section).
-- Tables with NO authenticated write policy (writes only via the secret-key server client in route handlers after
-- assertMember()): jobs, inbound_messages, pipeline_runs, pipeline_run_events, quote_versions,
-- change_requests, questions, approvals, quote_acceptances, payments, events, telegram_links,
-- ratecard_imports.
alter table telegram_outbound   enable row level security;  -- secret key only (no policies)
alter table telegram_link_codes enable row level security;  -- secret key only (no policies)
alter table telegram_updates    enable row level security;  -- secret key only (no policies)
alter table rate_limits        enable row level security;   -- secret key only (no policies)
-- anon role has NO policies anywhere. Public pages (/q, /bukti, /cuba) read via the secret-key client on the server.
