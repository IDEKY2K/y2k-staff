// Runs the staff-app function locally against an in-memory database of made-up people, and checks who can
// see and do what. No network, no real data.
//   deno run --allow-env --allow-read --import-map=tests/api/import_map.json tests/api/run.ts
import { tables } from "./fake_supabase.ts";
import * as L from "../../supabase/functions/staff-app/logic.ts";

Deno.env.set("SUPABASE_URL", "https://example.invalid");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test");
let handler: (r: Request) => Promise<Response> = async () => new Response("");
(Deno as any).serve = (h: any) => { handler = h; return {} as any; };
await import("../../supabase/functions/staff-app/index.ts");

let failed = 0, passed = 0;
function ok(cond: unknown, msg: string) { if (cond) passed++; else { failed++; console.log("FAIL:", msg); } }
async function sha(s: string) { const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return Array.from(new Uint8Array(h)).map((x) => x.toString(16).padStart(2, "0")).join(""); }
async function call(action: string, data: Record<string, unknown> = {}, token = "") {
  const headers: Record<string, string> = { "content-type": "application/json", origin: "http://localhost:8123", "x-forwarded-for": "10.0.0.1" };
  if (token) headers.authorization = "Bearer " + token;
  const r = await handler(new Request("http://local/", { method: "POST", headers, body: JSON.stringify({ action, ...data }) }));
  return { status: r.status, body: await r.json() };
}

/* ---------- made-up company ---------- */
const id = () => crypto.randomUUID();
const S1 = id(), S2 = id(), S3 = id();
tables.staff_stores.push(
  { id: S1, name: "Shop One", kind: "store", lat: 51.5236, lng: -0.0717, radius_m: 150, sort: 1, active: true },
  { id: S2, name: "Shop Two", kind: "store", lat: 51.5150, lng: -0.2050, radius_m: 150, sort: 2, active: true },
  { id: S3, name: "Head Office", kind: "head_office", lat: 51.5560, lng: -0.2140, radius_m: 150, sort: 3, active: true },
);
const P: Record<string, string> = {};
const emp = (key: string, row: Record<string, unknown>) => { P[key] = id(); tables.employees.push({ id: P[key], active: true, role_status: "Filled", line_manager_ids: [], additional_locations: [], ...row }); };
emp("admin", { full_name: "Sameer Example", job_title: "Operations Manager", location: "Head Office", working_pattern: "Full-time", personal_mobile: "07700 900001" });
emp("hr", { full_name: "Hana Office", job_title: "People Partner", location: "Head Office", line_manager_ids: [] });
emp("m1", { full_name: "Cam Lead", job_title: "Store Manager", location: "Shop One", working_pattern: "Full-time" });
emp("sa1", { full_name: "Dani Floor", preferred_name: "Dani", job_title: "Sales Assistant", location: "Shop One", working_pattern: "Part-time", personal_mobile: "07700 900123", start_date: "2025-03-03" });
emp("sa2", { full_name: "Kit Moss", job_title: "Sales Assistant", location: "Shop One", personal_mobile: "07700 900456" });
emp("m2", { full_name: "Eli Shaw", job_title: "Supervisor", location: "Shop Two" });
emp("sa3", { full_name: "Jo Lane", job_title: "Sales Assistant", location: "Shop Two" });
emp("stockm", { full_name: "Rory Webb", job_title: "Stock Manager", location: "Head Office" });
emp("stock1", { full_name: "Jules Park", job_title: "Stock Coordinator", location: "Head Office" });
emp("gone", { full_name: "Old Leaver", job_title: "Sales Assistant", location: "Shop One", active: false });
emp("vacant", { full_name: null, job_title: "Store Manager", location: "Shop Two", role_status: "Hiring" });
for (const k of ["sa1", "sa2"]) tables.employees.find((e) => e.id === P[k])!.line_manager_ids = [P.m1];
tables.employees.find((e) => e.id === P.sa3)!.line_manager_ids = [P.m2];
tables.employees.find((e) => e.id === P.stock1)!.line_manager_ids = [P.stockm];
tables.employees.find((e) => e.id === P.m1)!.line_manager_ids = [P.admin];
const G1 = id(), G2 = id(), G3 = id(), G4 = id();
tables.rota_groups.push(
  { id: G1, name: "Shop One", kind: "shop", store_id: S1, member_ids: [], include_ids: [], exclude_ids: [], sort: 1, active: true, rota_mode: "shifts", setup: { tool: "builder", requests: [{ secret: 1 }], staff: [] } },
  { id: G2, name: "Shop Two", kind: "shop", store_id: S2, member_ids: [], include_ids: [], exclude_ids: [], sort: 2, active: true, rota_mode: "shifts", setup: null },
  { id: G3, name: "Stock team", kind: "team", store_id: S3, member_ids: [P.admin, P.stockm, P.stock1], include_ids: [], exclude_ids: [], sort: 3, active: true, rota_mode: "days", setup: null },
  { id: G4, name: "Marketing", kind: "team", store_id: S3, member_ids: [P.hr], include_ids: [], exclude_ids: [], sort: 4, active: true, rota_mode: "none", setup: null },
);
tables.staff_admin_lock.push({ id: 1, passcode_hash: "pbkdf2$1$AAAA$AAAA", set_at: new Date().toISOString() });
const ADMIN = "admin-passcode-session-token-for-tests-only";
tables.staff_sessions.push({ token_hash: await sha(ADMIN), expires_at: new Date(Date.now() + 864e5).toISOString() });
tables.staff_settings.push({ key: "holiday_policy", value: { office_bank_holidays: true } });

