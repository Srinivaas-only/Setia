create extension if not exists pgcrypto;
create extension if not exists pg_trgm;
create extension if not exists btree_gist;

-- ---------- enums ----------
create type member_role       as enum ('owner','manager','viewer');
create type unit_type         as enum ('per_day','per_unit','per_pax','flat','per_hour');
create type tier_basis        as enum ('quantity','pax','days');
create type consumption_basis as enum ('quantity','pax','fixed');
create type rule_kind         as enum ('tax','deposit','multi_day_discount','rehearsal_day',
                                       'minimum_charge','surcharge','margin_guardrail','overtime');
create type event_source      as enum ('real_user','real_revoiced','team_test','judge_sandbox','seed');
-- real_user: genuine TSL enquiry; real_revoiced: real enquiry re-voiced by TSL with details removed (disclosed on /bukti);
-- team_test: anything created by a member with memberships.is_team = true (excluded from /bukti, PRD FR-24).
create type channel_kind      as enum ('telegram','web','sandbox','seed');
create type job_status        as enum ('new','needs_answer','draft_ready','approved','sent',
                                       'accepted','completed','cancelled');
create type booking_status    as enum ('tentative','confirmed','released');
create type question_status   as enum ('open','answered','dismissed');
create type change_status     as enum ('pending','needs_answer','applied','rejected');
create type run_status        as enum ('queued','running','done','failed');
create type run_kind          as enum ('new_job','change','auto');

-- ---------- tenancy ----------
create table workspaces (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique check (slug ~ '^[a-z0-9-]{3,40}$'),
  name         text not null,                         -- shown on quotes/PDF ("Demo AV Co")
  vertical     text not null default 'generic',       -- 'av' | 'catering' | 'tailor' | 'print' | 'generic'
  is_demo      boolean not null default false,
  data_source  event_source not null default 'team_test', -- safe default: never counts as real; set 'real_user' explicitly for TSL's workspace, 'seed' for demos
  brand        jsonb not null default '{}'::jsonb,    -- {logo_path, primary_hex, accent_hex, footer_note, address_line}
  config       jsonb not null default '{}'::jsonb,    -- VerticalConfig (Zod, §4.3)
  tone         jsonb not null default '{}'::jsonb,    -- {default_language, sign_off, sample_replies[]}
  timezone     text not null default 'Asia/Kuala_Lumpur',
  currency     char(3) not null default 'MYR',
  created_at   timestamptz not null default now()
);

