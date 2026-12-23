create table if not exists public.station_device_enrollments (
  id uuid primary key default gen_random_uuid(),
  operation_catalog_id uuid not null references public.operation_catalog(id) on delete cascade,
  officer_user_id uuid not null references public.users(id) on delete cascade,
  device_label text not null,
  token_hash text not null unique,
  created_by_user_id uuid not null references public.users(id) on delete cascade,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  consumed_by_user_id uuid references public.users(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists station_device_enrollments_pending_idx
  on public.station_device_enrollments (expires_at, consumed_at);

alter table public.station_device_enrollments enable row level security;

drop policy if exists station_device_enrollments_l4_manage on public.station_device_enrollments;
create policy station_device_enrollments_l4_manage
  on public.station_device_enrollments
  for all
  to authenticated
  using (public.app_is_active_user() and public.app_is_role(4))
  with check (public.app_is_active_user() and public.app_is_role(4));