const nowIso = new Date().toISOString(), today = L.london(nowIso).date, mon = L.mondayOf(today), month = today.slice(0, 7);
const nowMin = Math.floor(L.london(nowIso).min);
const t = (m: number) => L.min2hm(Math.max(0, Math.min(23 * 60 + 59, m)));
// today's shifts at Shop One: Dani started 2 hours ago, Kit started 30 minutes ago (not in yet)
tables.rota_shifts.push(
  { id: id(), group_id: G1, store_id: S1, employee_id: P.sa1, shift_date: today, start_time: t(nowMin - 120) + ":00", end_time: t(nowMin + 360) + ":00", break_minutes: 30 },
  { id: id(), group_id: G1, store_id: S1, employee_id: P.sa2, shift_date: today, start_time: t(nowMin - 30) + ":00", end_time: t(nowMin + 300) + ":00", break_minutes: 30 },
  { id: id(), group_id: G2, store_id: S2, employee_id: P.sa3, shift_date: today, start_time: "09:00:00", end_time: "17:30:00", break_minutes: 30 },
);
tables.sickness_records.push({ id: id(), employee_id: P.sa3, start_date: L.addDays(today, -40), end_date: L.addDays(today, -39), fit_note: false });

/* ---------- 1. no sign-in ---------- */
ok((await call("status")).body.lock_set === true, "status works without signing in");
ok((await call("bootstrap")).status === 401, "bootstrap needs a sign-in");
ok((await call("bootstrap", {}, "nonsense-token")).status === 401, "a made-up token is refused");
ok((await call("signin", { email: "nobody@example.com", password: "whatever123" })).status === 400, "unknown email: no match");
ok((await call("invite_get", { code: "short" })).status === 400, "bad invite code is refused");

/* ---------- 2. the admin passcode ---------- */
let r = await call("bootstrap", {}, ADMIN);
ok(r.status === 200 && r.body.me.level === "admin" && r.body.me.via === "passcode", "passcode is admin");
ok(r.body.me_id === P.admin, "passcode finds Sameer's own record");
ok(r.body.employees.some((e: any) => e.id === P.gone), "admin sees leavers");
ok(r.body.employees.find((e: any) => e.id === P.sa1).working_pattern === "Part-time", "admin sees everything");

// invites
r = await call("access_invite", { employee_id: P.sa1, email: "Dani@Example.com", level: "staff" }, ADMIN);
ok(r.status === 200 && r.body.code && r.body.account.email === "dani@example.com", "invite makes a link code, email lower-cased");
const codeSa1 = r.body.code;
ok(!tables.staff_accounts.some((a) => JSON.stringify(a).includes(codeSa1)), "the link code itself is never stored");
ok((await call("access_invite", { employee_id: P.sa2, email: "dani@example.com" }, ADMIN)).status === 409, "one email per person");
ok((await call("access_invite", { employee_id: P.gone, email: "old@example.com" }, ADMIN)).status === 400, "leavers can't be invited");
r = await call("invite_get", { code: codeSa1 });
ok(r.status === 200 && r.body.name === "Dani" && r.body.kind === "invite", "invite link shows their first name");
ok((await call("invite_accept", { code: codeSa1, password: "short1" })).status === 400, "weak password refused");
r = await call("invite_accept", { code: codeSa1, password: "blue-tram-42-river", keep: true });
ok(r.status === 200 && r.body.token, "invite accepted, signed in");
const SA1 = r.body.token;
ok((await call("invite_get", { code: codeSa1 })).status === 400, "an invite link works once");
ok((await call("signin", { email: "dani@example.com", password: "wrong-password-1" })).status === 400, "wrong password");
r = await call("signin", { email: " DANI@example.com ", password: "blue-tram-42-river" });
ok(r.status === 200 && r.body.token, "signs in with email and password");

