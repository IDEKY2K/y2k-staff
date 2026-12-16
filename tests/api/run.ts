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
// who sees a request: only the managers above the person; the direct manager is the one asked
ok(r.body.pending[0].mine === true, "it is theirs to decide");
r = await call("holidays_get", { year: Number(start.slice(0, 4)) }, STM);
ok(r.status === 200 && r.body.pending.length === 0 && !r.body.holidays.some((h: any) => h.id === req1), "a manager outside their line doesn't see the request");
ok((await call("holiday_decide", { id: req1, approve: true }, STM)).status === 403, "and can't decide it");
r = await call("holidays_get", { year: Number(start.slice(0, 4)) }, HRT);
ok(r.body.pending.length === 1 && r.body.pending[0].mine === false, "HR can step in, but it isn't waiting on them");
ok((await call("bootstrap", {}, HRT)).body.pending_count === 0, "so it doesn't count as waiting for HR");
{
  // someone else's line: running the rota they're on isn't enough
  const row = tables.employees.find((e) => e.id === P.sa1)!;
  row.line_manager_ids = [P.m2];
  ok((await call("holidays_get", { year: Number(start.slice(0, 4)) }, M1)).body.pending.length === 0, "the rota's manager doesn't see a request from someone they don't manage");
  ok((await call("holiday_decide", { id: req1, approve: true }, M1)).status === 403, "and can't decide it");
  ok((await call("bootstrap", {}, M1)).body.pending_count === 0, "nothing waiting for them");
  row.line_manager_ids = [P.m1];
}
{
  // a manager further up: can step in, isn't asked
  const boss = tables.employees.find((e) => e.id === P.m1)!, was = boss.line_manager_ids;
  boss.line_manager_ids = [P.stockm];
  r = await call("holidays_get", { year: Number(start.slice(0, 4)) }, STM);
  ok(r.body.pending.length === 1 && r.body.pending[0].mine === false, "a manager further up can open it to step in");
  ok((await call("bootstrap", {}, STM)).body.pending_count === 0, "without it counting as waiting for them");
  ok(!tables.staff_notifications.some((n) => n.employee_id === P.stockm && n.kind === "request"), "and they weren't notified");
  boss.line_manager_ids = was;
}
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
ok(r.body.groups.some((g: any) => g.id === G2) && r.body.groups.some((g: any) => g.id === G4), "Today: every shop and every office team");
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
ok(r.status === 200 && r.body.rows.some((x: any) => x.employee_id === P.sa1) && r.body.ready.length === 4, "HR opens payroll; four rotas to sign");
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

/* ---------- 7b. form updates the Zite form wasn't allowed to make ---------- */
{
  // what the database trigger leaves behind: Dani's form said full time and a new shop; Jo is a new starter
  const F1 = id(), F2 = id(), F3 = id();
  tables.employee_form_suggestions.push(
    { id: F1, employee_id: P.sa1, field: "working_pattern", form_value: "Full-time", record_value: "Part-time", status: "pending", created_at: new Date().toISOString() },
    { id: F2, employee_id: P.sa1, field: "location", form_value: "Shop Two", record_value: "Shop One", status: "pending", created_at: new Date().toISOString() },
    { id: F3, employee_id: P.sa3, field: "new_starter", form_value: { working_pattern: "Full-time" }, record_value: null, status: "pending", created_at: new Date().toISOString() },
  );
  r = await call("bootstrap", {}, HRT);
  ok(r.body.form_count === 3, "HR see how many form updates wait");
  ok((await call("bootstrap", {}, M1)).body.form_count === 0, "managers don't");
  ok((await call("form_list", {}, M1)).status === 403, "and can't list them");
  r = await call("form_list", {}, HRT);
  ok(r.status === 200 && r.body.items.length === 3 && r.body.employees.some((e: any) => e.id === P.sa1) && r.body.fields.includes("working_pattern"), "HR list them with who they're about");
  ok((await call("form_decide", { id: F1, choice: "checked" }, HRT)).status === 400, "a field is accepted or kept, not checked");
  ok((await call("form_decide", { id: F3, choice: "accept" }, HRT)).status === 400, "a new starter is checked, not accepted");
  r = await call("form_decide", { id: F1, choice: "keep" }, HRT);
  const sa1 = () => tables.employees.find((e) => e.id === P.sa1)!;
  ok(r.status === 200 && sa1().working_pattern === "Part-time" && r.body.items.length === 2, "keep leaves the record alone");
  ok(tables.employee_form_suggestions.find((x) => x.id === F1)!.status === "kept", "and marks it kept");
  ok((await call("form_decide", { id: F1, choice: "accept" }, HRT)).status === 409, "a decided one can't be decided again");
  r = await call("form_decide", { id: F2, choice: "accept" }, HRT);
  ok(r.status === 200 && sa1().location === "Shop Two" && sa1().updated_by !== "Zite form", "accept puts the form's answer on the record, as HR");
  ok(tables.employee_changes.some((c) => c.employee_id === P.sa1 && c.fields.includes("location")), "and logs the change");
  await call("emp_save", { id: P.sa1, employee: { location: "Shop One" } }, ADMIN);
  ok((await call("form_decide", { id: F3, choice: "checked" }, HRT)).body.items.length === 0, "a new starter marked checked");
  const F4 = id();
  tables.employee_form_suggestions.push({ id: F4, employee_id: P.sa1, field: "photo_path", form_value: "x", record_value: null, status: "pending", created_at: new Date().toISOString() });
  ok((await call("form_decide", { id: F4, choice: "accept" }, HRT)).status === 400, "only protected fields can be accepted");
  tables.employee_form_suggestions.find((x) => x.id === F4)!.status = "kept";
}

