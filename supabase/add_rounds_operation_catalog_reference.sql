-- Additive migration. Apply after operation_catalog exists; legacy round text remains intact.
alter table if exists public.rounds
  add column if not exists operation_catalog_id uuid;

do $$
begin
  if to_regclass('public.rounds') is null then
    raise exception 'public.rounds must exist before adding its operation catalog reference';
  end if;

  if to_regclass('public.operation_catalog') is null then
    raise exception 'public.operation_catalog must exist before adding its rounds reference';
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'rounds_operation_catalog_id_fkey'
      and conrelid = 'public.rounds'::regclass
  ) then
    alter table public.rounds
      add constraint rounds_operation_catalog_id_fkey
      foreign key (operation_catalog_id)
      references public.operation_catalog(id)
      on delete restrict;
  end if;
end;
$$;

-- Exact operation/post matching avoids assigning ambiguous historical rounds.
with normalized_catalog as (
  select
    id,
    lower(trim(operation_name)) as operation_name,
    lower(trim(client_name)) as client_name
  from public.operation_catalog
),
matching_rounds as (
  select
    rounds.id,
    min(catalog.id::text)::uuid as operation_catalog_id,
    count(*) as match_count
  from public.rounds rounds
  join normalized_catalog catalog
    on lower(trim(coalesce(rounds.operation_id, ''))) = catalog.operation_name
   and lower(trim(coalesce(nullif(rounds.puesto_base, ''), rounds.post, ''))) = catalog.client_name
  where rounds.operation_catalog_id is null
  group by rounds.id
  having count(*) = 1
)
update public.rounds rounds
set operation_catalog_id = matching_rounds.operation_catalog_id
from matching_rounds
where rounds.id = matching_rounds.id;

create index if not exists idx_rounds_operation_catalog_status
  on public.rounds (operation_catalog_id, status, name);

comment on column public.rounds.operation_catalog_id is
  'Canonical operation_catalog reference. Legacy operation_id and post fields remain for compatibility.';
