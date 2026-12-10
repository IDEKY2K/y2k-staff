-- Phase 3 (brought forward, 10 Dec 2026): how each group is rota'd, plus holiday/sickness indexes.
-- shops = 'shifts' (timed shifts), the stock team = 'days' (in/off by day), office teams = 'none'
-- (no rota; holidays and sickness only). Applied in Supabase as staff_phase3_rota_modes_holidays.
alter table public.rota_groups
  add column if not exists rota_mode text not null default 'shifts'
  check (rota_mode in ('shifts', 'days', 'none'));

-- Team modes are set per group in the database (stock team = 'days', other head-office teams = 'none').
update public.rota_groups set rota_mode = 'none' where kind = 'team' and rota_mode = 'shifts' and name <> 'Stock team';
update public.rota_groups set rota_mode = 'days' where kind = 'team' and name = 'Stock team';

alter table public.holiday_bookings add column if not exists created_by text;

create index if not exists holiday_bookings_dates on public.holiday_bookings (start_date, end_date);
create index if not exists holiday_bookings_emp on public.holiday_bookings (employee_id, start_date);
create index if not exists sickness_records_dates on public.sickness_records (start_date, end_date);
create index if not exists sickness_records_emp on public.sickness_records (employee_id, start_date);
