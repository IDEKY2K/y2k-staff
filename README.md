# Y2K Staff

One staff system for Y2K Vintage: directory, rota, holiday and sickness, clock-in, weekly timesheets and payroll export.
Its own Vercel site, separate from the restock app. It uses the same Supabase project as the staff directory.

The build plan is in the project's plan doc. Phases 1 to 3 are built (foundation, rota, holiday and sickness).
Branch `v2` is the reworked version for review, and also has phases 4 to 6: staff logins and access levels,
clock in and out, weekly timesheets and monthly payroll hours. `main` stays the live site until Sameer approves v2.

## How it fits together

```
index.html + js/app.js (shell, lock screen, profile panel)
js/tabs/<tab>.js        loaded only when that tab is opened
   | POST {action, ...} with Bearer session token
   v
Supabase Edge Function  staff-app (main) / staff-app-v2 (branch v2)   (own auth, verify_jwt off, service role)
   v
Postgres: employees (shared with the directory) + staff_*, rota_*, holiday_*, sickness_records,
clock_events, timesheet_weeks. RLS on, no policies, no grants to anon/authenticated.
```

- No framework and no build step. A push to `main` deploys the live site; any other branch gets a Vercel preview link.
- `js/forms.js` (shared add-time-off and profile forms) and `js/overview.js` (the company calendar) load on demand
  through `Y.need()`, so a tab only pays for what it uses.
- Nothing personal is kept in the browser beyond what clocking in needs: the session token (`staff.token`),
  clock-ins saved with no signal until they send (`staff.clockq`, with the phone's position, removed once sent; the
  server keeps only the distance), and today's shift for the clock page (`staff.clockst`). Plus layout choices with
  no data in them: `staff.people.view/cols/group/zoom` and `staff.rota.overview`. Signing out clears the token.

## Signing in

- **Admin passcode** (Sameer). First visit shows a one-time setup screen. It asks for Sameer's current directory
  passcode, then a new passcode of at least 16 characters with upper and lower case, a number and a symbol. Only a
  PBKDF2 hash is stored (`staff_admin_lock`). 5 wrong tries in 15 minutes locks it for 15 minutes. Sessions last 7 days.
  Changing the passcode signs out every other device. Only the passcode can make admins, switch on pay, or "View as" someone (read only).
- **Staff logins** (v2). Email and a password the person chooses (10+ characters, letters and a number), stored as
  PBKDF2-SHA256 with 600,000 rounds in `staff_accounts`. The admin makes a one-time invite or reset link in
  Admin > Logins and access (7 days; only its SHA-256 is stored) and sends it themselves: nothing is emailed.
  5 wrong tries per email and 30 per address in 15 minutes. Sessions: 12 hours, or 60 days with "keep me signed in".
- **Levels**: staff (themselves and the rotas they're on, once published), manager (the rotas ticked for them and
  everyone below them in the reporting lines; never their own hours or time off), HR (everyone, edits profiles,
  payroll hours), admin (everything). Pay is a separate switch, admins only, and the Pay page has no data yet.
  The page hides what a level can't use; the function checks every action again.

## Files

- `supabase/migrations/` the schema, as applied to the shared project.
- `supabase/functions/staff-app/index.ts` the API, `logic.ts` its pure rules (London time, clock-in pairs, lateness,
  passwords) with `logic_test.ts`.
- `tests/api/run.ts` runs the real function against an in-memory fake of Supabase (`fake_supabase.ts`, columns from
  `schema.json`): `deno run --allow-env --allow-read --import-map=tests/api/import_map.json tests/api/run.ts`.
- `tests/api/serve.ts` serves the same function on 127.0.0.1:8787 with a made-up company (no real names), and
  `tests/app-shots.mjs` takes screenshots of every level on desktop and phone against it.
- `tests/shots.mjs` older Playwright screenshots on mocked data.

## Screens (v2)

- **My page**: details, holiday left/used/waiting, sick days, next four weeks from published rotas, request time off
  (any leave type), with the rules shown beside the form.
- **People**: Cards (A to Z), Grid (sortable, pick columns, group by shop or team, edit in place) and Org chart
  (from `line_manager_ids`, zoom and fit; on phones an indented list with each team folding open, and the filters
  fold behind one button). Profile panel with edit form, managers, photo and change history.
