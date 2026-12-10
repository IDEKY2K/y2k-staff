-- v2: time-off types and decision reasons, imported history, sickness return-to-work,
-- team membership tweaks for shop rotas, shop details, bank holidays, working patterns and policy settings.
-- Additive only, so the live v1 site keeps working on the same tables.

-- Time off: what kind it is (only 'holiday' uses the allowance), why a request was declined,
-- and where a row came from when it was imported (e.g. the Notion time-off tracker).
alter table holiday_bookings add column if not exists type text not null default 'holiday'
  constraint holiday_bookings_type_check
  check (type in ('holiday', 'day_off', 'unpaid', 'dependants', 'medical', 'bereavement', 'jury', 'other'));
alter table holiday_bookings add column if not exists decision_note text
  constraint holiday_bookings_decision_note_check check (decision_note is null or char_length(decision_note) <= 300);
alter table holiday_bookings add column if not exists source text;
alter table holiday_bookings add column if not exists source_ref text;
create unique index if not exists holiday_bookings_source_ref on holiday_bookings (source, source_ref) where source_ref is not null;
create index if not exists holiday_bookings_dates on holiday_bookings (start_date, end_date) where status in ('approved', 'requested');

-- Sickness: whether the return-to-work chat has happened (dates only, never the reason).
alter table sickness_records add column if not exists rtw_done boolean not null default false;

-- Shop rotas list shop-floor roles at that location. include_ids adds someone else (e.g. cover),
-- exclude_ids hides someone. Teams keep using member_ids.
alter table rota_groups add column if not exists include_ids uuid[] not null default '{}';
alter table rota_groups add column if not exists exclude_ids uuid[] not null default '{}';

-- Shop details (from Square) for the shops screen and, later, clock-in.
alter table staff_stores add column if not exists address text;
alter table staff_stores add column if not exists postcode text;
alter table staff_stores add column if not exists opening_hours jsonb;
alter table staff_stores add column if not exists square_location_id text;

-- Bank holidays (England and Wales).
create table if not exists staff_bank_holidays (
  date date primary key,
  name text not null check (char_length(name) <= 80),
  region text not null default 'england-and-wales'
);

-- How many days a week someone works, and which days usually (0 = Sunday ... 6 = Saturday).
-- Used for counting holiday days, pro-rata allowances and showing office days on the team calendar.
create table if not exists staff_work_settings (
  employee_id uuid primary key references employees (id),
  days_per_week numeric(3, 1) check (days_per_week is null or (days_per_week > 0 and days_per_week <= 7)),
  usual_days smallint[] check (usual_days is null or (usual_days <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[])),
  updated_at timestamptz not null default now(),
  updated_by text
);

-- Company settings, e.g. the holiday policy (key 'holiday_policy').
create table if not exists staff_settings (
  key text primary key check (char_length(key) <= 60),
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);

alter table staff_bank_holidays enable row level security;
alter table staff_work_settings enable row level security;
alter table staff_settings enable row level security;
revoke all on staff_bank_holidays, staff_work_settings, staff_settings from anon, authenticated;

-- The holiday policy from the Managers Manual (Holiday & Time Off), as warnings only.
insert into staff_settings (key, value, updated_by) values ('holiday_policy', jsonb_build_object(
  'ft_days', 28,               -- full-time allowance, including bank holidays
  'ft_days_per_week', 5,
  'deadline_day', 10,          -- ask by the 10th of the month before
  'blackout_from', '12-20',    -- Christmas blackout for shops, 20 Dec to 7 Jan
  'blackout_to', '01-07',
  'max_off_store', 1,          -- one person off per shop at a time
  'max_off_retail', 1,         -- one retail person off across all shops at a time
  'decide_within_days', 7
), 'Policy from the Managers Manual') on conflict (key) do nothing;

insert into staff_bank_holidays (date, name) values
  ('2026-01-01', 'New Year’s Day'), ('2026-04-03', 'Good Friday'), ('2026-04-06', 'Easter Monday'),
  ('2026-05-04', 'Early May bank holiday'), ('2026-05-25', 'Spring bank holiday'), ('2026-08-31', 'Summer bank holiday'),
  ('2026-12-25', 'Christmas Day'), ('2026-12-28', 'Boxing Day (substitute day)'),
  ('2027-01-01', 'New Year’s Day'), ('2027-03-26', 'Good Friday'), ('2027-03-29', 'Easter Monday'),
  ('2027-05-03', 'Early May bank holiday'), ('2027-05-31', 'Spring bank holiday'), ('2027-08-30', 'Summer bank holiday'),
  ('2027-12-27', 'Christmas Day (substitute day)'), ('2027-12-28', 'Boxing Day (substitute day)')
on conflict (date) do nothing;
