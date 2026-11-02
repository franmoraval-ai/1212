-- Deploy before backend/client changes. Nullable columns preserve historical rows.
alter table if exists public.round_sessions
  add column if not exists idempotency_key text;

alter table if exists public.round_checkpoint_events
  add column if not exists idempotency_key text;

create unique index if not exists uq_round_sessions_officer_idempotency_key
  on public.round_sessions (officer_id, idempotency_key)
  where idempotency_key is not null;

create unique index if not exists uq_round_checkpoint_events_session_idempotency_key
  on public.round_checkpoint_events (session_id, idempotency_key)
  where idempotency_key is not null;

-- Rollback (execute only after deploying backend that no longer sends keys):
-- drop index if exists public.uq_round_checkpoint_events_session_idempotency_key;
-- drop index if exists public.uq_round_sessions_officer_idempotency_key;
-- alter table public.round_checkpoint_events drop column if exists idempotency_key;
-- alter table public.round_sessions drop column if exists idempotency_key;
