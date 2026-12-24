-- Run after patients.sql and health_measurements.sql in Supabase SQL Editor.
-- Passwords belong in Supabase Authentication > Users, NEVER in this table.
begin;
create table if not exists public.admin_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9][a-z0-9._-]{2,39}$'),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.admin_accounts enable row level security;
revoke all on public.admin_accounts from public, anon, authenticated;
-- Only the project administrator/SQL Editor or a trusted backend can manage it.
grant all on public.admin_accounts to service_role;

create or replace function public.is_portal_admin()
returns boolean language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_accounts a
    join auth.users u on u.id = a.user_id
    where a.user_id = (select auth.uid()) and a.enabled
      and lower(u.email) = a.username || '@admin.vitalhub.invalid'
  );
$$;
revoke all on function public.is_portal_admin() from public, anon;
grant execute on function public.is_portal_admin() to authenticated;

-- Remove the supplied anonymous patient-management permissions.
drop policy if exists "kiosk registers patients" on public.patients;
drop policy if exists "kiosk updates patients" on public.patients;
revoke insert, update, delete on public.patients from anon;
grant select, insert, update on public.patients to authenticated;
drop policy if exists "portal admins manage patients" on public.patients;
create policy "portal admins manage patients" on public.patients
  for all to authenticated using (public.is_portal_admin())
  with check (public.is_portal_admin());
-- Restrictive policy also prevents an unrelated permissive policy granting staff access.
drop policy if exists "require portal admin for authenticated patients" on public.patients;
create policy "require portal admin for authenticated patients" on public.patients
  as restrictive for all to authenticated using (public.is_portal_admin())
  with check (public.is_portal_admin());

grant select on public.health_measurements to authenticated;
drop policy if exists "portal admins read measurements" on public.health_measurements;
create policy "portal admins read measurements" on public.health_measurements
  for select to authenticated using (public.is_portal_admin());
drop policy if exists "require portal admin for authenticated measurements" on public.health_measurements;
create policy "require portal admin for authenticated measurements" on public.health_measurements
  as restrictive for all to authenticated using (public.is_portal_admin())
  with check (public.is_portal_admin());
commit;

-- IMPORTANT: Existing anonymous kiosk SELECT policies and measurement writes
-- are unchanged. This protects admin membership and patient-management writes,
-- NOT all patient data. Replace kiosk access with scoped authorization before
-- public hosting. Do not rerun old anonymous-write grants after this migration.
