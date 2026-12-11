// Runs the real staff-app function on 127.0.0.1:8787 against an in-memory database of a made-up company,
// for screenshots (tests/app-shots.mjs). Every person here is invented. Nothing leaves this machine.
//   deno run --allow-env --allow-read --allow-net=127.0.0.1 --import-map=tests/api/import_map.json tests/api/serve.ts
// Sign-in tokens for each level are fixed (see TOKENS) so the screenshot script can use them.
import { tables } from "./fake_supabase.ts";
import * as L from "../../supabase/functions/staff-app/logic.ts";

Deno.env.set("SUPABASE_URL", "https://example.invalid");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test");
const realServe = Deno.serve.bind(Deno);
let handler: (r: Request) => Promise<Response> = async () => new Response("");
(Deno as any).serve = (h: any) => { handler = h; return {} as any; };
await import("../../supabase/functions/staff-app/index.ts");

async function sha(s: string) { const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return Array.from(new Uint8Array(h)).map((x) => x.toString(16).padStart(2, "0")).join(""); }
let n = 0;
const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
// a steady "random" so every run looks the same
let seed = 7;
const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };

/* ---------- places and teams ---------- */
const nowIso = new Date().toISOString(), today = L.london(nowIso).date, nowMin = Math.floor(L.london(nowIso).min);
const mon = L.mondayOf(today), lastMon = L.addDays(mon, -7), prevMon = L.addDays(mon, -14), year = +today.slice(0, 4);
const ST: Record<string, string> = {};
const stores: [string, string, number, number][] = [
  ["Cricklewood", "head_office", 51.5560, -0.2140], ["Brick Lane Womens", "store", 51.5221, -0.0716], ["Brick Lane Mens", "store", 51.5226, -0.0720],
  ["Notting Hill", "store", 51.5150, -0.2050], ["Mssy", "store", 51.5140, -0.1310], ["Brighton", "store", 50.8225, -0.1372], ["Leeds", "store", 53.7997, -1.5492], ["London Fields", "wholesale", 51.5420, -0.0610],
];
stores.forEach(([name, kind, lat, lng], i) => { ST[name] = uid(); tables.staff_stores.push({ id: ST[name], name, kind, lat, lng, radius_m: 150, sort: i + 1, active: true }); });

