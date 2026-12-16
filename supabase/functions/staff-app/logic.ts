// Pure helpers for the staff app API: no database and no network, so they can be tested on their own
// (logic_test.ts). Times: rotas are London wall-clock times; clock-ins are stored as instants (UTC).

/* ---------- who is on which rota ----------
 * Admin > Job titles sets these, starting from the preset (how the company works today). A job title goes on
 * shop rotas when it contains one of shop_titles and none of not_shop_words, as whole words in any case.
 * manager_words mark managers: first on a shop rota, and the "view as" guess. retail_functions are the
 * functions whose people count as shop staff (with anyone on a shop rota). The page uses the same rules. */
export type Roles = { shop_titles: string[]; not_shop_words: string[]; manager_words: string[]; retail_functions: string[] };
export const ROLE_PRESET: Roles = {
  shop_titles: ["Store Manager", "Assistant Manager", "Assistant Store Manager", "Floor Manager", "Supervisor", "Sales Assistant"],
  not_shop_words: ["Senior", "Head", "Area", "Regional"],
  manager_words: ["Manager", "Supervisor", "Lead", "Head"],
  retail_functions: ["Retail"],
};
export type RoleRules = { shop: RegExp | null; notShop: RegExp | null; mgr: RegExp | null; retail: string[] };
// One pattern for a list of phrases: "Store Manager" finds "Assistant Store Manager" but not "Storemanager".
export function phraseRe(list: string[] | null | undefined): RegExp | null {
  const parts = (list || []).map((x) => String(x).trim()).filter(Boolean)
    .map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"));
  return parts.length ? new RegExp("(^|[^\\p{L}\\p{N}])(" + parts.join("|") + ")(?![\\p{L}\\p{N}])", "iu") : null;
}
export function roleRules(r?: Partial<Roles> | null): RoleRules {
  const x = { ...ROLE_PRESET, ...(r || {}) };
  return { shop: phraseRe(x.shop_titles), notShop: phraseRe(x.not_shop_words), mgr: phraseRe(x.manager_words), retail: (x.retail_functions || []).map((f) => String(f).trim().toLowerCase()) };
}
export const PRESET_RULES = roleRules(ROLE_PRESET);
export const shopRole = (title?: string | null, R: RoleRules = PRESET_RULES) => !!title && !!R.shop && R.shop.test(title) && !(R.notShop && R.notShop.test(title));
export const leadTitle = (title?: string | null, R: RoleRules = PRESET_RULES) => !!title && !!R.mgr && R.mgr.test(title);
export const live = (e: any) => !!e && e.active !== false && e.role_status !== "Hiring" && !!e.full_name;

export type Emp = { id: string; full_name?: string | null; preferred_name?: string | null; job_title?: string | null; location?: string | null;
  additional_locations?: string[] | null; line_manager_ids?: string[] | null; role_status?: string | null; active?: boolean | null };
export type Group = { id: string; kind: string; store_id: string | null; member_ids?: string[] | null; include_ids?: string[] | null; exclude_ids?: string[] | null };

// A team lists its own people in order; a shop lists its shop-floor staff, plus anyone added, minus anyone left out.
export function membersOf(g: Group, emps: Emp[], storeName: Map<string, string>, R: RoleRules = PRESET_RULES): string[] {
  const by = new Map(emps.map((e) => [e.id, e]));
  if (g.kind === "team") return (g.member_ids || []).filter((id) => live(by.get(id)));
  const n = storeName.get(g.store_id || "") || "", ex = new Set(g.exclude_ids || []);
  const out = emps.filter((e) => live(e) && shopRole(e.job_title, R) && !ex.has(e.id) &&
    (e.location === n || (e.additional_locations || []).includes(n))).map((e) => e.id);
  for (const id of g.include_ids || []) if (live(by.get(id)) && !out.includes(id) && !ex.has(id)) out.push(id);
  return out;
}

