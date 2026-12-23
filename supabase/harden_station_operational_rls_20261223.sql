-- Security hardening for direct Supabase access.
-- Keeps service-role API routes operational while removing global authenticated access.

create schema if not exists app_private;

create or replace function app_private.app_current_role_level()
returns int
language sql
stable
security definer
set search_path = public, app_private
as $$
  select coalesce((
    select u.role_level
    from public.users u
    where lower(coalesce(u.email, '')) = app_private.app_current_email()
      and lower(trim(coalesce(u.status, ''))) in ('active', 'activo')
    limit 1
  ), 0);
$$;

create or replace function app_private.app_current_status()
returns text
language sql
stable
security definer
set search_path = public, app_private
as $$
  select lower(trim(coalesce((
    select u.status
    from public.users u
    where lower(coalesce(u.email, '')) = app_private.app_current_email()
    limit 1
  ), 'inactive')));
$$;

create or replace function app_private.app_current_permissions()
returns text[]
language sql
stable
security definer
set search_path = public, app_private
as $$
  select coalesce((
    select u.custom_permissions
    from public.users u
    where lower(coalesce(u.email, '')) = app_private.app_current_email()
      and lower(trim(coalesce(u.status, ''))) in ('active', 'activo')
    limit 1
  ), '{}'::text[]);
$$;

create or replace function app_private.app_matches_assigned_scope(value text)
returns boolean
language sql
stable
security definer
set search_path = public, app_private
as $$
  with current_scope as (
    select
      app_private.app_normalize_scope_text(u.assigned) as assigned_scope,
      app_private.app_normalize_scope_text(split_part(coalesce(u.assigned, ''), '|', 1)) as operation_scope,
      app_private.app_normalize_scope_text(split_part(coalesce(u.assigned, ''), '|', 2)) as post_scope
    from public.users u
    where lower(coalesce(u.email, '')) = app_private.app_current_email()
      and lower(trim(coalesce(u.status, ''))) in ('active', 'activo')
    limit 1
  ),
  candidate as (
    select app_private.app_normalize_scope_text(value) as candidate_scope
  )
  select exists (
    select 1
    from current_scope, candidate
    where candidate.candidate_scope <> ''
      and (
        candidate.candidate_scope = current_scope.assigned_scope
        or candidate.candidate_scope = current_scope.operation_scope
        or candidate.candidate_scope = current_scope.post_scope
        or (
          current_scope.operation_scope <> ''
          and current_scope.post_scope <> ''
          and position(current_scope.operation_scope in candidate.candidate_scope) > 0
          and position(current_scope.post_scope in candidate.candidate_scope) > 0
        )
      )
  );
$$;

create or replace function public.app_current_role_level()
returns int
language sql
stable
security invoker
set search_path = public, app_private
as $$
  select app_private.app_current_role_level();
$$;

create or replace function public.app_current_status()
returns text
language sql
stable
security invoker
set search_path = public, app_private
as $$
  select app_private.app_current_status();
$$;

create or replace function public.app_current_permissions()
returns text[]
language sql
stable
security invoker
set search_path = public, app_private
as $$
  select app_private.app_current_permissions();
$$;

create or replace function public.app_matches_assigned_scope(value text)
returns boolean
language sql
stable
security invoker
set search_path = public, app_private
as $$
  select app_private.app_matches_assigned_scope(value);
$$;

drop policy if exists attendance_logs_select_authenticated on public.attendance_logs;
create policy attendance_logs_select_scoped
  on public.attendance_logs
  for select
  to authenticated
  using (
    public.app_is_active_user()
    and (
      public.app_is_role(4)
      or public.app_matches_current_user(officer_user_id::text)
      or public.app_matches_current_user(officer_email)
      or public.app_matches_current_user(created_by_device_user_id::text)
      or public.app_matches_current_user(created_by_device_email)
      or public.app_matches_assigned_scope(station_label)
      or public.app_matches_assigned_scope(station_post_name)
    )
  );

