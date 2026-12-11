// Pure helpers for the staff app API: no database and no network, so they can be tested on their own
// (logic_test.ts). Times: rotas are London wall-clock times; clock-ins are stored as instants (UTC).

/* ---------- who is on which rota ---------- */
// Shop rotas list shop-floor roles only (store manager, assistant manager, floor manager, supervisor,
// sales assistant). Senior and head-office roles never do. Same rule as the page.
export const SHOP_ROLE = /\b(store manager|assistant (store )?manager|floor manager|supervisor|sales assistant)\b/i;
export const NOT_SHOP = /\b(senior|head|area|regional)\b/i;
export const shopRole = (title?: string | null) => !!title && SHOP_ROLE.test(title) && !NOT_SHOP.test(title);
export const live = (e: any) => !!e && e.active !== false && e.role_status !== "Hiring" && !!e.full_name;
export const leadTitle = (title?: string | null) => /manager|supervisor|lead\b|head\b/i.test(title || "");

export type Emp = { id: string; full_name?: string | null; preferred_name?: string | null; job_title?: string | null; location?: string | null;
  additional_locations?: string[] | null; line_manager_ids?: string[] | null; role_status?: string | null; active?: boolean | null };
export type Group = { id: string; kind: string; store_id: string | null; member_ids?: string[] | null; include_ids?: string[] | null; exclude_ids?: string[] | null };

// A team lists its own people in order; a shop lists its shop-floor staff, plus anyone added, minus anyone left out.
export function membersOf(g: Group, emps: Emp[], storeName: Map<string, string>): string[] {
  const by = new Map(emps.map((e) => [e.id, e]));
  if (g.kind === "team") return (g.member_ids || []).filter((id) => live(by.get(id)));
  const n = storeName.get(g.store_id || "") || "", ex = new Set(g.exclude_ids || []);
  const out = emps.filter((e) => live(e) && shopRole(e.job_title) && !ex.has(e.id) &&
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
export const MAX_OPEN_H = 16;       // an "in" with no "out" for longer than this was a missed clock-out

export type Pair = { in: Ev | null; out: Ev | null };
// One person's clock-ins and outs (any order) as in/out pairs, each put on the London day it started.
// An "in" followed by another "in", or left open for more than 16 hours, is a missed clock-out;
// an "out" with nothing open is a missed clock-in.
export function pairsByDay(events: Ev[]) {
  const evs = events.filter((e) => !e.voided).sort((a, b) => a.device_at.localeCompare(b.device_at));
  const days = new Map<string, Pair[]>();
  const put = (p: Pair) => { const k = london((p.in || p.out)!.device_at).date; (days.get(k) || days.set(k, []).get(k)!).push(p); };
  let open: Ev | null = null;
  for (const e of evs) {
    if (open && Date.parse(e.device_at) - Date.parse(open.device_at) > MAX_OPEN_H * 3600e3) { put({ in: open, out: null }); open = null; }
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
export function dayOf(date: string, shifts: Shift[], pairs: Pair[], off: string | null, nowIso: string, grace = 5): Day {
  const sh = shifts.slice().sort((a, b) => a.start_time.localeCompare(b.start_time));
  const rota_min = sh.reduce((t, s) => t + shiftMinutes(s), 0);
  const now = Date.parse(nowIso), today = london(nowIso).date;
  let clocked = 0, open = false;
  const flags: { kind: string; ev?: string | null }[] = [];
  for (const p of pairs) {
    if (p.in && p.out) clocked += (Date.parse(p.out.device_at) - Date.parse(p.in.device_at)) / 60000;
    else if (p.in && !p.out) {
      if (now - Date.parse(p.in.device_at) <= MAX_OPEN_H * 3600e3 && date === today) open = true;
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