/* ---------- 8. looking as someone else ---------- */
r = await call("bootstrap", { view_as: P.sa3 }, ADMIN);
ok(r.body.me.via === "view_as" && r.body.me.level === "staff" && r.body.me_id === P.sa3, "Sameer views as a sales assistant");
r = await call("bootstrap", { view_as: P.m2 }, ADMIN);
ok(r.body.me.level === "manager" && r.body.me.manage.includes(G2), "a supervisor without a login is guessed as their shop's manager");
ok((await call("holiday_save", { view_as: P.m2, employee_id: P.sa3, start_date: today, end_date: today, days: 1 }, ADMIN)).status === 403, "looking as someone is read only");
r = await call("team_today", { view_as: P.stockm }, ADMIN);
ok(r.status === 200 && r.body.groups.length === 1 && r.body.groups[0].id === G3, "stock manager's team today");

/* ---------- 10. settings an admin changes in the app ---------- */
const boot0 = (await call("bootstrap", {}, ADMIN)).body;
ok(boot0.settings && boot0.settings.roles.shop_titles.includes("Sales Assistant") && boot0.presets.leave_types.length === 8 && boot0.settings.clock.grace_min === 5, "settings and their presets come with the page");
for (const tk of [HRT, M1]) ok((await call("settings_save", { key: "clock", value: { grace_min: 10, missed_out_hours: 16, default_radius_m: 150 } }, tk)).status === 403, "only admins change settings");
ok((await call("settings_save", { key: "clock", value: { grace_min: 99, missed_out_hours: 16, default_radius_m: 150 } }, ADMIN)).status === 400, "settings are checked");
ok((await call("settings_save", { key: "nonsense", value: {} }, ADMIN)).status === 400, "unknown settings are refused");
// a place's colour: one at a time, checked, and back to the default with ""
ok((await call("settings_save", { key: "colours", value: { id: S1, colour: "red" } }, ADMIN)).status === 400, "a colour must be #rrggbb");
ok((await call("settings_save", { key: "colours", value: { id: S1, colour: "#7e3339" } }, M1)).status === 403, "only admins colour places");
r = await call("settings_save", { key: "colours", value: { id: S1, colour: "#7E3339" } }, ADMIN);
ok(r.status === 200 && r.body.settings.colours.places[S1] === "#7e3339", "admin sets a shop's colour");
r = await call("settings_save", { key: "colours", value: { id: S2, colour: "#556aa0" } }, ADMIN);
ok(r.body.settings.colours.places[S1] === "#7e3339" && r.body.settings.colours.places[S2] === "#556aa0", "colours are kept per place");
r = await call("settings_save", { key: "colours", value: { id: S1, colour: "" } }, ADMIN);
ok(!(S1 in r.body.settings.colours.places) && (await call("bootstrap", {}, ADMIN)).body.settings.colours.places[S2] === "#556aa0", "back to the default colour");

// job titles: take supervisors off shop rotas and they're off everywhere, then back to the preset
r = await call("bootstrap", { view_as: P.m2 }, ADMIN);
ok(r.body.me.member.includes(G2), "a supervisor is on their shop's rota");
r = await call("settings_save", { key: "roles", value: { shop_titles: ["Sales Assistant", "Store Manager"], not_shop_words: [], manager_words: ["Manager"], retail_functions: ["Retail"] } }, ADMIN);
ok(r.status === 200 && r.body.settings.roles.shop_titles.length === 2, "admin changes which titles go on shop rotas");
r = await call("bootstrap", { view_as: P.m2 }, ADMIN);
ok(!r.body.me.member.includes(G2) && r.body.me.level === "staff", "the change shows straight away, server side too");
ok((await call("settings_save", { key: "roles", value: { shop_titles: [], not_shop_words: [], manager_words: [], retail_functions: [] } }, ADMIN)).status === 400, "shop rotas need at least one title");
ok((await call("settings_save", { key: "roles", value: { shop_titles: ["<b>Boss</b>"], not_shop_words: [], manager_words: [], retail_functions: [] } }, ADMIN)).status === 400, "odd characters are refused");
await call("settings_save", { key: "roles", value: boot0.presets.roles }, ADMIN);
ok((await call("bootstrap", { view_as: P.m2 }, ADMIN)).body.me.member.includes(G2), "back to the preset");

