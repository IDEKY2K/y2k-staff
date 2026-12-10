-- Phase 2 (rota): location type and per-store warning rules. Applied 10 Dec 2026 as staff_phase2_rota_settings.
-- Warnings only, never blocks (Sameer, 10 Dec). Empty value = that warning is off.
alter table public.staff_stores
  add column if not exists kind text not null default 'store' check (kind in ('store','head_office','wholesale')),
  add column if not exists warn_max_days integer default 5,
  add column if not exists warn_weekend_off boolean not null default true,
  add column if not exists warn_max_week_hours numeric,
  add column if not exists warn_min_rest_hours numeric default 11;
update public.staff_stores set kind = 'head_office' where name = 'Cricklewood';
update public.staff_stores set kind = 'wholesale' where name = 'London Fields';
alter table public.rota_shifts drop constraint if exists rota_shifts_times;
alter table public.rota_shifts add constraint rota_shifts_times check (end_time > start_time);
