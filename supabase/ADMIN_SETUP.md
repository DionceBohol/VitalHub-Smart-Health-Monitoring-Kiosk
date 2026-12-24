# Admin login setup

The portal accepts a username and password. There is no signup page. Supabase
Auth stores/verifies the password, and `admin_accounts` is a separate allowlist.
No password is bundled in the application or stored in the allowlist.

## One-time setup (project owner)

1. Run `supabase/admin_access.sql` in the project's Supabase SQL Editor, after
   the existing patients and health_measurements tables have been created.
2. In Supabase Authentication settings, disable **Allow new users to sign up**.
   Keep email/password sign-in enabled. No email delivery is needed for the aliases.
3. In **Authentication > Users > Add user > Create new user**, enter
   `demostaff@admin.vitalhub.invalid` and a unique password.
   Mark this manually provisioned user as email-confirmed (Auto Confirm User).
   This reserved alias is a login identifier, not a real email address.
4. Run the following in SQL Editor to authorize the newly created account:

```sql
insert into public.admin_accounts (user_id, username)
select id, 'demostaff' from auth.users
where lower(email) = 'demostaff@admin.vitalhub.invalid'
on conflict (user_id) do update set username = excluded.username, enabled = true;

select username, enabled from public.admin_accounts where username = 'demostaff';
```

The last query must return one enabled row. If it returns none, create the Auth
user first. Log in through **Admin Portal** using username **DemoStaff** and the
password set in step 3. Usernames are case-insensitive; passwords are not.
The app fails closed until Auth, the RPC, and allowlist are configured.

## Adding or disabling personnel

Repeat steps 3–4 with each username (3–40 lowercase letters, digits, dots,
underscores or hyphens, starting with a letter/digit). The Auth alias must be
`<username>@admin.vitalhub.invalid`. Do not add password columns or use
user-editable Auth metadata to grant admin access. These aliases cannot receive
password-reset mail: the system administrator manages password changes in Auth.

To remove authorization immediately for database requests:

```sql
update public.admin_accounts set enabled = false where username = 'demostaff';
```

The UI rechecks access on navigation, focus and every minute. Already displayed
data cannot be remotely erased from a user's device. Session storage is scoped
to the browser tab and separate from the kiosk client. Use **Sign out** or the
registration sidebar's **Logout** before leaving a shared terminal; navigating
home is not a logout. Password changes and Auth account deletion are managed in
Supabase, not this portal.

## Verification and current limits

- Open `/admin/qr` and `/admin/records` signed out: only login should appear.
- Wrong password: no portal access.
- Valid Auth user without an enabled allowlist row: no portal access.
- Enabled account: registration, record viewing and editing should work.
- Disabled account: subsequent admin database requests must be denied.
- Sign out, then use browser Back or reload: admin data must not mount.
- Run a patient QR scan and submit a measurement to verify kiosk access remains.

This migration revokes anonymous patient inserts/updates/deletes. It deliberately
retains existing anonymous patient/measurement reads and measurement writes
needed by the current kiosk. Therefore it is **not complete patient-data
protection for public hosting**: APIs can still expose data through those anon
policies, and existing local patient caches remain. A separate kiosk/patient
authorization migration is needed before deploying publicly. Never expose a
service-role key in `VITE_*`, and use HTTPS outside local development.

The test account has no special bypass. Replace its test password before real use.
SQL and account provisioning must be applied to the actual project; a successful
frontend build alone does not configure Supabase.

References: [Supabase password auth](https://supabase.com/docs/guides/auth/passwords),
[Auth configuration](https://supabase.com/docs/guides/auth/general-configuration),
[RLS](https://supabase.com/docs/guides/database/postgres/row-level-security).
