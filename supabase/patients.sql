-- Run this once in the Supabase SQL Editor for your project.
-- Then run prevent_duplicate_patients.sql to enforce unique names/emails/IDs.
create table if not exists public.patients (
  patient_id text primary key,
  name text not null,
  email text not null,
  dob date not null,
  qr_id text not null unique,
  registered_at timestamptz not null default now(),
  contact text,
  gender text,
  department text,
  role text check (role in ('student', 'faculty', 'staff'))
);

alter table public.patients enable row level security;

-- The kiosk currently has no staff sign-in, so it needs these access policies.
-- Before using this with real patient data, add Supabase Auth and replace these
-- policies with authenticated, role-based policies.
create policy "kiosk reads registered patients"
  on public.patients for select to anon using (true);
create policy "kiosk registers patients"
  on public.patients for insert to anon with check (true);
create policy "kiosk updates patients"
  on public.patients for update to anon using (true) with check (true);