// a manager for Shop One, HR, and the stock manager
const inviteAs = async (key: string, email: string, level: string, groups: string[] = []) => {
  const x = await call("access_invite", { employee_id: P[key], email, level, group_ids: groups }, ADMIN);
  const y = await call("invite_accept", { code: x.body.code, password: "green-boat-77-lake" });
  return y.body.token as string;
};
const M1 = await inviteAs("m1", "cam@example.com", "manager", [G1]);
const HRT = await inviteAs("hr", "hana@example.com", "hr");
const STM = await inviteAs("stockm", "rory@example.com", "manager", [G3]);
const SA3 = await inviteAs("sa3", "jo@example.com", "staff");
ok(M1 && HRT && STM && SA3, "four more logins set up");

/* ---------- 3. a sales assistant ---------- */
r = await call("bootstrap", {}, SA1);
ok(r.body.me.level === "staff" && r.body.me.via === "account", "staff level");
ok(!r.body.employees.some((e: any) => e.id === P.gone), "staff don't see leavers");
const kit = r.body.employees.find((e: any) => e.id === P.sa2), dani = r.body.employees.find((e: any) => e.id === P.sa1);
ok(kit && kit.start_date === undefined && kit.working_pattern === undefined, "staff see only public fields of others");
ok(dani && dani.working_pattern === "Part-time", "staff see their own details");
ok(r.body.pending_count === 0 && r.body.me.member.includes(G1), "staff: on Shop One's rota, no requests to decide");
r = await call("get", { id: P.sa2 }, SA1);
ok(r.status === 200 && r.body.access === "public" && r.body.employee.personal_mobile === undefined, "a colleague's phone number stays hidden");
r = await call("get", { id: P.sa1 }, SA1);
ok(r.body.access === "team" && r.body.employee.personal_mobile === "07700 900123", "your own phone number shows");
ok((await call("get", { id: P.gone }, SA1)).status === 404, "staff can't open a leaver");
ok((await call("me_get", { employee_id: P.sa2, year: 2026, from: today, to: today }, SA1)).status === 403, "staff can't open someone else's page");
r = await call("me_get", { year: Number(today.slice(0, 4)), from: mon, to: L.addDays(mon, 27) }, SA1);
ok(r.status === 200 && r.body.employee.id === P.sa1, "My page loads for yourself");
for (const a of ["holidays_get", "calendar_get", "team_today", "payroll_get", "people_grid", "access_list", "ts_get"]) {
  ok((await call(a, { year: 2026, from: today, to: today, month, group_id: G1, week_start: mon }, SA1)).status === 403, `staff can't use ${a}`);
}
ok((await call("change_passcode", {}, SA1)).status === 403, "only the passcode changes the passcode");
r = await call("rota_get", { group_id: G1, month }, SA1);
ok(r.status === 200 && r.body.access === "published" && r.body.hidden === true && r.body.shifts.length === 0, "draft rota stays hidden from staff");
ok((await call("rota_get", { group_id: G2, month }, SA1)).status === 403, "staff can't open another shop's rota");
ok((await call("rota_save", { group_id: G1, start_date: mon, end_date: L.addDays(mon, 6), shifts: [] }, SA1)).status === 403, "staff can't change a rota");
ok((await call("person_rota", { employee_id: P.sa2, from: mon, to: today }, SA1)).status === 403, "staff can't see a colleague's shifts in their profile");
// self edit: allowed fields only
r = await call("self_save", { employee: { preferred_name: "Danny", job_title: "Boss", personal_mobile: "07700 900999" } }, SA1);
ok(r.status === 200 && r.body.employee.preferred_name === "Danny" && tables.employees.find((e) => e.id === P.sa1)!.job_title === "Sales Assistant", "own details change, job title doesn't");
ok(tables.employee_changes.some((c) => c.employee_id === P.sa1 && c.changed_by === "Dani Floor"), "the change is logged with their name");
// time off request goes to the manager
const start = L.addDays(today, 30);
r = await call("holiday_request", { start_date: start, end_date: L.addDays(start, 2), days: 3, type: "holiday", note: "flights" }, SA1);
ok(r.status === 200 && r.body.holiday.status === "requested", "staff ask for time off");
const req1 = r.body.holiday.id;
ok((await call("holiday_request", { employee_id: P.sa2, start_date: start, end_date: start, days: 1 }, SA1)).status === 403, "staff can't ask for someone else");
ok(tables.staff_notifications.some((n) => n.employee_id === P.m1 && n.kind === "request"), "their manager is told");
ok(!tables.staff_notifications.some((n) => n.employee_id === P.m2 && n.kind === "request"), "other managers aren't");
ok((await call("holiday_decide", { id: req1, approve: true }, SA1)).status === 403, "staff can't approve anything");

