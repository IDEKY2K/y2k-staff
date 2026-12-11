# Y2K Staff

One staff system for Y2K Vintage: directory, rota, holiday and sickness, clock-in, weekly timesheets and payroll export.
Its own Vercel site, separate from the restock app. It uses the same Supabase project as the staff directory.

The build plan is in the project's plan doc. Phases 1 to 3 are built (foundation, rota, holiday and sickness).
Branch `v2` is the reworked version for review; `main` stays the live site until Sameer approves v2.

## How it fits together

```
index.html + js/app.js (shell, lock screen, profile panel)
js/tabs/<tab>.js        loaded only when that tab is opened
   | POST {action, ...} with Bearer session token
   v
Supabase Edge Function  staff-app   (own auth, verify_jwt off, service role)
   v
Postgres: employees (shared with the directory) + staff_*, rota_*, holiday_*, sickness_records,
clock_events, timesheet_weeks. RLS on, no policies, no grants to anon/authenticated.
```

- No framework and no build step. A push to `main` deploys the live site; any other branch gets a Vercel preview link.
- `js/forms.js` (shared add-time-off and profile forms) and `js/overview.js` (the company calendar) load on demand
  through `Y.need()`, so a tab only pays for what it uses.
- Nothing personal is stored in the browser. Only the lock session token (7 days) is kept, and Lock clears it,
  plus layout choices with no data in them: `staff.people.view/cols/group/zoom` and `staff.rota.overview`.

## Lock screen (phases 1 to 3)

- Only Sameer can open the site until staff logins arrive in phase 4.
- First visit shows a one-time setup screen. It asks for Sameer's current directory passcode, then a new passcode of at
  least 16 characters with upper and lower case, a number and a symbol. Only a PBKDF2 hash is stored (`staff_admin_lock`).
- 5 wrong tries in 15 minutes locks it for 15 minutes. Changing the passcode signs out every other device.

## Files

- `supabase/migrations/` the schema, as applied to the shared project.
- `supabase/functions/staff-app/index.ts` the API.
- `tests/shots.mjs` Playwright screenshots on mocked data, run before each push.

## Screens (v2)

- **My page**: details, holiday left/used/waiting, sick days, next four weeks from published rotas, request time off
  (any leave type), with the rules shown beside the form.
- **People**: Cards (A to Z), Grid (sortable, pick columns, group by shop or team, edit in place) and Org chart
  (from `line_manager_ids`, zoom and fit; on phones an indented list with each team folding open, and the filters
  fold behind one button). Profile panel with edit form, managers, photo and change history.
- **Rota**: Everyone, All shops or Head office calendar (week with times, or month), who's in today, next month's
  rota deadlines and warnings. Every team is listed: shops are shift rotas, Stock team is a days grid,
  other teams are time-off only, so the office still shows who is off.
- **Time off**: Requests (approve or decline with a reason, clash and allowance checks), Calendar, Balances
  (allowance, taken, booked, asked, left, other leave), Sickness (dates only, back-to-work chats to do). Eight leave types.
- **Admin**: Teams and rotas (members, extra people, people left out, archive), Shops and offices (address,
  opening hours, Square location), Holiday rules, Bank holidays, Working patterns (days a week, usual days), Passcode.

## Data and rules

- One function serves `main` and `v2`. New actions only add; old ones keep their shape, so the live site keeps working.
- Holiday rules live in `staff_settings` (key `holiday_policy`) and are edited in Admin: full-time days, part-time
  pro rata, ask-by day, shop blackout dates, people off at once, reply within days, bank holidays for office staff.
- `staff_bank_holidays` (England and Wales) and `staff_work_settings` (days a week and usual days per person)
  drive allowances, the calendar hatching and the "usual day" marks.
- `holiday_bookings.source` is `notion` for rows imported from the Notion time-off tracker, with `source_ref` set to
  the Notion page so a row is never imported twice. Bookings made in the app leave it empty.
- Pay, bank, NI and passport data are never stored here.

