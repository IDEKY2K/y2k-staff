-- Y2K staff system, phase 1 foundation. New tables only; nothing existing is changed.
-- Same pattern as the directory: RLS on, no policies, no grants to anon/authenticated.
-- The staff-app edge function (service role) is the only way in.

create table public.staff_stores (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  lat double precision,
  lng double precision,
  radius_m integer not null default 150 check (radius_m between 25 and 2000),
  sort integer not null default 100,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.staff_stores is 'Stores for rota and clock-in geofence. name matches employees.location.';

-- Single-row lock for the admin-only phase (phases 1 to 3). Only a PBKDF2 hash is stored.
create table public.staff_admin_lock (
  id integer primary key default 1 check (id = 1),
  passcode_hash text not null,
  set_at timestamptz not null default now()
);
create table public.staff_sessions (
  token_hash text primary key,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table public.staff_login_attempts (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  ok boolean not null,
  ip text
);
create index on public.staff_login_attempts (at);

-- Audit: who did what. Field names only, never values.
create table public.staff_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor text not null,
  action text not null,
  entity text not null,
  entity_id text,
  fields text[]
);
create index on public.staff_audit (at desc);

-- Rota (phase 2). A period is usually a fiscal month for one store.
create table public.rota_periods (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.staff_stores(id),
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  label text,
  status text not null default 'draft' check (status in ('draft','published')),
  published_at timestamptz,
  published_by text,
  created_at timestamptz not null default now(),
  unique (store_id, start_date)
);
create table public.rota_shifts (
  id uuid primary key default gen_random_uuid(),
  period_id uuid references public.rota_periods(id) on delete cascade,
  store_id uuid not null references public.staff_stores(id),
  employee_id uuid not null references public.employees(id),
  shift_date date not null,
  start_time time not null,
  end_time time not null,
  break_minutes integer check (break_minutes between 0 and 240),
  note text check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text
);
create index on public.rota_shifts (store_id, shift_date);
create index on public.rota_shifts (employee_id, shift_date);

-- Holiday (phase 3). Holiday year = calendar year (1 Jan to 31 Dec).
create table public.holiday_allowances (
  employee_id uuid not null references public.employees(id),
  year integer not null check (year between 2024 and 2100),
  days numeric(5,2),
  hours numeric(6,2),
  basis text not null default 'days' check (basis in ('days','hours','accrual')),
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (employee_id, year)
);
create table public.holiday_bookings (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  days numeric(5,2),
  hours numeric(6,2),
  status text not null default 'requested' check (status in ('requested','approved','declined','cancelled')),
  requested_at timestamptz not null default now(),
  decided_by text,
  decided_at timestamptz
);
create index on public.holiday_bookings (employee_id, start_date);

-- Sickness (phase 3). Dates only: no medical details are stored.
create table public.sickness_records (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  start_date date not null,
  end_date date check (end_date is null or end_date >= start_date),
  fit_note boolean not null default false,
  created_at timestamptz not null default now(),
  created_by text
);
create index on public.sickness_records (employee_id, start_date);

-- Clock in/out (phase 5). Location only at the moment of clocking, never tracked.
create table public.clock_events (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  store_id uuid references public.staff_stores(id),
  kind text not null check (kind in ('in','out')),
  device_at timestamptz not null,
  received_at timestamptz not null default now(),
  lat double precision,
  lng double precision,
  accuracy_m integer,
  distance_m integer,
  inside_fence boolean,
  offline boolean not null default false,
  source text not null default 'phone' check (source in ('phone','manager')),
  corrected_by text,
  reason text check (char_length(reason) <= 200)
);
create index on public.clock_events (employee_id, device_at);

-- Weekly timesheets (phase 5). Weeks start Monday.
create table public.timesheet_weeks (
  employee_id uuid not null references public.employees(id),
  week_start date not null check (extract(isodow from week_start) = 1),
  status text not null default 'open' check (status in ('open','signed_off')),
  signed_by text,
  signed_at timestamptz,
  primary key (employee_id, week_start)
);

do $$ declare t text; begin
  foreach t in array array['staff_stores','staff_admin_lock','staff_sessions','staff_login_attempts','staff_audit',
    'rota_periods','rota_shifts','holiday_allowances','holiday_bookings','sickness_records','clock_events','timesheet_weeks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Stores, from the locations already used in the directory. Map pins are set later on the Admin screen.
insert into public.staff_stores (name, sort) values
  ('Cricklewood', 1), ('Brick Lane Mens', 2), ('Brick Lane Womens', 3), ('Brighton', 4),
  ('Leeds', 5), ('London Fields', 6), ('Mssy', 7), ('Notting Hill', 8);
