-- qevents outbox schema.
-- This file is a verbatim copy of INIT_SQL in ../migrations.ts, provided for
-- DBAs who apply SQL by hand. Idempotent: safe to run repeatedly.

create schema if not exists platform;

create table if not exists platform.events (
  id text primary key,

  name text not null,
  version integer not null,

  source text not null,

  workspace_id text not null,
  actor_id text null,

  correlation_id text null,
  causation_id text null,

  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),

  payload jsonb not null,
  metadata jsonb not null default '{}'::jsonb,

  status text not null default 'pending',

  locked_at timestamptz null,
  locked_by text null,

  dispatched_at timestamptz null,

  attempt_count integer not null default 0,
  next_attempt_at timestamptz not null default now(),

  last_error text null
);

create index if not exists events_pending_idx
  on platform.events (status, next_attempt_at, created_at);

create index if not exists events_workspace_idx
  on platform.events (workspace_id, created_at desc);

create index if not exists events_name_idx
  on platform.events (name, created_at desc);

create index if not exists events_correlation_idx
  on platform.events (correlation_id);

create table if not exists platform.event_deliveries (
  id text primary key,

  event_id text not null references platform.events(id) on delete cascade,

  consumer text not null,

  status text not null default 'pending',

  attempt_count integer not null default 0,
  next_attempt_at timestamptz not null default now(),

  locked_at timestamptz null,
  locked_by text null,

  delivered_at timestamptz null,

  last_error text null,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (event_id, consumer)
);

create index if not exists event_deliveries_pending_idx
  on platform.event_deliveries (consumer, status, next_attempt_at, created_at);

create index if not exists event_deliveries_event_idx
  on platform.event_deliveries (event_id);
