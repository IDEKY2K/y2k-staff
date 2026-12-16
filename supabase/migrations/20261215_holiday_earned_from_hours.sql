-- Part-timers earn holiday from the hours they work (Sameer, 15 Dec 2026), not from an average week.
-- Earned hours = 12.07% of hours worked (the statutory rate for irregular hours: 5.6 weeks / 46.4 weeks).
-- Shown in days: earned hours / their own average day, to the nearest half day, never more than full time.
-- Hours worked = shifts on PUBLISHED shop rotas, office days on the rota (rota_changes) and set hours, up to
-- yesterday, leaving out days booked as approved leave or sickness. (Clock-ins take over once they're in use.)
-- Only rows this owns are touched: basis 'hours'. HR setting an allowance by hand makes it basis 'days'.
create or replace function public.staff_holiday_earned(p_year int, p_apply boolean default false)
returns table (employee_id uuid, hours_worked numeric, days_worked int, earned_hours numeric, earned_days numeric)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Europe/London')::date;
  v_from date := make_date(p_year, 1, 1);
  v_to date := least(make_date(p_year, 12, 31), v_today - 1);
  v_cap numeric := coalesce((select (value->>'ft_days')::numeric from staff_settings where key = 'holiday_policy'), 28);
begin
  return query
  with pt as (select e.id from employees e where e.active and e.working_pattern = 'Part-time'),
  shop as (
    select s.employee_id, s.shift_date d, extract(epoch from (s.end_time - s.start_time)) / 3600.0 - coalesce(s.break_minutes, 0) / 60.0 h
    from rota_shifts s join rota_group_periods p on p.group_id = s.group_id and s.shift_date between p.start_date and p.end_date and p.status = 'published'
    join rota_groups g on g.id = s.group_id and g.rota_mode = 'shifts'
    where s.shift_date between v_from and v_to and s.employee_id in (select id from pt)
  ),
  chg as (
    select c.employee_id, c.day d, extract(epoch from (c.end_time - c.start_time)) / 3600.0 - coalesce(c.break_minutes, 0) / 60.0 h
    from rota_changes c where c.start_time is not null and c.day between v_from and v_to and c.employee_id in (select id from pt)
  ),
  setd as (
    select w.employee_id, x::date d,
      extract(epoch from ((j->>'e')::time - (j->>'s')::time)) / 3600.0 - coalesce((j->>'b')::numeric, 0) / 60.0 h
    from staff_work_settings w
    cross join generate_series(v_from, v_to, interval '1 day') x
    cross join lateral (select w.hours -> extract(dow from x)::int::text j) q
    where w.employee_id in (select id from pt) and w.hours is not null and j is not null and j ? 's' and j ? 'e'
      and not exists (select 1 from rota_changes c where c.employee_id = w.employee_id and c.day = x::date)
      and not exists (select 1 from staff_bank_holidays b where b.date = x::date)
  ),
  alld as (select * from shop union all select * from chg union all select * from setd),
  worked as (
    select a.employee_id, a.d, sum(greatest(a.h, 0)) h from alld a
    where not exists (select 1 from holiday_bookings hb where hb.employee_id = a.employee_id and hb.status = 'approved' and a.d between hb.start_date and hb.end_date)
      and not exists (select 1 from sickness_records sr where sr.employee_id = a.employee_id and a.d between sr.start_date and coalesce(sr.end_date, v_today))
    group by 1, 2
  ),
  tot as (select pt.id, coalesce(sum(w.h), 0)::numeric h, count(w.d)::int n from pt left join worked w on w.employee_id = pt.id group by pt.id)
  select t.id, round(t.h, 2), t.n, round(t.h * 0.1207, 2),
    least(v_cap, case when t.n = 0 then 0 else round(t.h * 0.1207 / (t.h / t.n) * 2) / 2 end)
  from tot t;

  if p_apply then
    insert into holiday_allowances as a (employee_id, year, days, hours, basis, updated_at, updated_by)
    select r.employee_id, p_year, r.earned_days, r.earned_hours, 'hours', now(), 'Earned from hours worked (12.07%)'
    from public.staff_holiday_earned(p_year, false) r
    on conflict (employee_id, year) do update set days = excluded.days, hours = excluded.hours, updated_at = now(), updated_by = excluded.updated_by
    where a.basis = 'hours' and (a.days is distinct from excluded.days or a.hours is distinct from excluded.hours);
  end if;
end $$;
revoke all on function public.staff_holiday_earned(int, boolean) from public, anon, authenticated;