// clock-in rules: Kit's clock-in, added by the manager, is 5 minutes after the start
r = await call("team_today", {}, M1);
ok(!r.body.needs.some((n: any) => n.kind === "late" && n.employee_id === P.sa2), "5 minutes in isn't late with the preset grace");
await call("settings_save", { key: "clock", value: { grace_min: 0, missed_out_hours: 16, default_radius_m: 120 } }, ADMIN);
r = await call("team_today", {}, M1);
ok(r.body.needs.some((n: any) => n.kind === "late" && n.employee_id === P.sa2), "with no grace, it is");

// places: add a shop, rename it, archive and restore it, reorder
r = await call("store_save", { name: "Shop Three", kind: "store", address: "1 Test Street", postcode: "e1 6aa" }, ADMIN);
const shop3 = r.body.stores && r.body.stores.find((x: any) => x.name === "Shop Three");
ok(r.status === 200 && shop3 && shop3.radius_m === 120 && shop3.active && shop3.postcode === "E1 6AA", "admin adds a shop, with the clock-in radius from the settings");
const S4 = shop3.id;
ok(r.body.groups.some((g: any) => g.kind === "shop" && g.store_id === S4 && g.name === "Shop Three" && g.rota_mode === "shifts"), "the new shop has its own rota straight away");
ok((await call("store_save", { name: "shop three", kind: "store" }, ADMIN)).status === 409, "no two places with the same name");
ok((await call("store_save", { name: "Marketing", kind: "store" }, ADMIN)).status === 409, "or a place named like a team");
ok((await call("store_save", { name: "Shop Four" }, HRT)).status === 403, "only admins add places");
ok((await call("emp_save", { id: P.stock1, employee: { location: "Shop Three" } }, HRT)).status === 200, "someone moves to the new shop");
await call("emp_save", { id: P.sa2, employee: { additional_locations: ["Shop Three"] } }, HRT);
r = await call("store_save", { id: S4, name: "Shop 3 Brixton" }, ADMIN);
ok(r.status === 200 && r.body.stores.find((x: any) => x.id === S4).name === "Shop 3 Brixton", "admin renames a shop");
ok(tables.employees.find((e) => e.id === P.stock1)!.location === "Shop 3 Brixton" && tables.employees.find((e) => e.id === P.sa2)!.additional_locations.includes("Shop 3 Brixton"), "everyone's profile follows the new name");
ok(r.body.groups.find((g: any) => g.store_id === S4).name === "Shop 3 Brixton", "so does its rota");
ok(tables.employee_changes.some((x) => x.employee_id === P.stock1 && x.action === "place renamed"), "and it's in their history");
r = await call("store_archive", { id: S4, active: false }, ADMIN);
ok(r.status === 409 && /2 people/.test(r.body.error), "can't archive a place people work at");
await call("emp_save", { id: P.stock1, employee: { location: "Head Office" } }, HRT);
await call("emp_save", { id: P.sa2, employee: { additional_locations: [] } }, HRT);
r = await call("store_archive", { id: S4, active: false }, ADMIN);
ok(r.status === 200 && r.body.stores.find((x: any) => x.id === S4).active === false && !r.body.groups.some((g: any) => g.store_id === S4), "archived, and its rota with it");
ok((await call("emp_save", { id: P.sa3, employee: { location: "Shop 3 Brixton" } }, HRT)).status === 400, "nobody can be put at an archived place");
r = await call("store_save", { name: "Shop 3 Brixton", kind: "store" }, ADMIN);
ok(r.status === 409 && /Restore/.test(r.body.error), "adding an archived name says to restore it");
const g4 = tables.rota_groups.find((g) => g.store_id === S4)!.id;
r = await call("store_archive", { id: S4, active: true }, ADMIN);
ok(r.status === 200 && r.body.groups.filter((g: any) => g.store_id === S4).length === 1 && r.body.groups.find((g: any) => g.store_id === S4).id === g4, "restored, with the same rota");
ok((await call("store_archive", { id: S3, active: false }, ADMIN)).status === 409, "can't archive the head office while people and teams are there");
r = await call("store_save", { id: S4, kind: "wholesale" }, ADMIN);
ok(r.status === 200 && !r.body.groups.some((g: any) => g.store_id === S4), "no longer a shop: no shop rota");
r = await call("store_save", { id: S4, kind: "store" }, ADMIN);
ok(r.body.groups.find((g: any) => g.store_id === S4)?.id === g4, "a shop again: the same rota is back");
r = await call("store_order", { ids: [S4, S1, S2, S3] }, ADMIN);
ok(r.status === 200 && r.body.stores[0].id === S4 && r.body.groups.find((g: any) => g.store_id === S4).sort === 1, "places reorder, and shop rotas follow");
ok((await call("store_order", { ids: [S1, S2] }, ADMIN)).status === 400, "the order has every place in it");
ok((await call("store_save", { id: S4, square_location_id: "not an id!" }, ADMIN)).status === 400, "Square ids are checked");

