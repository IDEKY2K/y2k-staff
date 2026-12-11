-- v2: everything that was fixed in code becomes a setting an admin changes in the app (11 Dec 2026).
-- Settings live in staff_settings (one row per area: roles, leave_types, clock, profile, bank_holidays,
-- holiday_policy), each over a preset in the function that is how the company works today.
-- Kinds of time off an admin adds are stored as type 'other' plus their own leave_key, so the eight
-- built-in kinds, and the live site that only knows those, keep working.
alter table public.holiday_bookings add column if not exists leave_key text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'holiday_bookings_leave_key_check') then
    alter table public.holiday_bookings add constraint holiday_bookings_leave_key_check
      check (leave_key is null or (type = 'other' and leave_key ~ '^[a-z][a-z0-9_]{1,30}$'));
  end if;
end $$;
create index if not exists holiday_bookings_leave_key_idx on public.holiday_bookings (leave_key) where leave_key is not null;
