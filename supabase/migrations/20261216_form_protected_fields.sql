-- The Zite new-starter form can't overwrite HR fields any more (16 Dec 2026, Sameer: "build protected fields").
-- The form is what the person says; Admin is the truth.
--  * Someone already in the directory: their own details (contact, photo, pronouns, birthday, emergency contact,
--    skills) still sync straight in. A protected field the form disagrees on is held back and saved here as a
--    suggestion, which admin or HR accepts or keeps in Admin > Form updates.
--  * A new starter (no profile yet) gets everything from the form, plus one "check the new starter" item here,
--    so someone looks at their pattern, title, shop and start date once.
--  * An old profile (old_profile = true) is the catch-up Sameer asked for on 11 Dec: the form replaces it all.
-- Done in the database, so it works whichever function writes: the zite-employee-sync function lives in
-- the y2k-restocks repo and is not changed. It always writes with updated_by = 'Zite form'; nothing else does.
-- Lives in public (not the staff schema) because it guards the employees table shared with the live directory.

create table if not exists public.employee_form_suggestions (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id),
  field text not null,                 -- an employees column, or 'new_starter'
  form_value jsonb,                    -- what the form said (for new_starter: all their protected fields)
  record_value jsonb,                  -- what the record held then
  source text not null default 'Zite form',
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'kept', 'replaced', 'checked')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by text
);
create index if not exists employee_form_suggestions_pending on public.employee_form_suggestions (created_at) where status = 'pending';
alter table public.employee_form_suggestions enable row level security;
revoke all on public.employee_form_suggestions from anon, authenticated;

-- The fields a form must never overwrite on an existing profile. Anything feeding pay, holiday, rotas,
-- the org chart, logins or the timesheet's legal name. (The staff app's form_decide uses the same list.)
create or replace function public.employee_protected_fields() returns text[]
language sql immutable set search_path = '' as $$
  select array['full_name', 'job_title', 'function', 'sub_function', 'seniority', 'location', 'additional_locations',
    'line_manager_ids', 'start_date', 'employment_type', 'working_pattern', 'work_email', 'probation_end_date',
    'last_role_change_date', 'role_status', 'active']
$$;

create or replace function public.employees_form_guard() returns trigger
language plpgsql set search_path = '' as $$
declare
  o jsonb; n jsonb; f text; held jsonb := '{}'::jsonb; snap jsonb := '{}'::jsonb;
begin
  if new.updated_by is distinct from 'Zite form' then return new; end if;
  n := to_jsonb(new);

  if tg_op = 'INSERT' then          -- AFTER INSERT: a new starter
    foreach f in array public.employee_protected_fields() loop
      if f <> 'active' and n->f is not null and n->f not in ('null'::jsonb, '[]'::jsonb) then snap := snap || jsonb_build_object(f, n->f); end if;
    end loop;
    insert into public.employee_form_suggestions (employee_id, field, form_value) values (new.id, 'new_starter', snap);
    return null;
  end if;

  if coalesce(old.old_profile, false) then return new; end if;   -- old profile: the form replaces it
  o := to_jsonb(old);
  foreach f in array public.employee_protected_fields() loop
    if n->f is distinct from o->f and n->f is not null and n->f <> 'null'::jsonb then
      update public.employee_form_suggestions set status = 'replaced', decided_at = now(), decided_by = 'newer form'
        where employee_id = new.id and field = f and status = 'pending';
      insert into public.employee_form_suggestions (employee_id, field, form_value, record_value)
        values (new.id, f, n->f, coalesce(o->f, 'null'::jsonb));
      held := held || jsonb_build_object(f, coalesce(o->f, 'null'::jsonb));
    end if;
  end loop;
  if held <> '{}'::jsonb then
    if held ? 'line_manager_ids' then held := held || jsonb_build_object('line_manager_id', o->'line_manager_id'); end if;
    new := jsonb_populate_record(new, held);
  end if;
  return new;
end $$;

-- "employees_0..." runs before employees_sync_managers / employees_sync_birthday (triggers fire by name).
create or replace trigger employees_0_form_guard before update on public.employees
  for each row execute function public.employees_form_guard();
create or replace trigger employees_form_new_starter after insert on public.employees
  for each row execute function public.employees_form_guard();
