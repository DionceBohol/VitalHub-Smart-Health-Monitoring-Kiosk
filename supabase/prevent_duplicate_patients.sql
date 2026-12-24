-- Run once in your Supabase SQL Editor to protect simultaneous registrations.
-- This does NOT remove or merge any patient records or measurement history.
-- If existing duplicates are found, the transaction stops without changes.
-- Review those records with clinic staff before retrying this script.

begin;

-- Keep the database comparison consistent across all three identity fields.
create or replace function public.patient_identity_key(value text)
returns text language sql immutable strict parallel safe
set search_path = pg_catalog
as $$ select lower(btrim(regexp_replace(value, '[[:space:]]+', ' ', 'g'))) $$;

-- Show groups needing review. Matching ANY field prevents a new registration.
select field, identity_key, count(*) as record_count
from (
  select 'Patient ID' as field, public.patient_identity_key(patient_id) as identity_key from public.patients
  union all
  select 'Full name', public.patient_identity_key(name) from public.patients
  union all
  select 'Email', public.patient_identity_key(email) from public.patients
) identities
group by field, identity_key having count(*) > 1;

-- Unique indexes enforce the rule even when two devices submit together.
-- Existing duplicates cause an error; do not delete records just to bypass it.
create unique index if not exists patients_patient_id_identity_unique
  on public.patients (public.patient_identity_key(patient_id));
create unique index if not exists patients_name_identity_unique
  on public.patients (public.patient_identity_key(name));
create unique index if not exists patients_email_identity_unique
  on public.patients (public.patient_identity_key(email));

commit;
