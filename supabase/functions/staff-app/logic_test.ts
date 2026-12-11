// deno test supabase/functions/staff-app/logic_test.ts   (made-up people only)
import * as L from "./logic.ts";

function eq(a: unknown, b: unknown, msg = "") {
  const x = JSON.stringify(a), y = JSON.stringify(b);
  if (x !== y) throw new Error(`${msg} expected ${y} got ${x}`);
}

const emps: L.Emp[] = [
  { id: "a", full_name: "Ann Boss", job_title: "Head of Retail", location: "Office", line_manager_ids: [] },
  { id: "b", full_name: "Bo Store", job_title: "Store Manager", location: "Shop One", line_manager_ids: ["a"] },
  { id: "c", full_name: "Cy Sales", job_title: "Sales Assistant", location: "Shop One", line_manager_ids: ["b"] },
  { id: "d", full_name: "Di Sales", job_title: "Sales Assistant", location: "Shop Two", additional_locations: ["Shop One"], line_manager_ids: ["b"] },
  { id: "e", full_name: "Ed Gone", job_title: "Sales Assistant", location: "Shop One", active: false },
  { id: "f", full_name: null, job_title: "Supervisor", location: "Shop One", role_status: "Hiring" },
  { id: "g", full_name: "Gi Senior", job_title: "Senior Store Manager", location: "Shop One", line_manager_ids: ["a"] },
  { id: "h", full_name: "Hu Stock", job_title: "Stock Coordinator", location: "Office", line_manager_ids: ["c"] },
];
const stores = new Map([["s1", "Shop One"], ["s2", "Shop Two"]]);

Deno.test("shop members: shop-floor roles, other shops, added and left out", () => {
  eq(L.membersOf({ id: "g1", kind: "shop", store_id: "s1" }, emps, stores), ["b", "c", "d"]);
  eq(L.membersOf({ id: "g1", kind: "shop", store_id: "s1", exclude_ids: ["d"], include_ids: ["h", "e"] }, emps, stores), ["b", "c", "h"]);
  eq(L.membersOf({ id: "t", kind: "team", store_id: null, member_ids: ["h", "e", "a"] }, emps, stores), ["h", "a"]);
});

Deno.test("report tree goes all the way down and survives loops", () => {
  eq([...L.reportTree(emps, "a")].sort(), ["b", "c", "d", "g", "h"]);
  eq([...L.reportTree(emps, "b")].sort(), ["c", "d", "h"]);
  const loop: L.Emp[] = [{ id: "x", line_manager_ids: ["y"] }, { id: "y", line_manager_ids: ["x"] }];
  eq([...L.reportTree(loop, "x")], ["y"]);
});

Deno.test("distance and fence", () => {
  const d = L.metres(51.5236, -0.0717, 51.5236, -0.0574);   // about 1 km east
  if (d < 950 || d > 1050) throw new Error("distance " + d);
  eq(L.inside(160, 150, 20), true);
  eq(L.inside(300, 150, 500), false);   // accuracy only helps up to 100 m
});

Deno.test("London time both sides of the clocks changing", () => {
  eq(L.london("2026-12-10T11:46:00Z").hm, "11:46");
  eq(L.london("2026-07-10T10:46:00Z").hm, "11:46");
  eq(L.londonToUtc("2026-07-10", "11:46"), "2026-07-10T10:46:00.000Z");
  eq(L.londonToUtc("2026-12-10", "17:30"), "2026-12-10T17:30:00.000Z");
  eq(L.mondayOf("2026-12-13"), "2026-12-07");
  eq(L.mondayOf("2026-12-07"), "2026-12-07");
});

const ev = (id: string, kind: "in" | "out", at: string, extra: Partial<L.Ev> = {}): L.Ev => ({ id, employee_id: "c", kind, device_at: at, inside_fence: true, source: "phone", ...extra });

Deno.test("pairs: normal day, missed clock-out, missed clock-in", () => {
  const days = L.pairsByDay([
    ev("1", "in", "2026-12-07T11:52:00Z"), ev("2", "out", "2026-12-07T20:15:00Z"),
    ev("3", "in", "2026-12-08T11:44:00Z"),                      // forgot to clock out
    ev("4", "in", "2026-12-09T11:43:00Z"), ev("5", "out", "2026-12-09T20:16:00Z"),
    ev("6", "out", "2026-12-10T20:10:00Z"),                     // forgot to clock in
    ev("7", "in", "2026-12-11T09:00:00Z", { voided: true }),
  ]);
  eq([...days.keys()], ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]);
  eq(days.get("2026-12-08")!.map((p) => [p.in?.id, p.out?.id ?? null]), [["3", null]]);
  eq(days.get("2026-12-10")!.map((p) => [p.in?.id ?? null, p.out?.id]), [[null, "6"]]);
});