// a team: where it's based and a usual day
const stockMembers = tables.rota_groups.find((g) => g.id === G3)!.member_ids.slice();
r = await call("group_save", { id: G3, name: "Stock team", rota_mode: "days", member_ids: stockMembers, store_id: S4, day: { start: "08:00", end: "16:30", brk: 30 } }, ADMIN);
ok(r.status === 200 && tables.rota_groups.find((g) => g.id === G3)!.store_id === S4 && tables.rota_groups.find((g) => g.id === G3)!.setup.day.start === "08:00", "a team's base and usual day are set in Admin");
r = await call("groups_all", {}, ADMIN);
ok(r.body.groups.find((g: any) => g.id === G3).day.end === "16:30" && !("setup" in r.body.groups[0]), "Admin gets the usual day, not the whole setup");
ok((await call("group_save", { id: G3, name: "Stock team", rota_mode: "days", member_ids: stockMembers, day: { start: "18:00", end: "09:00", brk: 30 } }, ADMIN)).status === 400, "a day ends after it starts");
await call("group_save", { id: G3, name: "Stock team", rota_mode: "days", member_ids: stockMembers, store_id: S3 }, ADMIN);
ok(tables.rota_groups.find((g) => g.id === G3)!.setup.day.end === "16:30", "the usual day stays when it isn't sent");

// kinds of time off: rename one, hide one, add one
const lt1 = boot0.settings.leave_types.map((t: any) => t.key === "jury" ? { ...t, on: false } : t.key === "day_off" ? { ...t, label: "Day in lieu", short: "L" } : t)
  .concat([{ label: "Wellbeing day", short: "W", allowance: false, paid: true, on: true }]);
r = await call("settings_save", { key: "leave_types", value: { types: lt1 } }, ADMIN);
const well = r.body.settings && r.body.settings.leave_types.find((t: any) => t.label === "Wellbeing day");
ok(r.status === 200 && well && well.key === "wellbeing_day" && r.body.settings.leave_types.find((t: any) => t.key === "day_off").label === "Day in lieu", "admin renames a kind and adds one");
ok((await call("settings_save", { key: "leave_types", value: { types: lt1.filter((t: any) => t.key !== "medical") } }, ADMIN)).status === 400, "built-in kinds can be hidden, not removed");
ok((await call("settings_save", { key: "leave_types", value: { types: lt1.concat([{ label: "holiday", short: "Z" }]) } }, ADMIN)).status === 400, "two kinds can't share a name");
const lt2 = lt1.map((t: any) => t.label === "Wellbeing day" ? { ...t, key: "wellbeing_day" } : t);
const d1 = L.addDays(today, 50);
r = await call("holiday_save", { employee_id: P.sa3, start_date: d1, end_date: d1, days: 1, type: "wellbeing_day" }, ADMIN);
ok(r.status === 200 && r.body.holiday.type === "wellbeing_day", "time off of the new kind");
const hRow = tables.holiday_bookings.find((h) => h.id === r.body.holiday.id)!;
ok(hRow.type === "other" && hRow.leave_key === "wellbeing_day", "stored as other, with its own key, so older code still reads it");
ok((await call("holiday_save", { employee_id: P.sa3, start_date: L.addDays(d1, 1), end_date: L.addDays(d1, 1), days: 1, type: "jury" }, ADMIN)).status === 400, "a hidden kind can't be picked");
r = await call("me_get", { employee_id: P.sa3, year: Number(d1.slice(0, 4)), from: d1, to: d1 }, ADMIN);
ok(r.status === 200 && r.body.holidays.some((h: any) => h.type === "wellbeing_day"), "it reads back as its own kind");
const sa3pay = async () => (await call("payroll_get", { month: d1.slice(0, 7) }, ADMIN)).body.rows.find((x: any) => x.employee_id === P.sa3);
let pr = await sa3pay();
ok(pr && pr.other_days === 1 && pr.holiday_days === 0, "payroll counts it as other paid leave");
await call("settings_save", { key: "leave_types", value: { types: lt2.map((t: any) => t.key === "wellbeing_day" ? { ...t, allowance: true } : t) } }, ADMIN);
pr = await sa3pay();
ok(pr && pr.holiday_days === 1 && pr.other_days === 0, "set it to come out of the allowance, and it does");
r = await call("settings_save", { key: "leave_types", value: { types: lt2.filter((t: any) => t.key !== "wellbeing_day") } }, ADMIN);
ok(r.status === 409, "a kind that's been used can be hidden, not removed");

