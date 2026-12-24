-- Run once in Supabase SQL Editor. Existing measurements and policies stay intact.
-- JSON preserves decimal BP values and explicit source/validation metadata.
alter table public.health_measurements
  add column if not exists bp_prototype jsonb;

comment on column public.health_measurements.bp_prototype is
  'Unvalidated ESP32 prototype systolic/diastolic readings with source and algorithm-quality metadata. Not a clinical BP measurement.';

notify pgrst, 'reload schema';
