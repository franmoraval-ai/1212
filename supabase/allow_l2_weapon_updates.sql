alter table public.weapons enable row level security;

drop policy if exists weapons_update_manager on public.weapons;

create policy weapons_update_manager on public.weapons
for update to authenticated
using (public.app_is_active_user() and public.app_is_role(2))
with check (public.app_is_active_user() and public.app_is_role(2));