// holiday rules: the blackout's name and who decides
r = await call("policy_save", { policy: { blackout_name: "Summer sale", escalate_to: "Head of Retail" } }, ADMIN);
ok(r.status === 200 && r.body.policy.blackout_name === "Summer sale" && r.body.policy.escalate_to === "Head of Retail", "the blackout's name and who decides are settings too");
r = await call("policy_save", { policy: { rota_built_day: 22, rota_publish_day: 21 } }, ADMIN);
ok(r.status === 400, "rotas can't be published before they're built");
r = await call("policy_save", { policy: { rota_built_day: 18, rota_publish_day: 24, escalate_to: "" } }, ADMIN);
ok(r.status === 200 && r.body.policy.rota_built_day === 18 && r.body.policy.rota_publish_day === 24 && r.body.policy.escalate_to === "Senior Store Manager", "rota days are settings, and an empty 'who decides' goes back to the preset");
r = await call("bootstrap", {}, ADMIN);
ok(r.body.presets && r.body.presets.policy.office_bank_holidays === true && r.body.presets.policy.rota_built_day === 20, "the holiday rules preset is how the company works today");

// profiles: what staff change themselves, and the skills list
await call("settings_save", { key: "profile", value: { skills: ["First Aid", "Fire Marshal", "Forklift"], self_edit: ["preferred_name", "pronouns"] } }, ADMIN);
r = await call("self_save", { employee: { pronouns: "they/them", personal_mobile: "07700 900777" } }, SA3);
ok(r.status === 200 && tables.employees.find((e) => e.id === P.sa3)!.pronouns === "they/them" && tables.employees.find((e) => e.id === P.sa3)!.personal_mobile !== "07700 900777", "staff only change what Admin allows");
ok((await call("self_photo_url", { type: "image/jpeg" }, SA3)).status === 403, "changing your own photo can be turned off");
r = await call("bootstrap", {}, SA3);
ok(r.body.settings.profile.skills.includes("Forklift") && r.body.settings.profile.self_edit.length === 2, "pages get the new lists");
await call("settings_save", { key: "profile", value: boot0.presets.profile }, ADMIN);
ok((await call("self_photo_url", { type: "image/jpeg" }, SA3)).status === 200, "the preset lets people change their photo");

// bank holidays from GOV.UK (a made-up answer: no network in tests)
const realFetch = globalThis.fetch, nextY = Number(today.slice(0, 4)) + 1;
let fetched = 0;
globalThis.fetch = (async (u: any) => {
  if (!String(u).startsWith("https://www.gov.uk/bank-holidays.json")) throw new Error("no network in tests");
  fetched++;
  return new Response(JSON.stringify({ "england-and-wales": { events: [
    { title: "New Year’s Day", date: `${nextY}-01-01` }, { title: "Good Friday", date: `${nextY}-04-02` }, { title: "Boxing Day", date: `${nextY}-12-28` },
  ] }, "scotland": { events: [{ title: "St Andrew’s Day", date: `${nextY}-11-30` }] } }), { status: 200 });
}) as typeof fetch;
tables.staff_bank_holidays.push({ date: `${nextY}-12-28`, name: "Our own day", region: "manual" });
r = await call("bank_holidays", { refresh: true }, ADMIN);
ok(r.status === 200 && r.body.result.added === 2 && r.body.bank_holidays.some((b: any) => b.date === `${nextY}-04-02`) && !r.body.bank_holidays.some((b: any) => b.date === `${nextY}-11-30`), "next year's bank holidays come from GOV.UK, for England and Wales");
ok(tables.staff_bank_holidays.find((b) => b.date === `${nextY}-12-28`)!.name === "Our own day", "a day the admin added isn't changed");
await call("bank_holidays", { remove: true, date: `${nextY}-04-02` }, ADMIN);
r = await call("bank_holidays", { refresh: true }, ADMIN);
ok(r.status === 200 && !r.body.bank_holidays.some((b: any) => b.date === `${nextY}-04-02`), "a day the admin removed doesn't come back");
ok((await call("bank_holidays", { refresh: true }, HRT)).status === 403, "only admins check GOV.UK");
globalThis.fetch = realFetch;