const P: Record<string, string> = {};
const person = (first: string, last: string, job: string, loc: string, extra: Record<string, unknown> = {}) => {
  const key = first; P[key] = uid();
  tables.employees.push({
    id: P[key], employee_id: "Y2K-" + String(tables.employees.length + 1).padStart(3, "0"), full_name: `${first} ${last}`, preferred_name: null, pronouns: null,
    job_title: job, function: /Store|Sales|Supervisor|Floor/.test(job) ? "Retail" : "Head Office", location: loc, additional_locations: [], line_manager_ids: [],
    role_status: "Filled", active: true, old_profile: false, photo_path: null, work_email: `${first.toLowerCase()}@example.com`, start_date: "2025-03-03",
    working_pattern: "Full-time", employment_type: "Permanent", birthday_day: null, birthday_month: null, personal_mobile: "07700 900" + String(100 + tables.employees.length), ...extra,
  });
};
person("Sameer", "Example", "Operations Manager", "Cricklewood");
person("Bea", "Turner", "People and Culture Manager", "Cricklewood");
person("Mo", "Khan", "Social Media Coordinator", "Cricklewood");
person("Rory", "Webb", "Stock Manager", "Cricklewood");
person("Jules", "Park", "Stock Coordinator", "Cricklewood", { pronouns: "he/him" });
person("Sam", "Cole", "Stock Coordinator", "Cricklewood");
person("Dev", "Rao", "Grader", "Cricklewood", { working_pattern: "Part-time" });
person("Nat", "Price", "Stock Coordinator", "Cricklewood");
person("Cam", "Patel", "Store Manager", "Notting Hill", { pronouns: "he/him" });
person("Jo", "Lane", "Supervisor", "Notting Hill");
person("Dani", "Okoro", "Sales Assistant", "Notting Hill", { full_name: "Daniela Okoro", preferred_name: "Dani", pronouns: "she/her", working_pattern: "Part-time", personal_email: "dani.o@example.com", emergency_contact_name: "Sam Okoro", emergency_contact_relationship: "sibling", emergency_contact_number: "07700 900321" });
person("Kit", "Moss", "Sales Assistant", "Notting Hill");
person("Ivy", "Grant", "Sales Assistant", "Notting Hill", { working_pattern: "Part-time" });
person("Lou", "Hart", "Floor Manager", "Brick Lane Womens");
person("Mia", "Chen", "Sales Assistant", "Brick Lane Womens");
person("Rae", "Brooks", "Sales Assistant", "Brick Lane Womens");
person("Nina", "Shah", "Sales Assistant", "Brick Lane Womens", { pronouns: "they/them" });
person("Theo", "Grant", "Floor Manager", "Brick Lane Mens");
person("Sol", "Rivera", "Sales Assistant", "Brick Lane Mens");
person("Gus", "Reed", "Sales Assistant", "Brick Lane Mens");
person("Remi", "Ford", "Store Manager", "Mssy");
person("Ash", "Kaur", "Sales Assistant", "Mssy");
person("Bo", "Nash", "Sales Assistant", "Mssy", { working_pattern: "Part-time" });
person("Eli", "Shaw", "Supervisor", "Brighton");
person("Tara", "Bell", "Sales Assistant", "Brighton");
person("Pip", "Jones", "Sales Assistant", "Brighton");
person("Fern", "Ali", "Store Manager", "Leeds");
person("Max", "Hill", "Sales Assistant", "Leeds");
tables.employees.push({ id: uid(), employee_id: "Y2K-090", full_name: null, job_title: "Store Manager", location: "Brighton", role_status: "Hiring", active: true, line_manager_ids: [P.Sameer], additional_locations: [] });
tables.employees.push({ id: uid(), employee_id: "Y2K-091", full_name: "Hal Price", job_title: "Sales Assistant", location: "Leeds", role_status: "Filled", active: false, line_manager_ids: [P.Fern], additional_locations: [] });
const lm = (who: string[], boss: string) => who.forEach((w) => { tables.employees.find((e) => e.id === P[w])!.line_manager_ids = [P[boss]]; });
lm(["Bea", "Rory", "Cam", "Lou", "Theo", "Remi", "Eli", "Fern"], "Sameer");
lm(["Mo"], "Bea"); lm(["Jules", "Sam", "Dev", "Nat"], "Rory"); lm(["Jo", "Dani", "Kit", "Ivy"], "Cam");
lm(["Mia", "Rae", "Nina"], "Lou"); lm(["Sol", "Gus"], "Theo"); lm(["Ash", "Bo"], "Remi"); lm(["Tara", "Pip"], "Eli"); lm(["Max"], "Fern");
// birthdays this week, and a few more
const bday = (who: string, inDays: number) => { const d = L.addDays(today, inDays); Object.assign(tables.employees.find((e) => e.id === P[who])!, { birthday_day: +d.slice(8), birthday_month: +d.slice(5, 7) }); };
bday("Ivy", 2); bday("Theo", 3); bday("Mia", 5); bday("Remi", 6); bday("Dani", 40); bday("Cam", 95);

const G: Record<string, string> = {};
const group = (name: string, kind: string, store: string, mode: string, members: string[] = []) => {
  G[name] = uid();
  tables.rota_groups.push({ id: G[name], name, kind, store_id: ST[store], member_ids: members.map((m) => P[m]), include_ids: [], exclude_ids: [], sort: tables.rota_groups.length + 1, active: true, rota_mode: mode, setup: kind === "shop" ? { tool: "planner" } : null });
};
["Brick Lane Womens", "Brick Lane Mens", "Notting Hill", "Mssy", "Brighton", "Leeds"].forEach((s) => group(s, "shop", s, "shifts"));
group("Stock team", "team", "Cricklewood", "days", ["Sameer", "Rory", "Jules", "Sam", "Dev", "Nat"]);
group("Marketing", "team", "Cricklewood", "none", ["Mo"]);
group("Founder team", "team", "Cricklewood", "none", ["Bea"]);

