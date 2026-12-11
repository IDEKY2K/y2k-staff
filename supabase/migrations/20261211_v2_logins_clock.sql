-- v2: staff logins and access levels, clock in and out, weekly timesheets, notifications.
-- Staff logins get their own tables (accounts, sessions, sign-in attempts), apart from the admin passcode's
-- staff_sessions and staff_login_attempts, so the live site's function never accepts a staff login and
-- staff typing a wrong password can never lock the admin passcode.
-- Like every staff_* table: RLS on, no policies, nothing granted to anon or authenticated. Only the
-- staff-app function (service role) gets in.

create table public.staff_accounts (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null unique references public.employees(id),
  email text not null check (char_length(email) <= 200),
  password_hash text,                         -- pbkdf2$<iterations>$<salt>$<hash>; null until they set one
  level text not null default 'staff' check (level in ('staff', 'manager', 'hr', 'admin')),
  group_ids uuid[] not null default '{}',     -- the rotas a manager looks after
  pay_access boolean not null default false,  -- only ever for two admins, and only set with the admin passcode
  status text not null default 'invited' check (status in ('invited', 'active', 'off')),
  invite_hash text unique,                    -- sha256 of the one-time link code (the code itself is never stored)
  invite_kind text check (invite_kind in ('invite', 'reset')),
  invite_expires_at timestamptz,
  created_at timestamptz not null default now(),
  created_by text not null,
  updated_at timestamptz not null default now(),
  last_sign_in_at timestamptz
);
create unique index staff_accounts_email_key on public.staff_accounts (lower(email));

create table public.staff_account_sessions (
  token_hash text primary key,
  account_id uuid not null references public.staff_accounts(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index staff_account_sessions_account on public.staff_account_sessions (account_id);

create table public.staff_account_attempts (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  who text,                                   -- sha256 of the email typed (never the email), or 'link'
  ip text,
  ok boolean not null
);
create index staff_account_attempts_at on public.staff_account_attempts (at);

alter table public.clock_events
  add column note text check (note is null or char_length(note) <= 300),
  add column client_id text unique check (client_id is null or char_length(client_id) <= 64),
  add column shift_id uuid,
  add column checked_by text,
  add column checked_at timestamptz,
  add column voided boolean not null default false;
create index clock_events_emp_time on public.clock_events (employee_id, device_at);
create index clock_events_time on public.clock_events (device_at);

alter table public.timesheet_weeks
  add column group_id uuid references public.rota_groups(id),
  add column hours jsonb,                     -- hours worked each day when signed off: {"2026-12-07": 8.5}
  add column rota_hours numeric;

create table public.staff_notifications (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  kind text not null check (kind in ('holiday', 'request', 'rota', 'timesheet', 'other')),
  title text not null check (char_length(title) <= 120),
  body text check (body is null or char_length(body) <= 300),
  link text check (link is null or char_length(link) <= 200),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index staff_notifications_emp on public.staff_notifications (employee_id, created_at desc);

alter table public.staff_accounts enable row level security;
alter table public.staff_account_sessions enable row level security;
alter table public.staff_account_attempts enable row level security;
alter table public.staff_notifications enable row level security;
revoke all on public.staff_accounts, public.staff_account_sessions, public.staff_account_attempts, public.staff_notifications from anon, authenticated;
