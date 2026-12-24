-- Run once in Supabase SQL Editor. Safe to re-run.
-- Preserve decimals and backfill complete prototype pairs only into empty pairs.
begin;

alter table public.health_measurements
  add column if not exists bp_prototype jsonb;

alter table public.health_measurements
  alter column systolic type numeric using systolic::numeric,
  alter column diastolic type numeric using diastolic::numeric;

with saved_bp as (
  select id,
    case when jsonb_typeof(bp_prototype->'systolic') = 'number'
      then (bp_prototype->>'systolic')::numeric end as sys,
    case when jsonb_typeof(bp_prototype->'diastolic') = 'number'
      then (bp_prototype->>'diastolic')::numeric end as dia
  from public.health_measurements
  where systolic is null and diastolic is null
    and bp_prototype->>'source' = 'bp_esp32_prototype'
    and bp_prototype->'clinicalValidated' = 'false'::jsonb
    and (bp_prototype->'algorithmValid' = 'true'::jsonb
      or bp_prototype->'algorithmValid' = 'null'::jsonb)
)
update public.health_measurements as measurements
set systolic = saved_bp.sys, diastolic = saved_bp.dia
from saved_bp
where measurements.id = saved_bp.id
  and measurements.systolic is null and measurements.diastolic is null
  and saved_bp.sys > 0 and saved_bp.dia > 0;

-- Keep bp_prototype: it identifies the source and validation status.
notify pgrst, 'reload schema';
commit;