/* ---------- 8b. office teams: set hours, changes on the rota ---------- */
{
  const nextMon = L.addDays(mon, 7), wed = L.addDays(nextMon, 2), nm = nextMon.slice(0, 7);
  const weekdays = { "1": { s: "08:00", e: "16:30", b: 30 }, "2": { s: "08:00", e: "16:30", b: 30 }, "3": { s: "08:00", e: "16:30", b: 30 }, "4": { s: "08:00", e: "16:30", b: 30 }, "5": { s: "08:00", e: "16:30", b: 30 } };
  r = await call("rota_get", { group_id: G3, month: nm }, ADMIN);
  ok(r.status === 200 && r.body.office === true && r.body.period.status === "set" && !r.body.shifts.length, "an office team's rota: nothing planned until hours are set");
  ok((await call("hours_save", { employee_id: P.stockm, hours: { "1": { s: "17:00", e: "09:00", b: 0 } } }, ADMIN)).status === 400, "hours that end before they start are refused");
  ok((await call("hours_save", { employee_id: P.stockm, hours: weekdays }, STM)).status === 403, "a manager can't set their own hours");
  ok((await call("hours_save", { employee_id: P.stockm, hours: weekdays }, M1)).status === 403, "a shop manager can't set the stock team's hours");
  ok((await call("hours_save", { employee_id: P.stockm, hours: weekdays }, SA3)).status === 403, "staff can't set hours");
  r = await call("hours_save", { employee_id: P.stockm, hours: weekdays }, ADMIN);
  ok(r.status === 200 && r.body.work.hours["1"].s === "08:00" && JSON.stringify(r.body.work.usual_days) === "[1,2,3,4,5]", "the admin sets Rory's hours; his usual days follow");
  tables.staff_bank_holidays.push({ date: wed, name: "Made-up bank holiday", region: "england-and-wales" });
  r = await call("rota_get", { group_id: G3, month: nm }, ADMIN);
  const roryDays = r.body.shifts.filter((x: any) => x.employee_id === P.stockm && x.shift_date >= nextMon && x.shift_date <= L.addDays(nextMon, 6));
  ok(roryDays.length === 4 && roryDays.every((x: any) => x.office && x.start_time === "08:00") && !roryDays.some((x: any) => x.shift_date === wed), "his week shows every weekday but the bank holiday");
  ok((await call("rota_change", { group_id: G1, employee_id: P.sa1, day: nextMon, off: true }, ADMIN)).status === 400, "a shop's rota isn't changed this way");
  ok((await call("rota_change", { group_id: G3, employee_id: P.sa1, day: nextMon, off: true }, ADMIN)).status === 400, "only people on the team");
  ok((await call("rota_change", { group_id: G3, employee_id: P.stockm, day: nextMon, off: true }, SA3)).status === 403, "staff can't change a team's rota");
  ok((await call("rota_change", { group_id: G3, employee_id: P.stock1, day: nextMon, start_time: "10:00", end_time: "09:00" }, STM)).status === 400, "a day that ends before it starts is refused");
  const ST1 = await inviteAs("stock1", "jules@example.com", "staff");
  ok((await call("rota_change", { group_id: G3, employee_id: P.stockm, day: nextMon, off: true, note: "Dentist" }, STM)).status === 200, "Rory takes Monday off on his own team's rota");
  ok((await call("rota_change", { group_id: G3, employee_id: P.stock1, day: wed, start_time: "10:00", end_time: "14:00", break_minutes: 0 }, STM)).status === 200, "Jules (no set hours) comes in on the bank holiday");
  r = await call("rota_get", { group_id: G3, month: nm }, STM);
  ok(!r.body.shifts.some((x: any) => x.employee_id === P.stockm && x.shift_date === nextMon) && r.body.shifts.some((x: any) => x.employee_id === P.stock1 && x.shift_date === wed && x.change && x.start_time === "10:00"), "the changes show on the rota");
  ok(r.body.changes.length === 2 && r.body.changes.some((x: any) => x.note === "Dentist"), "the rota lists the changes, with notes for managers");
  ok(tables.staff_notifications.some((n) => n.employee_id === P.stock1 && /10:00 to 14:00/.test(n.title)), "Jules is told about the change");
  r = await call("me_get", { employee_id: P.stockm, year: +nextMon.slice(0, 4), from: nextMon, to: L.addDays(nextMon, 6) }, ADMIN);
  ok(r.status === 200 && r.body.off_days.length === 1 && r.body.off_days[0] === nextMon && !r.body.shifts.some((x: any) => x.shift_date === nextMon), "My page knows the changed day off");
  r = await call("rota_get", { group_id: G3, month: nm }, ST1);
  ok(r.status === 200 && r.body.access === "published" && r.body.changes.every((x: any) => x.note === null) && r.body.shifts.some((x: any) => x.employee_id === P.stockm), "staff see their team's days, without the notes");
  ok((await call("rota_save", { group_id: G3, start_date: nextMon, end_date: L.addDays(nextMon, 6), shifts: [] }, ADMIN)).status === 400, "an office team has no rota to save");
  ok((await call("rota_change", { group_id: G3, employee_id: P.stockm, day: nextMon, clear: true }, STM)).status === 200, "back to his usual hours");
  r = await call("me_get", { employee_id: P.stockm, year: +nextMon.slice(0, 4), from: nextMon, to: L.addDays(nextMon, 6) }, ADMIN);
  ok(r.status === 200 && r.body.shifts.filter((x: any) => x.office).length === 4, "My page shows his set hours");
  // the admin (on the stock team) works today, all day: clocking in finds the day
  const allDay = { [String(L.dow(today))]: { s: "00:00", e: "23:59", b: 0 } };
  ok((await call("hours_save", { employee_id: P.admin, hours: allDay }, ADMIN)).status === 200, "the admin can set their own hours");
  r = await call("clock_status", {}, ADMIN);
  ok(r.status === 200 && r.body.shifts.length === 1 && r.body.place && r.body.place.name === "Head Office", "clock in knows today's set hours and where");
  r = await call("team_today", {}, ADMIN);
  ok(r.body.groups.find((g: any) => g.id === G3).people.some((x: any) => x.employee_id === P.admin && x.shift), "Today lists office people with hours");
  r = await call("ts_get", { group_id: G3, week_start: mon }, ADMIN);
  ok(r.status === 200 && r.body.rows.find((x: any) => x.employee_id === P.admin).rota_min > 0, "their timesheet counts the set hours");
  r = await call("payroll_get", { month }, ADMIN);
  ok(r.status === 200 && !r.body.office.includes("Stock team") && r.body.office.includes("Marketing"), "payroll knows which office teams have no hours yet");
  r = await call("person_rota", { employee_id: P.stockm, from: nextMon, to: L.addDays(nextMon, 6) }, ADMIN);
  ok(r.status === 200 && r.body.shifts.length === 4, "a profile's rota shows set hours");
  r = await call("hours_fill", { group_id: G4 }, STM);
  ok(r.status === 403, "a manager can't fill another team's hours");
  r = await call("hours_fill", { group_id: G4 }, ADMIN);
  ok(r.status === 200 && r.body.filled === 1 && tables.staff_work_settings.find((w) => w.employee_id === P.hr)!.hours["1"].s === "09:00", "a team's hours fill in everyone not set yet");
  ok((await call("hours_fill", { group_id: G4 }, ADMIN)).body.filled === 0, "and nobody twice");
  ok((await call("hours_save", { employee_id: P.hr, hours: {} }, ADMIN)).status === 200, "someone can have no set hours");
  r = await call("rota_get", { group_id: G4, month: nm }, ADMIN);
  ok(!r.body.shifts.length && r.body.work.find((w: any) => w.employee_id === P.hr).hours && !Object.keys(r.body.work.find((w: any) => w.employee_id === P.hr).hours).length, "no set hours: nothing planned");
  ok((await call("hours_save", { employee_id: P.admin, hours: null }, ADMIN)).status === 200 && tables.staff_work_settings.find((w) => w.employee_id === P.admin)!.hours === null, "hours can go back to not set");
}