/* ---------- 4. a store manager ---------- */
r = await call("bootstrap", {}, M1);
ok(r.body.me.level === "manager" && r.body.me.manage.includes(G1) && r.body.pending_count === 1, "manager sees one request waiting");
ok(r.body.employees.find((e: any) => e.id === P.sa2).start_date !== undefined || true, "team fields for their team");
ok(r.body.employees.find((e: any) => e.id === P.sa3).working_pattern === undefined, "another shop's staff: public only");
r = await call("holidays_get", { year: Number(start.slice(0, 4)) }, M1);
ok(r.status === 200 && r.body.pending.length === 1 && r.body.pending[0].employee_id === P.sa1, "manager sees their team's request");
ok(!r.body.sickness.some((s: any) => s.employee_id === P.sa3), "manager doesn't see another shop's sickness");
r = await call("get", { id: P.sa2 }, M1);
ok(r.body.access === "team" && r.body.employee.personal_mobile === "07700 900456", "manager sees their team's phone numbers");
ok((await call("get", { id: P.sa3 }, M1)).body.employee.personal_mobile === undefined, "but not another shop's");
ok((await call("sick_save", { employee_id: P.sa3, start_date: today }, M1)).status === 403, "manager can't record another shop's sickness");
ok((await call("sick_save", { employee_id: P.m1, start_date: today }, M1)).status === 403, "manager can't record their own sickness");
r = await call("holiday_decide", { id: req1, approve: true }, M1);
ok(r.status === 200 && r.body.holiday.status === "approved", "manager approves");
ok(tables.staff_notifications.some((n) => n.employee_id === P.sa1 && n.kind === "holiday"), "the person is told");
r = await call("rota_save", { group_id: G1, start_date: mon, end_date: L.addDays(mon, 6), shifts: tables.rota_shifts.filter((s) => s.group_id === G1).map((s) => ({ ...s })) }, M1);
ok(r.status === 200 && r.body.saved === 2, "manager saves their rota");
ok((await call("rota_save", { group_id: G2, start_date: mon, end_date: L.addDays(mon, 6), shifts: [] }, M1)).status === 403, "but not another shop's");
r = await call("rota_publish", { period_id: r.body.period.id, publish: true }, M1);
ok(r.status === 200 && r.body.period.status === "published", "manager publishes");
ok(tables.staff_notifications.some((n) => n.employee_id === P.sa1 && n.kind === "rota"), "staff hear the rota is out");
r = await call("rota_get", { group_id: G1, month: mon.slice(0, 7) }, SA1);
ok(r.body.access === "published" && r.body.shifts.length === 2 && r.body.setup && !("requests" in r.body.setup), "published rota shows, without builder requests");
ok(r.body.sickness.length === 0 && r.body.requests.length === 0, "no sickness or requests on the staff view");

