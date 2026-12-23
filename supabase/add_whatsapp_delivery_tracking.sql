alter table public.whatsapp_outbound_messages
  add column if not exists meta_message_id text,
  add column if not exists meta_status text,
  add column if not exists delivered_at timestamptz,
  add column if not exists read_at timestamptz,
  add column if not exists failed_at timestamptz;

alter table public.whatsapp_outbound_messages
  drop constraint if exists whatsapp_outbound_messages_status_check;

alter table public.whatsapp_outbound_messages
  add constraint whatsapp_outbound_messages_status_check
  check (status in ('pending', 'claimed', 'sent', 'delivered', 'read', 'failed'));

create unique index if not exists idx_whatsapp_outbound_meta_message_id
  on public.whatsapp_outbound_messages (meta_message_id)
  where meta_message_id is not null;

create index if not exists idx_whatsapp_outbound_delivery_status
  on public.whatsapp_outbound_messages (status, created_at desc);