- **Rota**: Everyone, All shops or Head office calendar (week with times, or month), who's in today, next month's
  rota deadlines and warnings. Shops are shift rotas (Builder or Planner, saved then published). Head office teams
  work set hours: each person's usual week fills their rota by itself, and a day that's different (other hours,
  or off) is changed on the rota with a note. People whose hours aren't set yet show faded until someone sets
  them or uses the team's hours.
- **Time off**: Requests (approve or decline with a reason, clash and allowance checks), Calendar, Balances
  (allowance, taken, booked, asked, left, other leave), Sickness (dates only, back-to-work chats to do). Eight leave types.
- **Today** (HR and admin) and **My team** (managers): who's in, late, not in yet, away from the shop or off, and a
  "needs a look" list with one-tap actions (mark as sick, that's fine, add the missing time). My team also shows
  holiday requests waiting and last week's timesheet.
- **Clock in** (everyone with a shift): big clock-in button, distance from the shop, a note to the manager when away
  or with no location, saved on the phone with no signal and sent later with the time it happened.
- **All timesheets** (anyone with more than one rota): every rota by week, or every person by week, with hours, late days,
  what's signed, waiting or has things to check; Weeks or a calendar Month (weeks cut at the month end, month totals);
  filter, find someone, Excel; click a week to open it (`ts_all`). One rota also has a Month view, every day of the month.
- **Timesheets**: one rota, one week; one number per day, a short "to check" list with fixes, sign off, Excel.
- **Payroll** (HR and admin): a calendar month of hours from signed weeks (weeks across months split by day),
  holiday, sick, unpaid and late days, which rotas still need signing, Excel. **Pay** is locked and empty.
- **Admin**: Teams and rotas (members, extra people, people left out, archive), Shops and offices (address,
  opening hours, Square location), Holiday rules, Bank holidays, Working patterns (days a week, usual days, set hours),
  Logins and access (invite, level, rotas, reset, turn off, who sees what), Passcode.

## Data and rules

- `main` calls `staff-app` and `v2` calls `staff-app-v2`, a copy of this branch's function, so the live site never
  runs untested code. When v2 merges: deploy this code as `staff-app` too, and point `API` in `js/app.js` back to it.
- Clock-ins keep the time, the shop, the distance and whether it was inside the shop's circle (radius plus the
  phone's accuracy, up to 100 m), never the position. Late means more than 5 minutes after the shift starts. An "in"
  left open for 16 hours counts as a missed clock-out. A shift only counts for clock-ins, Today, timesheets and
  payroll once its rota is published. Saved-on-the-phone clock-ins can be up to 3 days old.
- Holiday rules live in `staff_settings` (key `holiday_policy`) and are edited in Admin: full-time days, part-time
  pro rata, ask-by day, shop blackout dates, people off at once, reply within days, bank holidays for office staff.
- `staff_bank_holidays` (England and Wales) and `staff_work_settings` (days a week and usual days per person)
  drive allowances, the calendar hatching and the "usual day" marks.
- A rota group is a shop rota when `rota_groups.rota_mode` is `shifts`; any other value is a head office team that
  works set hours. Set hours are `staff_work_settings.hours`, keyed by weekday (0 is Sunday):
  `{"1": {"s": "08:00", "e": "16:30", "b": 30}}`. Empty means no set hours; missing means not set yet. A day that's
  different is one row in `rota_changes` (one per person per day; no start time means off). Bank holidays are off
  unless changed, and a published shop shift that day wins. These planned days feed My page, Clock in, Today,
  My team, timesheets and payroll the same way published shop shifts do.
- `holiday_bookings.source` is `notion` for rows imported from the Notion time-off tracker, with `source_ref` set to
  the Notion page so a row is never imported twice. Bookings made in the app leave it empty.
- Pay, bank, NI and passport data are never stored here.


## Demo mode (preview)
`/?demo=1` opens the app on a made-up company: the real server code runs inside the browser tab
(`demo/demo-api.js`, built from `demo/entry.ts`, `tests/api/seed.ts` and the in-memory database in
`tests/api/fake_supabase.ts`). Nothing reaches the real database, and the demo's sign-in and saved
clock-ins use separate `demo.` storage names. Rebuild the bundle after changing the server or the seed:

    deno bundle --platform browser --minify --import-map tests/api/import_map.json demo/entry.ts -o demo/demo-api.js