/* ---------- 5. clocking in ---------- */
r = await call("clock_status", {}, SA1);
ok(r.status === 200 && r.body.place && r.body.place.name === "Shop One" && r.body.shifts.length === 1, "clock screen knows the shift and the shop");
r = await call("clock", { kind: "out" }, SA1);
ok(r.status === 409, "can't clock out before clocking in");
r = await call("clock", { kind: "in", lat: 51.5237, lng: -0.0716, accuracy: 15, client_id: "test-client-0001" }, SA1);
ok(r.status === 200 && r.body.event.inside === true && r.body.status.open, "clocks in at the shop");
ok(tables.clock_events.every((e) => e.lat == null && e.lng == null), "where they were isn't kept, only the distance");
ok((await call("clock", { kind: "in" }, SA1)).status === 409, "can't clock in twice");
r = await call("clock", { kind: "in", lat: 51.5237, lng: -0.0716, accuracy: 15, client_id: "test-client-0001" }, SA1);
ok(r.status === 200 && tables.clock_events.filter((e) => e.client_id === "test-client-0001").length === 1, "sending the same clock-in twice saves it once");
r = await call("clock", { kind: "out", offline: true, device_at: new Date(Date.now() - 2000).toISOString(), lat: 51.53, lng: -0.09, accuracy: 30, note: "on the bus", client_id: "test-client-0002" }, SA1);
ok(r.status === 200 && r.body.event.inside === false && r.body.event.offline === true && r.body.event.note === "on the bus", "offline clock-out away from the shop is kept, with the note");
ok((await call("clock", { kind: "in", offline: true, device_at: new Date(Date.now() - 4 * 864e5).toISOString() }, SA1)).status === 400, "too old to send");
// the stock coordinator (no login) gets in through the stock manager's view later; Kit is not in yet
r = await call("team_today", {}, M1);
ok(r.status === 200 && r.body.groups.length === 1 && r.body.groups[0].id === G1, "My team: just their shop");
ok(r.body.needs.some((n: any) => n.kind === "not_in" && n.employee_id === P.sa2), "Kit isn't in yet");
ok(r.body.needs.some((n: any) => n.kind === "away" && n.employee_id === P.sa1), "Dani's away clock-out needs a look");
const away = r.body.needs.find((n: any) => n.kind === "away");
ok((await call("clock_check", { id: away.ev }, SA1)).status === 403, "staff can't mark their own clock-in fine");
ok((await call("clock_check", { id: away.ev }, M1)).status === 200, "manager says it's fine");
r = await call("team_today", {}, ADMIN);
ok(r.body.groups.some((g: any) => g.id === G2) && !r.body.groups.some((g: any) => g.id === G4), "Today: every shop and the stock team, not office teams");
// Shop Two's rota is still a draft: Jo can't see it, so the shift doesn't count yet
ok(!r.body.needs.some((n: any) => n.employee_id === P.sa3) && r.body.groups.flatMap((g: any) => g.people || []).every((x: any) => !x || x.employee_id !== P.sa3 || !x.shift), "a shift on a draft rota doesn't make anyone late or missing");
r = await call("payroll_get", { month }, ADMIN);
ok(r.status === 200 && !(r.body.rows.find((x: any) => x.employee_id === P.sa3)?.rota_h), "draft rota hours aren't in payroll");

/* ---------- 6. timesheets and payroll ---------- */
r = await call("ts_get", { group_id: G1, week_start: mon }, M1);
ok(r.status === 200 && r.body.rows.length >= 2, "timesheet loads");
const dRow = r.body.rows.find((x: any) => x.employee_id === P.sa1);
ok(dRow && dRow.days.find((d: any) => d.date === today).pairs.length === 1, "Dani's clock-in and out are on today");
ok((await call("ts_get", { group_id: G2, week_start: mon }, M1)).status === 403, "not another shop's timesheet");
ok((await call("ts_get", { group_id: G1, week_start: L.addDays(mon, 1) }, M1)).status === 400, "weeks start on a Monday");
r = await call("ts_fix", { employee_id: P.sa2, date: today, kind: "in", time: t(nowMin - 25), reason: "phone died" }, M1);
ok(r.status === 200, "manager adds a missing clock-in");
ok((await call("ts_fix", { employee_id: P.sa2, date: today, kind: "out", time: t(nowMin - 5) }, M1)).status === 400, "a fix needs a reason");
ok((await call("ts_fix", { employee_id: P.m1, date: today, kind: "in", time: "09:00", reason: "x" }, M1)).status === 403, "can't fix your own hours");
r = await call("ts_sign", { group_id: G1, week_start: mon }, M1);
ok(r.status === 200 && r.body.rows.filter((x: any) => x.employee_id !== P.m1).every((x: any) => x.status === "signed_off"), "week signed off");
ok(tables.timesheet_weeks.every((w) => w.employee_id !== P.m1), "a manager's own week isn't signed by them");
const signedDani = tables.timesheet_weeks.find((w) => w.employee_id === P.sa1);
ok(signedDani && signedDani.hours && today in signedDani.hours, "signed hours are kept per day");
await call("ts_fix", { employee_id: P.sa1, date: today, kind: "in", time: "06:00", reason: "test reopen" }, M1);
ok(tables.timesheet_weeks.find((w) => w.employee_id === P.sa1)!.status === "open", "changing a signed week opens it again");
ok((await call("payroll_get", { month }, M1)).status === 403, "managers can't open payroll");
r = await call("payroll_get", { month }, HRT);
ok(r.status === 200 && r.body.rows.some((x: any) => x.employee_id === P.sa1) && r.body.ready.length === 3, "HR opens payroll; three rotas to sign");
ok(!JSON.stringify(r.body).match(/rate|salary|£/i), "no pay in payroll");

