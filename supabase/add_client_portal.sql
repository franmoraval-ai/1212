create table if not exists public.client_portal_assignments (
  user_id uuid primary key references public.users(id) on delete cascade,
  operation_name text not null,
  is_active boolean not null default true,
  created_by_user_id uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_portal_assignments_operation_name_not_blank check (length(trim(operation_name)) > 0)
);

create index if not exists idx_client_portal_assignments_operation
  on public.client_portal_assignments (lower(operation_name))
  where is_active;

alter table public.client_portal_assignments enable row level security;

create or replace function public.app_is_client_portal_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.users app_user
    where app_user.id = (select auth.uid())
      and 'client_portal_access' = any(coalesce(app_user.custom_permissions, '{}'::text[]))
  );
$$;

revoke all on function public.app_is_client_portal_user() from public;
grant execute on function public.app_is_client_portal_user() to authenticated;

drop policy if exists client_portal_assignments_no_direct_access on public.client_portal_assignments;
create policy client_portal_assignments_no_direct_access
  on public.client_portal_assignments
  as restrictive
  for all
  to authenticated
  using (false)
  with check (false);

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'users',
    'operation_catalog',
    'supervisions',
    'management_audits',
    'alerts',
    'visitors',
    'round_reports',
    'attendance_logs',
    'incidents',
    'internal_notes',
    'rounds',
    'weapons',
    'weapon_control_logs',
    'round_sessions',
    'round_checkpoint_events'
  ]
  loop
    if to_regclass('public.' || table_name) is not null then
      execute format('drop policy if exists client_portal_server_only on public.%I', table_name);
      execute format(
        'create policy client_portal_server_only on public.%I as restrictive for all to authenticated using (not public.app_is_client_portal_user()) with check (not public.app_is_client_portal_user())',
        table_name
      );
    end if;
  end loop;
end
$$;