Deno.test("a day: hours, break, lateness and flags", () => {
  const shift: L.Shift = { employee_id: "c", shift_date: "2026-12-07", start_time: "11:45:00", end_time: "20:15:00", break_minutes: 30 };
  const now = "2026-12-11T12:00:00Z";
  const days = L.pairsByDay([ev("1", "in", "2026-12-07T11:52:00Z"), ev("2", "out", "2026-12-07T20:15:00Z", { inside_fence: false })]);
  const d = L.dayOf("2026-12-07", [shift], days.get("2026-12-07")!, null, now);
  eq([d.rota_min, d.worked_min, d.late_min], [480, 473, 7]);
  eq(d.flags.map((f) => f.kind), ["away"]);
  // on time within the 5 minute grace
  const ok = L.dayOf("2026-12-07", [shift], L.pairsByDay([ev("1", "in", "2026-12-07T11:49:00Z"), ev("2", "out", "2026-12-07T20:15:00Z")]).get("2026-12-07")!, null, now);
  eq(ok.late_min, 0);
  // on the rota, nothing clocked, not off: missing; off on holiday: nothing to check
  eq(L.dayOf("2026-12-08", [{ ...shift, shift_date: "2026-12-08" }], [], null, now).flags.map((f) => f.kind), ["missing"]);
  eq(L.dayOf("2026-12-08", [{ ...shift, shift_date: "2026-12-08" }], [], "holiday", now).flags.length, 0);
  // still in today: open, not a missed clock-out
  const t = L.dayOf("2026-12-11", [], L.pairsByDay([ev("9", "in", "2026-12-11T09:00:00Z")]).get("2026-12-11")!, null, now);
  eq([t.open, t.flags.length], [true, 0]);
  // a manager's fix is never flagged
  const m = L.dayOf("2026-12-07", [shift], L.pairsByDay([ev("1", "in", "2026-12-07T11:45:00Z", { inside_fence: null, source: "manager" }), ev("2", "out", "2026-12-07T20:15:00Z")]).get("2026-12-07")!, null, now);
  eq(m.flags.length, 0);
  // no location from the phone: check it; a place with no map pin: nothing to check
  const nl = L.dayOf("2026-12-07", [shift], L.pairsByDay([ev("1", "in", "2026-12-07T11:45:00Z", { inside_fence: null, accuracy_m: null }), ev("2", "out", "2026-12-07T20:15:00Z")]).get("2026-12-07")!, null, now);
  eq(nl.flags.map((f) => f.kind), ["noloc"]);
  const np = L.dayOf("2026-12-07", [shift], L.pairsByDay([ev("1", "in", "2026-12-07T11:45:00Z", { inside_fence: null, accuracy_m: 12 }), ev("2", "out", "2026-12-07T20:15:00Z")]).get("2026-12-07")!, null, now);
  eq(np.flags.length, 0);
});

Deno.test("passwords", () => {
  eq(L.passwordProblem("short1", "cy@example.com") !== "", true);
  eq(L.passwordProblem("onlyletters", "cy@example.com") !== "", true);
  eq(L.passwordProblem("cysales2026!", "cysales@example.com") !== "", true);
  eq(L.passwordProblem("blue-tram-42-river", "cy@example.com"), "");
  eq(L.maskEmail("cysales@example.com"), "cy•••••@example.com");
});

Deno.test("office set hours: changes win, bank holidays and shop days are off", () => {
  const week = L.cleanWeek({ "1": { s: "08:00", e: "16:30", b: 30 }, "2": { s: "08:00", e: "16:30", b: 30 }, "5": { s: "09:00", e: "13:00", b: 0 } })!;
  // Mon 14 Dec 2026 to Sun 20 Dec 2026
  const ch = new Map<string, L.Change>([
    ["2026-12-15", { day: "2026-12-15", start_time: null, end_time: null }],                                // off on a usual day
    ["2026-12-16", { day: "2026-12-16", start_time: "10:00:00", end_time: "18:00:00", break_minutes: 60 }], // an extra day
  ]);
  const got = L.officeDays("2026-12-14", "2026-12-20", week, ch, new Set(["2026-12-18"]), new Set());
  eq(got.map((d) => [d.date, d.start, d.end, d.brk, d.change]), [["2026-12-14", "08:00", "16:30", 30, false], ["2026-12-16", "10:00", "18:00", 60, true]]);
  // a shop shift that day replaces the set hours; no week means only changes
  eq(L.officeDays("2026-12-14", "2026-12-14", week, new Map(), new Set(), new Set(["2026-12-14"])).length, 0);
  eq(L.officeDays("2026-12-14", "2026-12-20", null, ch, new Set(), new Set()).map((d) => d.date), ["2026-12-16"]);
  eq(L.officeDays("2026-12-14", "2026-12-20", {}, new Map(), new Set(), new Set()).length, 0);
});

Deno.test("office set hours are checked", () => {
  eq(L.cleanWeek(null), null);
  eq(L.cleanWeek({}), {});
  for (const bad of [[], "x", { "7": { s: "09:00", e: "17:00", b: 0 } }, { "1": { s: "9:00", e: "17:00", b: 0 } }, { "1": { s: "17:00", e: "09:00", b: 0 } },
    { "1": { s: "09:00", e: "10:00", b: 60 } }, { "1": { s: "09:00", e: "17:00", b: 300 } }, { "1": null }]) {
    let threw = false;
    try { L.cleanWeek(bad); } catch { threw = true; }
    if (!threw) throw new Error("should refuse " + JSON.stringify(bad));
  }
  eq(L.teamWeek(L.TEAM_DAY, null), { "1": { s: "09:00", e: "17:30", b: 30 }, "2": { s: "09:00", e: "17:30", b: 30 }, "3": { s: "09:00", e: "17:30", b: 30 }, "4": { s: "09:00", e: "17:30", b: 30 }, "5": { s: "09:00", e: "17:30", b: 30 } });
  eq(Object.keys(L.teamWeek({ start: "10:00", end: "14:00", brk: 0 }, [2, 4])), ["2", "4"]);
});