/* ---------- rotas: from the start of last month to next week ---------- */
const shopOf: Record<string, string> = {};
for (const [k, v] of Object.entries({ "Notting Hill": ["Cam", "Jo", "Dani", "Kit", "Ivy"], "Brick Lane Womens": ["Lou", "Mia", "Rae", "Nina"], "Brick Lane Mens": ["Theo", "Sol", "Gus"], Mssy: ["Remi", "Ash", "Bo"], Brighton: ["Eli", "Tara", "Pip"], Leeds: ["Fern", "Max"] })) v.forEach((x) => shopOf[x] = k);
const hm = (m: number) => L.min2hm(Math.max(0, Math.min(23 * 60 + 59, m)));
const r15 = (m: number) => Math.round(m / 15) * 15;
const shifts: any[] = [];
const shift = (who: string, date: string, a: string, b: string, grp?: string) => {
  const g = grp || shopOf[who];
  const row = { id: uid(), group_id: G[g], store_id: g === "Stock team" ? ST.Cricklewood : ST[g], employee_id: P[who], shift_date: date, start_time: a + ":00", end_time: b + ":00", break_minutes: 30, note: null };
  shifts.push(row); return row;
};
const from = L.mondayOf(`${L.addDays(today.slice(0, 7) + "-01", -1).slice(0, 7)}-01`), to = L.addDays(mon, 13);
for (let d = from; d <= to; d = L.addDays(d, 1)) {
  const w = L.dow(d);
  Object.keys(shopOf).forEach((who, i) => {
    if (d === today) return;                           // today's are below, relative to now
    if ((w + i) % 7 === 0 || (w + i * 3) % 7 === 1) return;   // two days off a week
    const lead = /Manager|Supervisor/.test(tables.employees.find((e) => e.id === P[who])!.job_title);
    shift(who, d, lead ? "09:45" : i % 2 ? "11:45" : "10:45", lead ? "18:15" : i % 2 ? "20:15" : "19:15");
  });
  if (w >= 1 && w <= 5 && d !== today) ["Rory", "Jules", "Sam", "Dev", "Nat"].forEach((who, i) => { if (!(who === "Dev" && w % 2 === 0) && i >= 0) shift(who, d, "09:00", "17:30", "Stock team"); });
}
// today: who's in, late, not in yet, later on
const T = {
  inEarly: hm(r15(nowMin - 165)), endEarly: hm(r15(nowMin - 165) + 510),
  late: hm(r15(nowMin - 75)), endLate: hm(r15(nowMin - 75) + 510),
  notIn: hm(Math.floor((nowMin - 22) / 5) * 5), endNotIn: hm(Math.floor((nowMin - 22) / 5) * 5 + 510),
  later: hm(r15(nowMin + 120)), endLater: hm(r15(nowMin + 120) + 300),
};
const todays: Record<string, any> = {};
for (const who of ["Cam", "Jo", "Lou", "Mia", "Rae", "Nina", "Theo", "Sol", "Gus", "Remi", "Ash", "Eli", "Tara", "Fern"]) todays[who] = shift(who, today, T.inEarly, T.endEarly);
todays.Dani = shift("Dani", today, T.late, T.endLate);
todays.Max = shift("Max", today, T.late, T.endLate);
todays.Kit = shift("Kit", today, T.notIn, T.endNotIn);
todays.Bo = shift("Bo", today, T.later, T.endLater);
todays.Ivy = shift("Ivy", today, T.inEarly, T.endEarly);      // on holiday: shows as off
todays.Pip = shift("Pip", today, T.inEarly, T.endEarly);      // off sick
if (L.dow(today) >= 1 && L.dow(today) <= 5) ["Rory", "Jules", "Sam", "Dev", "Nat"].forEach((who) => { todays[who] = shift(who, today, "09:00", "17:30", "Stock team"); });
tables.rota_shifts.push(...shifts);
for (const g of Object.keys(G)) {
  const m0 = today.slice(0, 7);
  const first = (m: string) => { let d = m + "-01"; while (L.dow(d) !== 1) d = L.addDays(d, 1); return d; };
  const nm = (m: string) => { const [y, mo] = m.split("-").map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`; };
  const pm = (m: string) => { const [y, mo] = m.split("-").map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`; };
  for (const m of [pm(m0), m0]) tables.rota_group_periods.push({ id: uid(), group_id: G[g], start_date: first(m), end_date: L.addDays(first(nm(m)), -1), status: "published", published_at: nowIso, published_by: "Sameer", saved_at: nowIso, created_at: nowIso });
}