drop policy if exists attendance_logs_insert_authenticated on public.attendance_logs;
create policy attendance_logs_insert_owner
  on public.attendance_logs
  for insert
  to authenticated
  with check (
    public.app_is_active_user()
    and (
      public.app_is_role(4)
      or public.app_matches_current_user(officer_user_id::text)
      or public.app_matches_current_user(officer_email)
      or public.app_matches_current_user(created_by_device_user_id::text)
      or public.app_matches_current_user(created_by_device_email)
    )
  );

drop policy if exists attendance_logs_update_authenticated on public.attendance_logs;
create policy attendance_logs_update_owner
  on public.attendance_logs
  for update
  to authenticated
  using (
    public.app_is_active_user()
    and (
      public.app_is_role(4)
      or public.app_matches_current_user(officer_user_id::text)
      or public.app_matches_current_user(officer_email)
      or public.app_matches_current_user(created_by_device_user_id::text)
      or public.app_matches_current_user(created_by_device_email)
    )
  )
  with check (
    public.app_is_active_user()
    and (
      public.app_is_role(4)
      or public.app_matches_current_user(officer_user_id::text)
      or public.app_matches_current_user(officer_email)
      or public.app_matches_current_user(created_by_device_user_id::text)
      or public.app_matches_current_user(created_by_device_email)
    )
  );

drop policy if exists rounds_select_authenticated on public.rounds;
drop policy if exists rounds_select_scoped on public.rounds;
create policy rounds_select_scoped
  on public.rounds
  for select
  to authenticated
  using (
    public.app_is_active_user()
    and (
      public.app_is_role(4)
      or public.app_matches_assigned_scope(name)
      or public.app_matches_assigned_scope(operation_id)
      or public.app_matches_assigned_scope(post)
      or exists (
        select 1
        from public.station_officer_authorizations station_authorization
        where station_authorization.operation_catalog_id = rounds.operation_catalog_id
          and station_authorization.officer_user_id = (select auth.uid())
          and station_authorization.is_active = true
          and (station_authorization.valid_from is null or station_authorization.valid_from <= now())
          and (station_authorization.valid_to is null or station_authorization.valid_to >= now())
      )
    )
  );

drop policy if exists visitors_select_authenticated on public.visitors;
create policy visitors_select_scoped
  on public.visitors
  for select
  to authenticated
  using (
    public.app_is_active_user()
    and (
      public.app_is_role(4)
      or public.app_matches_assigned_scope(post)
      or public.app_matches_assigned_scope(destination)
    )
  );

drop policy if exists visitors_insert_supervisor on public.visitors;
create policy visitors_insert_scoped
  on public.visitors
  for insert
  to authenticated
  with check (
    public.app_is_active_user()
    and public.app_is_role(2)
    and (
      public.app_is_role(4)
      or public.app_matches_assigned_scope(post)
      or public.app_matches_assigned_scope(destination)
    )
  );

drop policy if exists visitors_update_supervisor on public.visitors;
create policy visitors_update_scoped
  on public.visitors
  for update
  to authenticated
  using (
    public.app_is_active_user()
    and public.app_is_role(2)
    and (
      public.app_is_role(4)
      or public.app_matches_assigned_scope(post)
      or public.app_matches_assigned_scope(destination)
    )
  )
  with check (
    public.app_is_active_user()
    and public.app_is_role(2)
    and (
      public.app_is_role(4)
      or public.app_matches_assigned_scope(post)
      or public.app_matches_assigned_scope(destination)
    )
  );

drop policy if exists visitors_delete_supervisor on public.visitors;
create policy visitors_delete_scoped
  on public.visitors
  for delete
  to authenticated
  using (
    public.app_is_active_user()
    and public.app_is_role(2)
    and (
      public.app_is_role(4)
      or public.app_matches_assigned_scope(post)
      or public.app_matches_assigned_scope(destination)
    )
  );
