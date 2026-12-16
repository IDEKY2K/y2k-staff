-- Move the staff app's own tables out of `public` into their own `staff` schema, so the Supabase
-- schema visualiser shows the staff app on its own canvas, apart from the shop apps (Sameer, 16 Dec).
-- Shared with the live /directory, so they STAY in public: employees, employee_changes, directory_users,
-- directory_sessions, directory_login_attempts, zite_employee_imports.
-- ALTER ... SET SCHEMA keeps rows, keys, indexes, grants, RLS and foreign keys (also those to public.employees).
-- Before running: add `staff` to Supabase > Project Settings > API > Exposed schemas, and deploy the
-- staff-app function(s) with the matching code straight after, since the old code looks in public.

create schema if not exists staff;
grant usage on schema staff to service_role;
revoke all on schema staff from anon, authenticated;
alter default privileges in schema staff grant all on tables to service_role;
alter default privileges in schema staff grant all on sequences to service_role;

-- Phase 1 leftovers that nothing uses.
alter table if exists public.rota_shifts drop column if exists period_id;
drop table if exists public.rota_periods;

do $$
declare t text;
begin
  foreach t in array array[
    'staff_stores', 'rota_groups', 'rota_group_periods', 'rota_shifts', 'rota_changes',
    'holiday_allowances', 'holiday_bookings', 'sickness_records', 'staff_bank_holidays',
    'clock_events', 'timesheet_weeks',
    'staff_accounts', 'staff_account_sessions', 'staff_account_attempts',
    'staff_sessions', 'staff_login_attempts', 'staff_admin_lock',
    'staff_settings', 'staff_work_settings', 'staff_audit', 'staff_notifications'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I set schema staff', t);
    end if;
  end loop;
end $$;

-- The holiday-earned function follows its tables. (staff_photos_to_shrink stays in public: it reads the
-- directory's photo bucket and the staff-photo-shrink function calls it there.)
do $$
begin
  if to_regprocedure('public.staff_holiday_earned(integer, boolean)') is not null then
    alter function public.staff_holiday_earned(integer, boolean) set schema staff;
    -- Its body calls itself by full name, so point that at the new schema.
    execute replace(pg_get_functiondef('staff.staff_holiday_earned(integer, boolean)'::regprocedure),
                    'public.staff_holiday_earned', 'staff.staff_holiday_earned');
    alter function staff.staff_holiday_earned(integer, boolean) set search_path = staff, public;
    revoke all on function staff.staff_holiday_earned(integer, boolean) from public, anon, authenticated;
  end if;
end $$;
