-- Existing projects: run this before using the updated app.
-- Renames only; keeps IDs, records, foreign keys, indexes and RLS policies.
begin;

do $$
declare
  target_table text;
begin
  foreach target_table in array array['patients', 'health_measurements'] loop
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = target_table
        and column_name = 'student_id'
    ) then
      if exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = target_table
          and column_name = 'patient_id'
      ) then
        raise exception 'Both ID columns exist on public.%; review before migrating', target_table;
      end if;
      execute format('alter table public.%I rename column student_id to patient_id', target_table);
    elsif not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = target_table
        and column_name = 'patient_id'
    ) then
      raise exception 'Missing patient ID column on public.%', target_table;
    end if;
  end loop;
end $$;

-- Optional existing index names: update labels as well as column definitions.
alter index if exists public.health_measurements_student_created_idx
  rename to health_measurements_patient_created_idx;
alter index if exists public.patients_student_id_identity_unique
  rename to patients_patient_id_identity_unique;

notify pgrst, 'reload schema';
commit;

select table_name, column_name
from information_schema.columns
where table_schema = 'public'
  and table_name in ('patients', 'health_measurements')
  and column_name = 'patient_id'
order by table_name;
