-- Applied in Supabase as staff_phase2b_rota_groups (10 Dec 2026).
-- Rotas are kept per group: each shop (location based) and each head-office team.
create table public.rota_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('shop','team')),
  store_id uuid not null references public.staff_stores(id),   -- shop, or the team's usual location
  member_ids uuid[] not null default '{}',                     -- teams only; shops use employees.location
  setup jsonb,                                                 -- Rota Builder / Planner setup (needs, hours, rules, requests, tool)
  sort integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.rota_group_periods (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.rota_groups(id),
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  status text not null default 'draft' check (status in ('draft','published')),
  published_at timestamptz,
  published_by text,
  saved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (group_id, start_date)
);
alter table public.rota_shifts add column if not exists group_id uuid references public.rota_groups(id);
create index if not exists rota_shifts_group_date on public.rota_shifts (group_id, shift_date);

alter table public.rota_groups enable row level security;
alter table public.rota_group_periods enable row level security;
revoke all on public.rota_groups, public.rota_group_periods from anon, authenticated;

-- Seed: one group per shop, then the head-office teams from the directory's function field.
insert into public.rota_groups (name, kind, store_id, sort)
select name, 'shop', id, sort from public.staff_stores where kind = 'store' order by sort;

insert into public.rota_groups (name, kind, store_id, member_ids, sort)
select 'Stock team', 'team', s.id,
  coalesce((select array_agg(e.id order by e.full_name) from public.employees e where e.active and e.function = 'HO - Stock' and coalesce(e.sub_function,'') <> 'VM'), '{}'), 101
from public.staff_stores s where s.name = 'Cricklewood';
insert into public.rota_groups (name, kind, store_id, member_ids, sort)
select 'Marketing', 'team', s.id,
  coalesce((select array_agg(e.id order by e.full_name) from public.employees e where e.active and e.function = 'HO - Marketing'), '{}'), 102
from public.staff_stores s where s.name = 'Cricklewood';
insert into public.rota_groups (name, kind, store_id, member_ids, sort)
select 'Wholesale', 'team', s.id,
  coalesce((select array_agg(e.id order by e.full_name) from public.employees e where e.active and e.function = 'Wholesale'), '{}'), 103
from public.staff_stores s where s.name = 'London Fields';
insert into public.rota_groups (name, kind, store_id, member_ids, sort)
select 'Founder team', 'team', s.id,
  coalesce((select array_agg(e.id order by e.full_name) from public.employees e where e.active and e.function = 'Founder Team'), '{}'), 104
from public.staff_stores s where s.name = 'Cricklewood';
-- Retail people based at head office
insert into public.rota_groups (name, kind, store_id, member_ids, sort)
select 'Retail head office', 'team', s.id,
  coalesce((select array_agg(e.id order by e.full_name) from public.employees e where e.active and e.location = 'Cricklewood'
    and (e.function = 'Retail' or (e.function = 'HO - Stock' and e.sub_function = 'VM'))), '{}'), 100
from public.staff_stores s where s.name = 'Cricklewood';
