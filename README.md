# Y2K Staff

One staff system for Y2K Vintage: directory, rota, holiday and sickness, clock-in, weekly timesheets and payroll export.
Its own Vercel site, separate from the restock app. It uses the same Supabase project as the staff directory.

The build plan is in the project's plan doc. This repo is phase 1, the foundation.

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

- No framework and no build step. A push to `main` deploys.
- Nothing personal is stored in the browser. Only the lock session token (7 days) is kept, and Lock clears it.

## Lock screen (phases 1 to 3)

- Only Sameer can open the site until staff logins arrive in phase 4.
- First visit shows a one-time setup screen. It asks for Sameer's current directory passcode, then a new passcode of at
  least 16 characters with upper and lower case, a number and a symbol. Only a PBKDF2 hash is stored (`staff_admin_lock`).
- 5 wrong tries in 15 minutes locks it for 15 minutes. Changing the passcode signs out every other device.

## Files

- `supabase/migrations/` the schema, as applied to the shared project.
- `supabase/functions/staff-app/index.ts` the API.
- `tests/shots.mjs` Playwright screenshots on mocked data, run before each push.
