-- Patient classification only; this does NOT grant admin permissions.
-- Existing records stay NULL until their actual role is supplied.
begin;

alter table public.patients
  add column if not exists role text;
alter table public.health_measurements
  add column if not exists role text;

alter table public.patients
  drop constraint if exists patients_role_check;
alter table public.patients
  add constraint patients_role_check
  check (role in ('student', 'faculty', 'staff'));

alter table public.health_measurements
  drop constraint if exists health_measurements_role_check;
alter table public.health_measurements
  add constraint health_measurements_role_check
  check (role in ('student', 'faculty', 'staff'));

comment on column public.patients.role is
  'Patient classification: student, faculty or staff; not an authorization role.';
comment on column public.health_measurements.role is
  'Patient role recorded with the check-up. NULL means not specified.';

notify pgrst, 'reload schema';
commit;
