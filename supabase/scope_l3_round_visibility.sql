-- Round definitions include NFC/QR credentials and GPS coordinates.
-- Limit visibility to authorized stations; service-role APIs keep manager flows available.
drop policy if exists rounds_select_scoped on public.rounds;
drop policy if exists rounds_select_authenticated on public.rounds;

create policy rounds_select_scoped on public.rounds
for select to authenticated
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

-- Insert/update/delete remain L4-only (unchanged).
