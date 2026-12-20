create table if not exists public.station_devices (
  id uuid primary key default gen_random_uuid(),
  operation_catalog_id uuid not null unique references public.operation_catalog(id) on delete cascade,
  device_label text not null,
  token_hash text not null unique,
  is_enabled boolean not null default true,
  registered_by_user_id uuid,
  registered_at timestamptz not null default timezone('utc', now()),
  last_seen_at timestamptz,
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists station_devices_enabled_idx
  on public.station_devices (operation_catalog_id, is_enabled);

alter table public.station_devices enable row level security;

drop policy if exists station_devices_l4_select on public.station_devices;
create policy station_devices_l4_select
  on public.station_devices
  for select
  to authenticated
  using (public.app_is_active_user() and public.app_is_role(4));

drop policy if exists station_devices_l4_write on public.station_devices;
create policy station_devices_l4_write
  on public.station_devices
  for all
  to authenticated
  using (public.app_is_active_user() and public.app_is_role(4))
  with check (public.app_is_active_user() and public.app_is_role(4));

alter table public.attendance_logs
  add column if not exists station_device_id uuid references public.station_devices(id),
  add column if not exists check_in_auth_method text,
  add column if not exists check_out_auth_method text,
  add column if not exists closed_by_officer_user_id uuid;

do $$
begin
  if exists (
    select 1
    from public.attendance_logs
    where check_out_at is null and officer_user_id is not null
    group by officer_user_id
    having count(*) > 1
  ) then
    raise exception 'Resolve duplicate open shifts per officer before applying attendance_logs_officer_open_shift_unique.';
  end if;
end;
$$;

create unique index if not exists attendance_logs_officer_open_shift_unique
  on public.attendance_logs (officer_user_id)
  where check_out_at is null and officer_user_id is not null;

alter table public.shift_handoffs
  add column if not exists station_device_id uuid references public.station_devices(id),
  add column if not exists outgoing_officer_user_id uuid,
  add column if not exists outgoing_attendance_log_id uuid references public.attendance_logs(id),
  add column if not exists incoming_attendance_log_id uuid references public.attendance_logs(id);

alter table public.round_sessions
  add column if not exists attendance_log_id uuid references public.attendance_logs(id),
  add column if not exists station_device_id uuid references public.station_devices(id),
  add column if not exists device_user_id uuid;

create index if not exists round_sessions_attendance_log_idx
  on public.round_sessions (attendance_log_id, started_at desc);

alter table public.round_reports
  add column if not exists attendance_log_id uuid references public.attendance_logs(id),
  add column if not exists station_device_id uuid references public.station_devices(id),
  add column if not exists device_user_id uuid;

create index if not exists round_reports_attendance_log_idx
  on public.round_reports (attendance_log_id, created_at desc);