/* ---------- clock-ins ---------- */
const at = (date: string, hhmm: string, plusMin = 0) => new Date(Date.parse(L.londonToUtc(date, hhmm)) + plusMin * 60000).toISOString();
const ev = (who: string, kind: string, iso: string, extra: Record<string, unknown> = {}) => tables.clock_events.push({
  id: uid(), employee_id: P[who], store_id: null, kind, device_at: iso, received_at: iso, accuracy_m: 12, distance_m: 20, inside_fence: true, offline: false,
  source: "phone", note: null, client_id: null, shift_id: null, checked_by: null, checked_at: null, corrected_by: null, reason: null, voided: false, ...extra,
});
const off = new Set<string>();
// last week: Ivy on holiday Monday and Tuesday, Kit sick on Thursday
const lastThu = L.addDays(lastMon, 3);
for (const s of shifts) {
  if (s.shift_date >= today) continue;
  const who = Object.keys(P).find((k) => P[k] === s.employee_id)!;
  if (who === "Ivy" && (s.shift_date === lastMon || s.shift_date === L.addDays(lastMon, 1))) continue;
  if (who === "Kit" && s.shift_date === lastThu) continue;
  const a = s.start_time.slice(0, 5), b = s.end_time.slice(0, 5);
  const lateBy = rnd() < 0.08 ? 7 + Math.floor(rnd() * 10) : -Math.floor(rnd() * 6);
  if (who === "Ivy" && s.shift_date === lastThu) { ev(who, "in", at(s.shift_date, a, -2)); continue; }     // forgot to clock out
  if (who === "Jo" && L.dow(s.shift_date) === 0 && s.shift_date >= lastMon) {
    ev(who, "in", at(s.shift_date, a, -4), { distance_m: 640, inside_fence: false, note: "Bank run before opening" });
  } else ev(who, "in", at(s.shift_date, a, lateBy));
  ev(who, "out", at(s.shift_date, b, Math.floor(rnd() * 8)));
}
// yesterday: Fern didn't clock out
const yday = L.addDays(today, -1);
const fernY = tables.clock_events.filter((e) => e.employee_id === P.Fern && e.device_at.slice(0, 10) === yday);
const fernOut = fernY.find((e) => e.kind === "out");
if (fernOut) tables.clock_events.splice(tables.clock_events.indexOf(fernOut), 1);
else { const s = shift("Fern", yday, "09:45", "18:15"); tables.rota_shifts.push(s); ev("Fern", "in", at(yday, "09:43")); }
// today
for (const who of ["Cam", "Jo", "Lou", "Mia", "Rae", "Nina", "Theo", "Sol", "Remi", "Ash", "Eli", "Tara", "Fern"]) ev(who, "in", at(today, T.inEarly, -Math.floor(rnd() * 6)));
ev("Gus", "in", at(today, T.inEarly, 1), { distance_m: 1400, inside_fence: false, note: "Collecting stock from London Fields first" });
ev("Dani", "in", at(today, T.late, 12));
ev("Max", "in", at(today, T.late, 18), { accuracy_m: null, distance_m: null, inside_fence: null });
if (todays.Rory && nowMin > 9 * 60 + 10) ["Rory", "Jules", "Sam", "Dev"].forEach((who, i) => ev(who, "in", at(today, "09:00", -2 + i)));