// Everyone below someone in the reporting lines: their reports, their reports' reports, and so on.
export function reportTree(emps: Emp[], rootId: string): Set<string> {
  const kids = new Map<string, string[]>();
  for (const e of emps) for (const m of e.line_manager_ids || []) (kids.get(m) || kids.set(m, []).get(m)!).push(e.id);
  const out = new Set<string>(), todo = [...(kids.get(rootId) || [])];
  while (todo.length) {
    const id = todo.pop()!;
    if (out.has(id) || id === rootId) continue;
    out.add(id);
    todo.push(...(kids.get(id) || []));
  }
  return out;
}

/* ---------- places ---------- */
export function metres(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}
// Inside the shop's circle, giving the phone's own accuracy the benefit of the doubt (up to 100 m).
export function inside(distance: number, radius: number, accuracy?: number | null) {
  return distance <= radius + Math.min(Math.max(Number(accuracy) || 0, 0), 100);
}

/* ---------- dates and London time ---------- */
export const pad = (n: number) => (n < 10 ? "0" : "") + n;
export function addDays(s: string, n: number) { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
export function dow(s: string) { return new Date(s + "T00:00:00Z").getUTCDay(); }
export function mondayOf(s: string) { return addDays(s, -((dow(s) + 6) % 7)); }
export function hm2min(t: string) { const [h, m] = String(t).split(":"); return Number(h) * 60 + Number(m); }
export function min2hm(m: number) { const x = Math.round(m); return pad(Math.floor(x / 60) % 24) + ":" + pad(x % 60); }
export function weekdays(a: string, b: string) { let n = 0; for (let d = a; d <= b; d = addDays(d, 1)) { const w = dow(d); if (w && w < 6) n++; } return n; }

const LONDON = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
// The London date and minutes past midnight of an instant.
export function london(ts: string | number | Date) {
  const p: Record<string, string> = {};
  for (const x of LONDON.formatToParts(new Date(ts))) p[x.type] = x.value;
  const date = `${p.year}-${p.month}-${p.day}`, min = Number(p.hour) * 60 + Number(p.minute) + Number(p.second) / 60;
  return { date, min, hm: `${p.hour}:${p.minute}` };
}
// The instant of a London wall-clock time (handles the clocks changing).
export function londonToUtc(date: string, hm: string) {
  const want = Date.parse(`${date}T${hm}:00Z`);
  let t = want;
  for (let i = 0; i < 3; i++) {
    const l = london(t), got = Date.parse(`${l.date}T${min2hm(Math.floor(l.min))}:00Z`);
    if (got === want) break;
    t += want - got;
  }
  return new Date(t).toISOString();
}

/* ---------- shifts and clock-ins ---------- */
export type Shift = { id?: string; employee_id: string; shift_date: string; start_time: string; end_time: string; break_minutes?: number | null; group_id?: string | null; store_id?: string | null };
export type Ev = { id: string; employee_id: string; kind: "in" | "out"; device_at: string; inside_fence?: boolean | null; distance_m?: number | null;
  accuracy_m?: number | null; source?: string; note?: string | null; checked_by?: string | null; offline?: boolean; voided?: boolean; received_at?: string;
  store_id?: string | null; reason?: string | null; corrected_by?: string | null };

export const shiftMinutes = (s: Shift) => Math.max(0, hm2min(s.end_time) - hm2min(s.start_time) - (Number(s.break_minutes) || 0));
export const MAX_OPEN_H = 16;       // preset: an "in" with no "out" for longer than this was a missed clock-out (Admin > Clock-in)

export type Pair = { in: Ev | null; out: Ev | null };
// One person's clock-ins and outs (any order) as in/out pairs, each put on the London day it started.
// An "in" followed by another "in", or left open for more than maxOpenH hours, is a missed clock-out;
// an "out" with nothing open is a missed clock-in.
export function pairsByDay(events: Ev[], maxOpenH = MAX_OPEN_H) {
  const evs = events.filter((e) => !e.voided).sort((a, b) => a.device_at.localeCompare(b.device_at));
  const days = new Map<string, Pair[]>();
  const put = (p: Pair) => { const k = london((p.in || p.out)!.device_at).date; (days.get(k) || days.set(k, []).get(k)!).push(p); };
  let open: Ev | null = null;
  for (const e of evs) {
    if (open && Date.parse(e.device_at) - Date.parse(open.device_at) > maxOpenH * 3600e3) { put({ in: open, out: null }); open = null; }
    if (e.kind === "in") { if (open) put({ in: open, out: null }); open = e; }
    else if (open) { put({ in: open, out: e }); open = null; }
    else put({ in: null, out: e });
  }
  if (open) put({ in: open, out: null });
  return days;
}

export type Day = {
  date: string; rota_min: number; worked_min: number; late_min: number; first_in: string | null; last_out: string | null;
  open: boolean; pairs: Pair[]; shifts: Shift[]; off: string | null; flags: { kind: string; ev?: string | null }[];
};
// A person's day: hours on the rota, hours worked (clocked time minus the rota's break), lateness against
// the earliest shift (beyond the grace minutes), and anything a manager should check.
// Cover wins. Someone with a shift at their own shop and, at the same time that day, a shift at another shop is
// covering there: the shift at their own shop doesn't stand (they can't be in both), so their week, clock-in,
// timesheet and hours follow the cover with nothing re-entered. Shifts that don't overlap both stand.
// Returns the ids of the shifts that don't stand.
export function coveredOver(
  shifts: { id: string; employee_id: string; group_id: string | null; shift_date: string; start_time: string; end_time: string }[],
  homeGroup: (employee_id: string) => string | null | undefined,
): Set<string> {
  const by = new Map<string, typeof shifts>(), gone = new Set<string>();
  for (const x of shifts) { const k = x.employee_id + "|" + x.shift_date; by.set(k, [...(by.get(k) || []), x]); }
  const t = (v: string) => String(v).slice(0, 5);
  for (const list of by.values()) {
    if (list.length < 2) continue;
    const home = homeGroup(list[0].employee_id); if (!home) continue;
    const away = list.filter((x) => x.group_id && x.group_id !== home);
    for (const h of list) if (h.group_id === home && away.some((c) => t(c.start_time) < t(h.end_time) && t(h.start_time) < t(c.end_time))) gone.add(h.id);
  }
  return gone;
}

export function dayOf(date: string, shifts: Shift[], pairs: Pair[], off: string | null, nowIso: string, grace = 5, maxOpenH = MAX_OPEN_H): Day {
  const sh = shifts.slice().sort((a, b) => a.start_time.localeCompare(b.start_time));
  const rota_min = sh.reduce((t, s) => t + shiftMinutes(s), 0);
  const now = Date.parse(nowIso), today = london(nowIso).date;
  let clocked = 0, open = false;
  const flags: { kind: string; ev?: string | null }[] = [];
  for (const p of pairs) {
    if (p.in && p.out) clocked += (Date.parse(p.out.device_at) - Date.parse(p.in.device_at)) / 60000;
    else if (p.in && !p.out) {
      if (now - Date.parse(p.in.device_at) <= maxOpenH * 3600e3 && date === today) open = true;
      else flags.push({ kind: "no_out", ev: p.in.id });
    } else if (p.out && !p.in) flags.push({ kind: "no_in", ev: p.out.id });
    for (const e of [p.in, p.out]) if (e && e.source !== "manager" && !e.checked_by) {
      if (e.inside_fence === false) flags.push({ kind: "away", ev: e.id });
      else if (e.inside_fence == null && e.accuracy_m == null) flags.push({ kind: "noloc", ev: e.id });   // the phone didn't share where it was
    }
  }
  const brk = clocked > 0 ? sh.reduce((t, s) => t + (Number(s.break_minutes) || 0), 0) : 0;
  const worked_min = Math.max(0, Math.round(clocked - brk));
  const ins = pairs.filter((p) => p.in).map((p) => p.in!).sort((a, b) => a.device_at.localeCompare(b.device_at));
  const outs = pairs.filter((p) => p.out).map((p) => p.out!).sort((a, b) => a.device_at.localeCompare(b.device_at));
  let late_min = 0;
  if (ins.length && sh.length) {
    const d = london(ins[0].device_at).min - hm2min(sh[0].start_time);
    if (d > grace) late_min = Math.round(d);
  }
  // On the rota, the shift has ended, not off, and no clock-in at all
  if (sh.length && !pairs.length && !off) {
    const end = Date.parse(londonToUtc(date, sh[sh.length - 1].end_time.slice(0, 5)));
    if (end < now) flags.push({ kind: "missing" });
  }
  return {
    date, rota_min, worked_min, late_min, first_in: ins[0] ? ins[0].device_at : null, last_out: outs.length ? outs[outs.length - 1].device_at : null,
    open, pairs, shifts: sh, off, flags,
  };
}

/* ---------- kinds of time off ----------
 * Admin > Kinds of time off renames them, says which come out of the yearly allowance and which are paid,
 * hides any that aren't used, and adds new ones. The eight built-in kinds are stored in holiday_bookings.type;
 * a kind an admin adds is stored as type "other" with its own leave_key, so older code still reads it. */
export type LeaveType = { key: string; label: string; short: string; allowance: boolean; paid: boolean; on: boolean; base: boolean };
export const BASE_LEAVE = ["holiday", "day_off", "unpaid", "dependants", "medical", "bereavement", "jury", "other"];
export const LEAVE_PRESET: LeaveType[] = [
  { key: "holiday", label: "Holiday", short: "H", allowance: true, paid: true, on: true, base: true },
  { key: "day_off", label: "Day off", short: "D", allowance: false, paid: true, on: true, base: true },
  { key: "unpaid", label: "Unpaid leave", short: "U", allowance: false, paid: false, on: true, base: true },
  { key: "dependants", label: "Time off for dependants", short: "Dp", allowance: false, paid: true, on: true, base: true },
  { key: "medical", label: "Medical appointment", short: "M", allowance: false, paid: true, on: true, base: true },
  { key: "bereavement", label: "Bereavement", short: "B", allowance: false, paid: true, on: true, base: true },
  { key: "jury", label: "Jury service", short: "J", allowance: false, paid: true, on: true, base: true },
  { key: "other", label: "Other leave", short: "O", allowance: false, paid: true, on: true, base: true },
];
export const LEAVE_KEY = /^[a-z][a-z0-9_]{1,30}$/;
// The saved list over the preset: every built-in kind is always there (holiday always uses the allowance and is
// always offered), then the added kinds in their saved order.
export function leaveTypes(saved?: { types?: Partial<LeaveType>[] } | null): LeaveType[] {
  const list = Array.isArray(saved?.types) ? saved!.types! : [];
  const by = new Map(list.map((t) => [String(t.key), t]));
  const out: LeaveType[] = LEAVE_PRESET.map((p) => {
    const t = by.get(p.key) || {};
    return {
      key: p.key, base: true, label: String(t.label || p.label), short: String(t.short || p.short),
      allowance: p.key === "holiday" ? true : t.allowance ?? p.allowance, paid: t.paid ?? p.paid, on: p.key === "holiday" ? true : t.on ?? p.on,
    };
  });
  for (const t of list) {
    const k = String(t.key || "");
    if (BASE_LEAVE.includes(k) || !LEAVE_KEY.test(k) || out.some((x) => x.key === k)) continue;
    out.push({ key: k, base: false, label: String(t.label || k), short: String(t.short || k[0].toUpperCase()), allowance: !!t.allowance, paid: t.paid !== false, on: t.on !== false });
  }
  return out;
}
// The kind a booking row is: its leave_key if an admin added the kind, else its type.
export const kindOf = (row: { type?: string | null; leave_key?: string | null }) => row.leave_key || row.type || "holiday";
// What to store for a kind: built-in kinds in type; added kinds as type "other" plus leave_key.
export const storeKind = (key: string) => BASE_LEAVE.includes(key) ? { type: key, leave_key: null } : { type: "other", leave_key: key };
// A short key for a new kind from its name: "Wellbeing day" -> "wellbeing_day".
export function leaveKeyFor(label: string, taken: string[]) {
  let k = String(label).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24);
  if (!/^[a-z]/.test(k)) k = "k_" + k;
  if (k.length < 2) k = "kind";
  let out = k, n = 2;
  while (taken.includes(out) || BASE_LEAVE.includes(out)) out = `${k}_${n++}`;
  return out;
}

