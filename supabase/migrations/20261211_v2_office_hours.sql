-- v2: office teams work set hours. Shops still build a rota each month; every other team is an office team,
-- where each person has set hours a week and the rota only holds changes for a day (other hours, or off).
-- Additive only: the live site's function doesn't read either of these.

-- A person's set hours, by weekday (0 = Sunday): {"1": {"s": "08:00", "e": "16:30", "b": 30}, ...}.
-- Null: not set yet. {}: no set hours (only their time off shows).
alter table public.staff_work_settings add column if not exists hours jsonb
  check (hours is null or jsonb_typeof(hours) = 'object');

-- One change per person per day, made on an office team's rota. No start time = off that day.
create table if not exists public.rota_changes (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  day date not null,
  group_id uuid references public.rota_groups(id),
  start_time time,
  end_time time,
  break_minutes integer check (break_minutes is null or break_minutes between 0 and 240),
  note text check (note is null or char_length(note) <= 200),
  updated_at timestamptz not null default now(),
  updated_by text,
  unique (employee_id, day),
  check ((start_time is null and end_time is null) or (start_time is not null and end_time is not null and end_time > start_time))
);
create index if not exists rota_changes_day on public.rota_changes (day);
alter table public.rota_changes enable row level security;
revoke all on public.rota_changes from anon, authenticated;