/* ---------- time off, sickness, allowances ---------- */
const hol = (who: string, a: string, b: string, days: number, status = "approved", extra: Record<string, unknown> = {}) => tables.holiday_bookings.push({
  id: uid(), employee_id: P[who], start_date: a, end_date: b, days, hours: null, status, requested_at: L.addDays(today, -2) + "T10:00:00Z", decided_by: status === "approved" ? "Cam Patel" : null,
  decided_at: status === "approved" ? L.addDays(today, -1) + "T09:00:00Z" : null, created_by: "Seed", note: null, type: "holiday", decision_note: null, source: "app", source_ref: null, ...extra,
});
hol("Ivy", lastMon, L.addDays(lastMon, 1), 2);
hol("Ivy", L.addDays(today, -1), L.addDays(today, 2), 3);
hol("Nat", L.addDays(today, -2), L.addDays(today, 4), 5);
hol("Jo", `${year + 1}-02-06`, `${year + 1}-02-06`, 1);
hol("Dani", `${year + 1}-01-22`, `${year + 1}-01-24`, 3, "requested", { note: "Family visiting" });
hol("Kit", `${year + 1}-02-06`, `${year + 1}-02-06`, 1, "requested");
hol("Dani", `${year}-08-10`, `${year}-08-14`, 5);
hol("Jules", `${year}-07-06`, `${year}-07-17`, 10);
hol("Jules", L.addDays(today, 1), L.addDays(today, 1), 1);
tables.sickness_records.push({ id: uid(), employee_id: P.Pip, start_date: L.addDays(today, -1), end_date: null, fit_note: false, created_at: nowIso, created_by: "Seed", rtw_done: false });
tables.sickness_records.push({ id: uid(), employee_id: P.Kit, start_date: lastThu, end_date: lastThu, fit_note: false, created_at: nowIso, created_by: "Seed", rtw_done: false });
for (const e of tables.employees.filter((x) => x.active && x.full_name)) {
  tables.holiday_allowances.push({ employee_id: e.id, year, days: e.working_pattern === "Part-time" ? 17 : 28, hours: null, basis: "policy", updated_at: nowIso, updated_by: "Policy" });
}
tables.staff_work_settings.push({ employee_id: P.Dani, days_per_week: 3, usual_days: null, updated_at: nowIso, updated_by: "Seed" });
tables.staff_settings.push({ key: "holiday_policy", value: { office_bank_holidays: true, ft_days: 28, deadline_day: 10, blackout_from: "12-20", blackout_to: "01-07", max_off_store: 1, max_off_retail: 1, decide_within_days: 7 } });
for (const [d, name] of [[`${year}-12-25`, "Christmas Day"], [`${year}-12-28`, "Boxing Day (substitute day)"], [`${year + 1}-01-01`, "New Year’s Day"], [`${year + 1}-04-03`, "Good Friday"]]) tables.staff_bank_holidays.push({ date: d, name, region: "england-and-wales" });

/* ---------- signed timesheets: every week up to the week before last (Brighton is a week further behind) ---------- */
for (const g of ["Brick Lane Womens", "Brick Lane Mens", "Notting Hill", "Mssy", "Leeds", "Stock team", "Brighton"]) {
  const until = g === "Brighton" ? prevMon : lastMon;
  for (let wk = from; wk < until; wk = L.addDays(wk, 7)) {
    const end = L.addDays(wk, 7);
    const ids = new Set(shifts.filter((s) => s.group_id === G[g] && s.shift_date >= wk && s.shift_date < end).map((s) => s.employee_id));
    for (const id of ids) {
      const hours: Record<string, number> = {};
      for (let d = wk; d < end; d = L.addDays(d, 1)) {
        const s = shifts.find((x) => x.employee_id === id && x.shift_date === d);
        if (s) hours[d] = Math.round((L.hm2min(s.end_time.slice(0, 5)) - L.hm2min(s.start_time.slice(0, 5)) - 30) / 60 * 100) / 100;
      }
      tables.timesheet_weeks.push({ employee_id: id, week_start: wk, status: "signed_off", signed_by: g === "Stock team" ? "Rory Webb" : "Sameer", signed_at: L.addDays(end, 1) + "T09:00:00Z", group_id: G[g], hours, rota_hours: null });
    }
  }
}