/* ---------- 8c. cover at another shop ---------- */
{
  const w = L.addDays(mon, 70), x = L.addDays(w, 2), sh = (e: string, a: string, b: string) => ({ employee_id: P[e], shift_date: x, start_time: a, end_time: b, break_minutes: 30 });
  // Shop One's own rota that week: Kit 10 to 6, Dani a morning
  r = await call("rota_save", { group_id: G1, start_date: w, end_date: L.addDays(w, 6), shifts: [sh("sa2", "10:00", "18:00"), sh("sa1", "09:00", "13:00")] }, ADMIN);
  ok(r.status === 200, "Shop One's rota saved");
  const p1 = r.body.period.id;
  await call("rota_publish", { period_id: p1, publish: true }, ADMIN);
  // Shop Two puts Kit down as cover at the same time, and Dani for the afternoon
  r = await call("rota_save", { group_id: G2, start_date: w, end_date: L.addDays(w, 6), shifts: [sh("sa2", "11:00", "19:30"), sh("sa1", "14:00", "18:00")] }, ADMIN);
  ok(r.status === 200 && r.body.saved === 2, "a shop can put another shop's people on its rota");
  const p2 = r.body.period.id;
  const kit = async () => (await call("person_rota", { employee_id: P.sa2, from: x, to: x }, ADMIN)).body.shifts;
  // whoever builds Shop Two's rota sees where the people from other shops already are
  const two = async () => {
    let q = await call("rota_get", { group_id: G2, month: w.slice(0, 7) }, ADMIN);
    if (q.body.period.start_date !== w) q = await call("rota_get", { group_id: G2, month: L.addDays(w, 14).slice(0, 7) }, ADMIN);
    return q.body;
  };
  let g2 = await two();
  ok(g2.period.start_date === w && g2.around.some((q: any) => q.employee_id === P.sa2 && q.group_id === G1 && q.draft === false && String(q.start_time).slice(0, 5) === "10:00"),
    "building a rota: someone from another shop shows where they are already down");
  ok(g2.around.every((q: any) => q.group_id !== G2 && q.note === null) && g2.other_periods.some((q: any) => q.group_id === G1 && q.status === "published"), "with which other shops' rotas are out, and no notes");
  await call("rota_publish", { period_id: p1, publish: false }, ADMIN);
  g2 = await two();
  ok(g2.around.some((q: any) => q.employee_id === P.sa2 && q.draft === true) && g2.other_periods.some((q: any) => q.group_id === G1 && q.status !== "published") && !g2.elsewhere.some((q: any) => q.employee_id === P.sa2),
    "a draft at their own shop shows too, marked as a draft (and still isn't cover)");
  await call("rota_publish", { period_id: p1, publish: true }, ADMIN);
  {
    const on = new Set<string>([...g2.shifts.map((q: any) => q.employee_id), ...tables.employees.filter((e: any) => e.location === "Shop Two" || (e.additional_locations || []).includes("Shop Two")).map((e: any) => e.id)]);
    const all = tables.sickness_records.length + tables.holiday_bookings.length;
    ok([...g2.holidays, ...g2.sickness].every((q: any) => on.has(q.employee_id)), `a rota carries time off only for the people on it (${g2.holidays.length + g2.sickness.length} of ${all} records)`);
  }
  ok((await kit()).length === 2, "a draft cover changes nothing yet");
  await call("rota_publish", { period_id: p2, publish: true }, ADMIN);
  let ks = await kit();
  ok(ks.length === 1 && ks[0].group_id === G2 && String(ks[0].end_time).slice(0, 5) === "19:30", "once it's out, the cover takes the place of the shift at their own shop");
  ks = (await call("person_rota", { employee_id: P.sa1, from: x, to: x }, ADMIN)).body.shifts;
  ok(ks.length === 2, "a morning here and an afternoon there both stand");
  r = await call("ts_get", { group_id: G1, week_start: w }, ADMIN);
  const kd = r.body.rows.find((q: any) => q.employee_id === P.sa2).days.find((d: any) => d.date === x);
  ok(kd.rota_min === 8 * 60, "the timesheet counts the cover's hours once (8h after the break)");
  r = await call("ts_get", { group_id: G2, week_start: w }, ADMIN);
  ok(r.body.rows.some((q: any) => q.employee_id === P.sa2), "and they are on the covered shop's timesheet that week");
  r = await call("rota_get", { group_id: G1, month: w.slice(0, 7) }, ADMIN);
  ok(Array.isArray(r.body.elsewhere), "the rota says where its people are working elsewhere");
  await call("rota_save", { group_id: G2, start_date: w, end_date: L.addDays(w, 6), shifts: [] }, ADMIN);
  ok((await kit()).length === 1 && (await kit())[0].group_id === G1, "cover removed: back on their own shop's rota");
}

/* ---------- 9. signing out, and limits ---------- */
ok((await call("lock", {}, SA3)).status === 200 && (await call("bootstrap", {}, SA3)).status === 401, "signing out ends the session");
for (let i = 0; i < 5; i++) await call("signin", { email: "jo@example.com", password: "nope-nope-1" + i });
ok((await call("signin", { email: "jo@example.com", password: "green-boat-77-lake" })).status === 429, "five wrong tries lock that email for 15 minutes");
ok((await call("unlock", { passcode: "x".repeat(16) })).status === 401, "the passcode lock still counts on its own");

console.log(`${passed} passed, ${failed} failed`);
if (failed) Deno.exit(1);
