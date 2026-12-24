-- Run in Supabase SQL Editor before deploying the SpO2-enabled app.
-- Keeps existing readings, permissions, and policies unchanged.
alter table public.health_measurements
  add column if not exists spo2 numeric(5,2)
  check (spo2 >= 0 and spo2 <= 100);

-- Make the column available to the REST API immediately after migration.
notify pgrst, 'reload schema';