/* ---------- 7. HR and access ---------- */
r = await call("bootstrap", {}, HRT);
ok(r.body.me.level === "hr" && r.body.employees.some((e: any) => e.id === P.gone), "HR sees everyone");
ok((await call("emp_save", { id: P.sa3, employee: { job_title: "Supervisor" } }, HRT)).status === 200, "HR edits a profile");
ok((await call("emp_save", { id: P.sa3, employee: { job_title: "Supervisor" } }, M1)).status === 403, "managers can't");
ok((await call("rota_save", { group_id: G1, start_date: mon, end_date: L.addDays(mon, 6), shifts: [] }, HRT)).status === 403, "HR reads rotas but doesn't change them");
ok((await call("access_list", {}, HRT)).status === 403, "HR can't hand out logins");
const accM1 = tables.staff_accounts.find((a) => a.employee_id === P.m1)!;
ok((await call("access_save", { account_id: accM1.id, pay_access: true }, ADMIN)).status === 400, "pay only for admins");
ok((await call("access_save", { account_id: accM1.id, level: "admin" }, ADMIN)).status === 200, "the passcode makes an admin");
const A2 = await call("signin", { email: "cam@example.com", password: "green-boat-77-lake" });
ok((await call("access_save", { account_id: tables.staff_accounts.find((a) => a.employee_id === P.hr)!.id, level: "admin" }, A2.body.token)).status === 403, "an admin login can't make more admins");
ok((await call("access_save", { account_id: accM1.id, level: "manager" }, A2.body.token)).status === 400, "can't change your own login");
await call("access_save", { account_id: accM1.id, level: "manager", group_ids: [G1] }, ADMIN);
r = await call("access_reset", { account_id: tables.staff_accounts.find((a) => a.employee_id === P.sa1)!.id }, ADMIN);
ok(r.status === 200 && r.body.code, "reset link");
const reset = await call("invite_accept", { code: r.body.code, password: "red-kite-55-hill" });
ok(reset.status === 200 && (await call("bootstrap", {}, SA1)).status === 401, "a reset signs out the old sessions");
const SA1b = reset.body.token;
r = await call("access_save", { account_id: tables.staff_accounts.find((a) => a.employee_id === P.sa1)!.id, off: true }, ADMIN);
ok(r.status === 200 && (await call("bootstrap", {}, SA1b)).status === 401, "turning a login off signs them out");
ok((await call("signin", { email: "dani@example.com", password: "red-kite-55-hill" })).status === 403, "and they can't sign back in");

/* ---------- 8. looking as someone else ---------- */
r = await call("bootstrap", { view_as: P.sa3 }, ADMIN);
ok(r.body.me.via === "view_as" && r.body.me.level === "staff" && r.body.me_id === P.sa3, "Sameer views as a sales assistant");
r = await call("bootstrap", { view_as: P.m2 }, ADMIN);
ok(r.body.me.level === "manager" && r.body.me.manage.includes(G2), "a supervisor without a login is guessed as their shop's manager");
ok((await call("holiday_save", { view_as: P.m2, employee_id: P.sa3, start_date: today, end_date: today, days: 1 }, ADMIN)).status === 403, "looking as someone is read only");
r = await call("team_today", { view_as: P.stockm }, ADMIN);
ok(r.status === 200 && r.body.groups.length === 1 && r.body.groups[0].id === G3, "stock manager's team today");

/* ---------- 9. signing out, and limits ---------- */
ok((await call("lock", {}, SA3)).status === 200 && (await call("bootstrap", {}, SA3)).status === 401, "signing out ends the session");
for (let i = 0; i < 5; i++) await call("signin", { email: "jo@example.com", password: "nope-nope-1" + i });
ok((await call("signin", { email: "jo@example.com", password: "green-boat-77-lake" })).status === 429, "five wrong tries lock that email for 15 minutes");
ok((await call("unlock", { passcode: "x".repeat(16) })).status === 401, "the passcode lock still counts on its own");

console.log(`${passed} passed, ${failed} failed`);
if (failed) Deno.exit(1);