/* ---------- logins ---------- */
const TOKENS: Record<string, string> = {};
const acct = async (who: string, level: string, groups: string[] = [], status = "active", extra: Record<string, unknown> = {}) => {
  const id = uid();
  tables.staff_accounts.push({
    id, employee_id: P[who], email: `${who.toLowerCase()}@example.com`, password_hash: status === "active" ? "pbkdf2$1$AAAA$AAAA" : null, level, group_ids: groups.map((g) => G[g]),
    pay_access: level === "admin", status, invite_hash: status === "invited" ? await sha(`invite-${who.toLowerCase()}-local-code-0123456789abcdef`) : null, invite_kind: status === "invited" ? "invite" : null,
    invite_expires_at: status === "invited" ? new Date(Date.now() + 5 * 864e5).toISOString() : null, created_at: L.addDays(today, -6) + "T10:00:00Z", created_by: "Sameer",
    updated_at: L.addDays(today, -2) + "T10:00:00Z", last_sign_in_at: status === "active" ? L.addDays(today, -Math.floor(rnd() * 3)) + "T08:00:00Z" : null, ...extra,
  });
  if (status === "active") {
    const tok = `local-${who.toLowerCase()}-session-token-for-screenshots`;
    TOKENS[who] = tok;
    tables.staff_account_sessions.push({ token_hash: await sha(tok), account_id: id, expires_at: new Date(Date.now() + 864e5).toISOString(), created_at: nowIso });
  }
};
await acct("Sameer", "admin");
await acct("Bea", "hr");
await acct("Cam", "manager", ["Notting Hill"]);
await acct("Lou", "manager", ["Brick Lane Womens"]);
await acct("Rory", "manager", ["Stock team"]);
await acct("Theo", "manager", ["Brick Lane Mens"], "invited");
await acct("Eli", "manager", ["Brighton"], "invited", { invite_expires_at: L.addDays(today, -1) + "T10:00:00Z", updated_at: L.addDays(today, -9) + "T10:00:00Z" });
await acct("Dani", "staff");
await acct("Jules", "staff");
await acct("Jo", "staff");
await acct("Kit", "staff");
await acct("Remi", "manager", ["Mssy"], "invited");
tables.staff_admin_lock.push({ id: 1, passcode_hash: "pbkdf2$1$AAAA$AAAA", set_at: nowIso });
TOKENS.passcode = "local-admin-passcode-session-token-for-screenshots";
tables.staff_sessions.push({ token_hash: await sha(TOKENS.passcode), expires_at: new Date(Date.now() + 864e5).toISOString() });
const note = (who: string, kind: string, title: string, body: string, link: string, minsAgo: number, read = false) => tables.staff_notifications.push({
  id: uid(), employee_id: P[who], kind, title, body, link, created_at: new Date(Date.now() - minsAgo * 60000).toISOString(), read_at: read ? nowIso : null,
});
note("Dani", "holiday", "Holiday approved", "10 to 14 Aug · 9 days left", "me", 2);
note("Dani", "rota", "Notting Hill rota is out", "Your first shift is Mon", "rota", 60, true);
note("Cam", "request", "Dani asked for time off", "22 to 24 Jan", "holiday?view=requests", 2880);

await Deno.writeTextFile(Deno.env.get("TOKENS_FILE") || "/tmp/y2k-tokens.json", JSON.stringify({ ...TOKENS, ids: P, groups: G }));
console.log("ready on http://127.0.0.1:8787 ·", tables.employees.length, "people ·", tables.rota_shifts.length, "shifts ·", tables.clock_events.length, "clock-ins");
realServe({ hostname: "127.0.0.1", port: 8787, onListen: () => {} }, (req) => handler(req));
