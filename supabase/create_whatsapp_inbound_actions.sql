create table if not exists public.whatsapp_inbound_actions (
  id uuid primary key default gen_random_uuid(),
  message_id text not null unique,
  sender_phone text not null,
  user_id uuid references public.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid not null,
  status text not null default 'received',
  error text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  check (action in ('ack', 'assume')),
  check (entity_type in ('internal_note', 'incident', 'supervision', 'supervision_finding')),
  check (status in ('received', 'processed', 'ignored', 'failed'))
);

create index if not exists idx_whatsapp_inbound_actions_entity
  on public.whatsapp_inbound_actions (entity_type, entity_id, created_at desc);

create index if not exists idx_whatsapp_inbound_actions_user
  on public.whatsapp_inbound_actions (user_id, created_at desc)
  where user_id is not null;

alter table public.whatsapp_inbound_actions enable row level security;
-- Intentionally no policies: only the service-role webhook can read or write this audit log.

alter table public.whatsapp_inbound_actions
  drop constraint if exists whatsapp_inbound_actions_entity_type_check;

alter table public.whatsapp_inbound_actions
  add constraint whatsapp_inbound_actions_entity_type_check
  check (entity_type in ('internal_note', 'incident', 'supervision', 'supervision_finding'));