-- Run this in the Supabase SQL Editor after patients.sql.
create table if not exists public.health_measurements (
  id uuid primary key default gen_random_uuid(),
  patient_id text not null references public.patients(patient_id) on delete restrict,
  role text check (role in ('student', 'faculty', 'staff')),
  temperature numeric(4,1),
  systolic numeric,
  diastolic numeric,
  bp_prototype jsonb,
  heart_rate integer,
  spo2 numeric(5,2) check (spo2 >= 0 and spo2 <= 100),
  height numeric(5,1),
  weight numeric(5,1),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists health_measurements_patient_created_idx
  on public.health_measurements (patient_id, created_at desc);

alter table public.health_measurements enable row level security;

create policy "kiosk reads health measurements"
  on public.health_measurements for select to anon using (true);
create policy "kiosk saves health measurements"
  on public.health_measurements for insert to anon with check (true);
create policy "kiosk updates health measurements"
  on public.health_measurements for update to anon using (true) with check (true);