create table memberships (
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  role         member_role not null default 'owner',
  is_team      boolean not null default false,   -- hackathon team member: their activity is tagged team_test
  created_at   timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index memberships_user_idx on memberships(user_id);

-- ---------- rate card ----------
create table rate_cards (
  id             uuid primary key default gen_random_uuid(),
  workspace_id   uuid not null references workspaces(id) on delete cascade,
  name           text not null,
  version        int  not null default 1,
  is_active      boolean not null default false,
  effective_from date not null default current_date,
  notes          text,
  created_at     timestamptz not null default now(),
  unique (workspace_id, version)
);
create unique index rate_cards_one_active on rate_cards(workspace_id) where is_active;

create table rate_items (
  id                   uuid primary key default gen_random_uuid(),
  workspace_id         uuid not null references workspaces(id) on delete cascade,
  rate_card_id         uuid not null references rate_cards(id) on delete cascade,
  code                 text not null check (code ~ '^[A-Z0-9-]{2,24}$'),
  name                 text not null,
  name_ms              text,
  description          text,
  category             text not null,          -- key from VerticalConfig.categories
  unit_type            unit_type not null,
  unit_label           text not null default 'unit', -- 'pcs','sqm','pax','person','set','job','hour'
  rate_sen             bigint not null check (rate_sen >= 0),  -- used when no tiers
  cost_sen             bigint check (cost_sen >= 0),           -- null = unknown (margin guardrail)
  tier_basis           tier_basis,             -- null = no tiers
  aliases              text[] not null default '{}',
  is_package           boolean not null default false,
  presets              jsonb not null default '[]'::jsonb, -- [{id,label,label_ms,size:{width_m,height_m}} | {id,label,quantity}]
  companions           jsonb not null default '[]'::jsonb, -- [{code, mode:'per_job'|'per_unit'|'per_pax', qty?, ratio?}]
  rehearsal_applicable boolean not null default true,
  ot_eligible          boolean not null default false,  -- crew roles that accrue overtime
  min_qty              int,
  max_qty              int,
  sort_order           int not null default 100,
  active               boolean not null default true,
  created_at           timestamptz not null default now(),
  unique (rate_card_id, code)
);
create index rate_items_ws_idx on rate_items(workspace_id, rate_card_id) where active;
create index rate_items_aliases_gin on rate_items using gin (aliases);

create table rate_item_tiers (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  rate_item_id uuid not null references rate_items(id) on delete cascade,
  tier_label   text not null,                 -- 'A','B','C'
  min_value    int  not null check (min_value >= 0),
  max_value    int,                           -- null = no upper bound
  rate_sen     bigint not null check (rate_sen >= 0),
  cost_sen     bigint check (cost_sen >= 0),
  description  text,                          -- "2x line array + 4 subs, up to 2,000 pax"
  unique (rate_item_id, tier_label),
  check (max_value is null or max_value >= min_value)
);
create index rate_item_tiers_item_idx on rate_item_tiers(rate_item_id, min_value);

create table rules (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  rate_card_id uuid not null references rate_cards(id) on delete cascade,
  kind         rule_kind not null,
  name         text not null,
  params       jsonb not null,                -- validated by lib/domain/rules-params.ts
  priority     int not null default 100,      -- lower runs first within a kind
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);
create index rules_ws_idx on rules(workspace_id, rate_card_id, kind) where active;
-- at most one active tax / deposit / rehearsal / minimum / margin / overtime rule per card
create unique index rules_single_kind on rules(rate_card_id, kind)
  where active and kind in ('tax','deposit','rehearsal_day','minimum_charge','margin_guardrail','overtime','multi_day_discount');

-- ---------- inventory & bookings ----------
create table inventory_items (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references workspaces(id) on delete cascade,
  code              text not null check (code ~ '^[A-Z0-9-]{2,24}$'),
  name              text not null,
  unit_label        text not null default 'pcs',   -- 'pcs','sqm','pax/day','vehicle'
  quantity_owned    int  not null check (quantity_owned >= 0),
  subrent_cost_sen  bigint check (subrent_cost_sen >= 0), -- per unit per day, null = cannot sub-rent
  subrent_label     text,                          -- "Partner rental (KL)" - no contact details
  tight_threshold_bps int not null default 1000,   -- spare < 10% of owned => "tight"
  active            boolean not null default true,
  created_at        timestamptz not null default now(),
  unique (workspace_id, code)
);

create table rate_item_inventory (
  rate_item_id      uuid not null references rate_items(id) on delete cascade,
  inventory_item_id uuid not null references inventory_items(id) on delete cascade,
  workspace_id      uuid not null references workspaces(id) on delete cascade,
  basis             consumption_basis not null default 'quantity',
  qty_per           int not null default 1 check (qty_per > 0),
  primary key (rate_item_id, inventory_item_id)
);

create table clients (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  label        text not null check (label ~ '^Client [A-Z]{1,2}[0-9]{0,3}$'), -- anonymised ONLY
  kind         text not null default 'unknown' check (kind in ('agency','promoter','corporate','private','unknown')),
  created_at   timestamptz not null default now(),
  unique (workspace_id, label)
);

create table jobs (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        uuid not null references workspaces(id) on delete cascade,
  client_id           uuid references clients(id) on delete set null,
  title               text not null,               -- "MITEC dinner, 1,500 pax"
  status              job_status not null default 'new',
  spec                jsonb not null,              -- current JobSpec (latest, incl. unapproved changes)
  current_version_id  uuid,                        -- FK added below (circular)
  approved_version_id uuid,
  event_start         date,
  event_end           date,
  venue_label         text,
  public_token        text unique check (public_token ~ '^[A-Za-z0-9]{22}$'),
  source              event_source not null default 'team_test',
  created_by          uuid references auth.users(id),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index jobs_ws_updated_idx on jobs(workspace_id, updated_at desc);
create index jobs_ws_status_idx  on jobs(workspace_id, status);

create table bookings (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  job_id       uuid references jobs(id) on delete cascade,   -- null = external/manual booking
  label        text not null,                                -- "KLCC corporate gala (Client K)"
  start_date   date not null,
  end_date     date not null,
  status       booking_status not null default 'tentative',
  source       event_source not null default 'team_test',
  created_at   timestamptz not null default now(),
  check (end_date >= start_date)
);
create unique index bookings_one_per_job on bookings(job_id) where job_id is not null and status <> 'released';
create index bookings_ws_dates_idx on bookings using gist (workspace_id, daterange(start_date, end_date, '[]'));

create table allocations (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references workspaces(id) on delete cascade,
  booking_id        uuid not null references bookings(id) on delete cascade,
  inventory_item_id uuid not null references inventory_items(id) on delete cascade,
  quantity          int  not null check (quantity > 0),
  start_date        date not null,
  end_date          date not null,
  check (end_date >= start_date)
);
create index allocations_item_dates_idx on allocations
  using gist (inventory_item_id, daterange(start_date, end_date, '[]'));
create index allocations_booking_idx on allocations(booking_id);

-- ---------- inbound + pipeline ----------
create table inbound_messages (
  id                  uuid primary key default gen_random_uuid(),
  workspace_id        uuid not null references workspaces(id) on delete cascade,
  job_id              uuid references jobs(id) on delete set null,
  channel             channel_kind not null,
  kind                text not null check (kind in ('voice','text')),
  audio_path          text,                 -- storage path in bucket audio-temp; null after deletion
  audio_mime          text,
  audio_duration_s    numeric(6,1),
  audio_deleted_at    timestamptz,
  transcript_redacted text,                 -- ONLY redacted text is ever stored
  language            text check (language in ('ms','en','mixed')),
  language_spans      jsonb,                -- [{start,end,lang:'ms'|'en'}] char offsets
  asr_provider        text,
  received_at         timestamptz not null default now(),  -- clock for "voice note -> approved"
  telegram_message_id bigint,
  source              event_source not null default 'team_test'
);
create index inbound_ws_idx on inbound_messages(workspace_id, received_at desc);
create index inbound_audio_pending_idx on inbound_messages(received_at) where audio_path is not null;

create table pipeline_runs (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references workspaces(id) on delete cascade,
  job_id             uuid references jobs(id) on delete cascade,
  inbound_message_id uuid references inbound_messages(id) on delete set null,
  kind               run_kind not null default 'auto',
  status             run_status not null default 'queued',
  stage              text,
  result             jsonb,          -- provisional QuoteResult / ops / question while waiting
  error_code         text,
  error_message      text,
  timings_ms         jsonb not null default '{}'::jsonb, -- {asr: 4210, extract: 3100, engine: 12, ...}
  created_at         timestamptz not null default now(),
  started_at         timestamptz,
  finished_at        timestamptz
);
create index pipeline_runs_job_idx on pipeline_runs(job_id, created_at desc);

create table pipeline_run_events (
  id      bigserial primary key,
  run_id  uuid not null references pipeline_runs(id) on delete cascade,
  seq     int not null,
  type    text not null,
  payload jsonb not null default '{}'::jsonb,
  at      timestamptz not null default now(),
  unique (run_id, seq)
);

-- ---------- quotes ----------
create table quote_versions (
  id                    uuid primary key default gen_random_uuid(),
  workspace_id          uuid not null references workspaces(id) on delete cascade,
  job_id                uuid not null references jobs(id) on delete cascade,
  version               int  not null check (version >= 1),
  parent_version_id     uuid references quote_versions(id),
  spec                  jsonb not null,   -- JobSpec snapshot used
  snapshot              jsonb not null,   -- QuoteResult (lines, totals, warnings, capacity, gear/crew lists)
  subtotal_sen          bigint not null,
  tax_sen               bigint not null,
  total_sen             bigint not null,
  deposit_required_sen  bigint not null,
  amount_paid_sen       bigint not null,
  balance_due_sen       bigint not null,
  rate_card_id          uuid not null references rate_cards(id),
  engine_version        text not null,    -- e.g. '1.0.0' from lib/engine/index.ts
  inbound_message_id    uuid references inbound_messages(id) on delete set null,
  change_request_id     uuid,             -- FK added below
  source                event_source not null default 'team_test',
  created_by            uuid references auth.users(id),
  created_at            timestamptz not null default now(),
  unique (job_id, version)
);
create index quote_versions_job_idx on quote_versions(job_id, version desc);

alter table jobs add constraint jobs_current_version_fk
  foreign key (current_version_id) references quote_versions(id) deferrable initially deferred;
alter table jobs add constraint jobs_approved_version_fk
  foreign key (approved_version_id) references quote_versions(id) deferrable initially deferred;

create table change_requests (
  id                 uuid primary key default gen_random_uuid(),
  workspace_id       uuid not null references workspaces(id) on delete cascade,
  job_id             uuid not null references jobs(id) on delete cascade,
  inbound_message_id uuid references inbound_messages(id) on delete set null,
  base_version_id    uuid not null references quote_versions(id),
  ops                jsonb not null,              -- ChangeOp[] (validated)
  summary            text,                        -- "Cancel 4 follow-spots; +2 rehearsal days; +3-ton lorry"
  status             change_status not null default 'pending',
  result_version_id  uuid references quote_versions(id),
  created_at         timestamptz not null default now()
);
create index change_requests_job_idx on change_requests(job_id, created_at desc);
alter table quote_versions add constraint quote_versions_cr_fk
  foreign key (change_request_id) references change_requests(id);

create table questions (
  id                uuid primary key default gen_random_uuid(),
  workspace_id      uuid not null references workspaces(id) on delete cascade,
  job_id            uuid not null references jobs(id) on delete cascade,
  run_id            uuid references pipeline_runs(id) on delete set null,
  change_request_id uuid references change_requests(id) on delete cascade,
  ambiguity_code    text not null,  -- 'MISSING_SIZE','MISSING_PAX','ITEM_AMBIGUOUS', ...
  field_path        text not null,  -- 'lines[l4].size', 'pax', 'show_dates'
  prompt            text not null,  -- question text shown to owner
  options           jsonb not null, -- [{id, label, ops: ChangeOp[]}]  (2-4)
  allow_free_text   boolean not null default true,
  status            question_status not null default 'open',
  answer            jsonb,          -- {option_id} | {free_text, ops}
  answered_by       uuid references auth.users(id),
  answered_via      channel_kind,
  answered_at       timestamptz,
  created_at        timestamptz not null default now(),
  check (jsonb_array_length(options) between 2 and 4)
);
create unique index questions_one_open_per_job on questions(job_id) where status = 'open';

create table approvals (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references workspaces(id) on delete cascade,
  job_id           uuid not null references jobs(id) on delete cascade,
  quote_version_id uuid not null unique references quote_versions(id),
  approved_by      uuid not null references auth.users(id),
  channel          channel_kind not null,
  approved_at      timestamptz not null default now(),
  warnings_overridden text[] not null default '{}',
  reply_draft      text,
  pdf_path         text            -- bucket 'quotes'
);
create index approvals_job_idx on approvals(job_id, approved_at desc);

create table quote_acceptances (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references workspaces(id) on delete cascade,
  quote_version_id uuid not null unique references quote_versions(id),
  accepted_at      timestamptz not null default now(),
  ip_hash          text            -- sha256(ip + IP_HASH_SALT), never the raw IP
);

create table payments (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  job_id       uuid not null references jobs(id) on delete cascade,
  amount_sen   bigint not null check (amount_sen > 0),
  kind         text not null check (kind in ('deposit','balance','other')),
  received_on  date not null,
  note         text check (note is null or (length(note) <= 140 and note !~ '[0-9]{8,}')), -- no account numbers
  recorded_by  uuid references auth.users(id),
  created_at   timestamptz not null default now()
);
create index payments_job_idx on payments(job_id);

-- ---------- audit ----------
create table events (
  id               bigserial primary key,
  workspace_id     uuid references workspaces(id) on delete cascade,
  job_id           uuid references jobs(id) on delete set null,
  quote_version_id uuid references quote_versions(id) on delete set null,
  run_id           uuid,
  actor_type       text not null check (actor_type in ('user','system','ai','client','anonymous')),
  actor_id         uuid,
  source           event_source not null,
  type             text not null,           -- see §11.6 catalogue
  payload          jsonb not null default '{}'::jsonb,
  created_at       timestamptz not null default now()
);
create index events_ws_time_idx   on events(workspace_id, created_at desc);
create index events_job_time_idx  on events(job_id, created_at);
create index events_bukti_idx     on events(workspace_id, type, created_at) where source = 'real_user';

-- ---------- telegram ----------
create table telegram_links (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references workspaces(id) on delete cascade,
  user_id          uuid not null references auth.users(id) on delete cascade,
  telegram_user_id bigint not null unique,
  chat_id          bigint not null,
  active           boolean not null default true,
  linked_at        timestamptz not null default now()
);
create table telegram_updates (                 -- webhook de-dup: insert ... on conflict do nothing; 0 rows => repeat, ignore
  update_id    bigint primary key,
  received_at  timestamptz not null default now()
);
create table telegram_outbound (                -- bot messages that belong to a job: reply_to_message -> job (§7.1 routing)
  chat_id      bigint not null,
  message_id   bigint not null,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  job_id       uuid not null references jobs(id) on delete cascade,
  sent_at      timestamptz not null default now(),
  primary key (chat_id, message_id)
);
create table telegram_link_codes (
  code         text primary key check (code ~ '^[0-9]{6}$'),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  expires_at   timestamptz not null,
  used_at      timestamptz
);

-- ---------- rate card import ----------
create table ratecard_imports (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces(id) on delete cascade,
  file_path    text not null,             -- bucket 'imports' (deleted after confirm/24 h)
  file_kind    text not null check (file_kind in ('image','csv','text')),
  status       text not null default 'proposed' check (status in ('proposed','confirmed','discarded','failed')),
  proposed     jsonb,                     -- ImportProposal
  created_by   uuid references auth.users(id),
  created_at   timestamptz not null default now(),
  confirmed_at timestamptz
);

-- ---------- rate limiting (secret-key server client only) ----------
create table rate_limits (
  key          text not null,
  window_start timestamptz not null,
  count        int not null default 0,
  primary key (key, window_start)
);

-- ---------- workspace_id indexes for RLS policy columns (tables without one above) ----------
create index rate_item_tiers_ws_idx     on rate_item_tiers(workspace_id);
create index rate_item_inventory_ws_idx on rate_item_inventory(workspace_id);
create index allocations_ws_idx         on allocations(workspace_id);
create index pipeline_runs_ws_idx       on pipeline_runs(workspace_id);
create index quote_versions_ws_idx      on quote_versions(workspace_id);
create index change_requests_ws_idx     on change_requests(workspace_id);
create index questions_ws_idx           on questions(workspace_id);
create index approvals_ws_idx           on approvals(workspace_id);
create index quote_acceptances_ws_idx   on quote_acceptances(workspace_id);
create index payments_ws_idx            on payments(workspace_id);
create index telegram_links_ws_idx      on telegram_links(workspace_id);
create index ratecard_imports_ws_idx    on ratecard_imports(workspace_id);

-- ---------- immutability ----------
-- The ONLY bypass is the transaction-local flag `setia.allow_purge = 'on'`, set exclusively inside
-- public.delete_job / public.delete_workspace (§3.3, FR-35) and the demo-only seed reset.
create or replace function forbid_mutation() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('setia.allow_purge', true), '') = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception '% is append-only', tg_table_name using errcode = 'P0001';
end $$;
create trigger quote_versions_immutable before update or delete on quote_versions
  for each row execute function forbid_mutation();
create trigger events_append_only before update or delete on events
  for each row execute function forbid_mutation();
create trigger approvals_immutable before update or delete on approvals
  for each row execute function forbid_mutation();
-- NOTE: demo reset (scripts/seed.ts, direct Postgres connection) runs `begin; set local setia.allow_purge = 'on';`
-- then deletes rows WHERE workspace_id IN (demo ids), then `commit;`. (Not session_replication_role: hosted
-- Supabase's postgres role is not a superuser.)

create or replace function touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger jobs_touch before update on jobs for each row execute function touch_updated_at();