/* ---------- passwords for staff logins ---------- */
export function passwordProblem(p: string, email: string) {
  if (p.length < 10) return "Use at least 10 characters.";
  if (p.length > 128) return "That’s too long. Use 128 characters or fewer.";
  if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) return "Use letters and at least one number.";
  const local = String(email || "").split("@")[0].toLowerCase();
  if (local.length >= 4 && p.toLowerCase().includes(local)) return "Don’t put your email in your password.";
  if (/^(.)\1+$/.test(p) || /password|y2k ?vintage|12345678|qwerty|letmein/i.test(p)) return "That password is too easy to guess.";
  return "";
}

export const validEmail = (s: string) => /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(s) && s.length <= 200;
export function maskEmail(s: string) {
  const [a, b] = String(s).split("@");
  return (a.length <= 2 ? a[0] + "•" : a.slice(0, 2) + "•".repeat(Math.min(6, a.length - 2))) + "@" + (b || "");
}

/* ---------- office teams: set hours ----------
 * Shops build a rota each month. Every other team is an office team: each person has set hours a week, by
 * weekday (0 is Sunday), and a change on the rota replaces one day (other hours, or off). Bank holidays are
 * off unless changed, and a day on a shop's rota replaces their set hours that day. */
export type SetDay = { s: string; e: string; b: number };
export type Week = Record<string, SetDay>;
export const TEAM_DAY = { start: "09:00", end: "17:30", brk: 30 };   // a team's hours until an admin sets them
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
// A week as sent from the page, checked. null: not set; {}: no set hours. Throws on anything else.
export function cleanWeek(v: unknown): Week | null {
  if (v == null) return null;
  if (typeof v !== "object" || Array.isArray(v)) throw new Error("hours");
  const out: Week = {};
  for (const [k, x] of Object.entries(v as Record<string, any>)) {
    if (!/^[0-6]$/.test(k) || !x || typeof x !== "object") throw new Error("hours");
    const s = String(x.s || ""), e = String(x.e || ""), b = x.b == null || x.b === "" ? 0 : Number(x.b);
    if (!HHMM.test(s) || !HHMM.test(e) || e <= s) throw new Error("hours");
    if (!Number.isInteger(b) || b < 0 || b > 240 || hm2min(e) - hm2min(s) - b <= 0) throw new Error("hours");
    out[k] = { s, e, b };
  }
  return out;
}
export type Change = { id?: string; day: string; start_time: string | null; end_time: string | null; break_minutes?: number | null; note?: string | null };
export type OfficeDay = { date: string; start: string; end: string; brk: number; note: string | null; change: boolean; id: string | null };
// One person's days in between two dates: a change wins; otherwise their set hours for that weekday.
export function officeDays(from: string, to: string, week: Week | null, changes: Map<string, Change>, bank: Set<string>, busy: Set<string> = new Set()): OfficeDay[] {
  const out: OfficeDay[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const ch = changes.get(d);
    if (ch) {
      if (ch.start_time && ch.end_time) out.push({ date: d, start: ch.start_time.slice(0, 5), end: ch.end_time.slice(0, 5), brk: Number(ch.break_minutes) || 0, note: ch.note || null, change: true, id: ch.id || null });
      continue;
    }
    if (!week || bank.has(d) || busy.has(d)) continue;
    const w = week[String(dow(d))];
    if (w) out.push({ date: d, start: w.s, end: w.e, brk: Number(w.b) || 0, note: null, change: false, id: null });
  }
  return out;
}
// A team's hours on someone's usual days (Monday to Friday when they have none): "use the team's hours".
export function teamWeek(day: { start: string; end: string; brk: number }, usual: number[] | null | undefined): Week {
  const out: Week = {};
  for (const d of usual && usual.length ? usual : [1, 2, 3, 4, 5]) out[String(d)] = { s: day.start, e: day.end, b: day.brk };
  return out;
}
