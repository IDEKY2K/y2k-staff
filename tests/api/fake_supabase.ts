// A small in-memory stand-in for supabase-js, for running the staff-app function locally with made-up
// data (tests/api/run.ts). It knows every table's real columns (schema.json), so a wrong column name
// fails here the way it would against the real database. Only the parts of the API the function uses.
import schema from "./schema.json" with { type: "json" };

type Row = Record<string, any>;
const S = schema as Record<string, string[]>;
export const tables: Record<string, Row[]> = {};
for (const t of Object.keys(S)) tables[t] = [];
let seq = 1000;

const PK: Record<string, string[]> = {
  staff_sessions: ["token_hash"], staff_account_sessions: ["token_hash"], staff_settings: ["key"], staff_bank_holidays: ["date"],
  staff_work_settings: ["employee_id"], holiday_allowances: ["employee_id", "year"], timesheet_weeks: ["employee_id", "week_start"],
};
const UNIQUE: Record<string, string[][]> = {
  staff_accounts: [["employee_id"], ["email"], ["invite_hash"]], clock_events: [["client_id"]], staff_admin_lock: [["id"]], rota_changes: [["employee_id", "day"]],
};
const DEFAULTS: Record<string, () => Row> = {
  staff_accounts: () => ({ level: "staff", group_ids: [], pay_access: false, status: "invited", created_at: now(), updated_at: now() }),
  clock_events: () => ({ received_at: now(), offline: false, source: "phone", voided: false }),
  timesheet_weeks: () => ({ status: "open" }),
  staff_notifications: () => ({ created_at: now(), read_at: null }),
  staff_audit: () => ({ at: now() }), staff_login_attempts: () => ({ at: now() }), staff_account_attempts: () => ({ at: now() }),
  employee_changes: () => ({ changed_at: now() }), staff_account_sessions: () => ({ created_at: now() }), staff_sessions: () => ({ created_at: now() }),
  employees: () => ({ active: true, created_at: now(), updated_at: now(), line_manager_ids: [], additional_locations: [] }),
  rota_groups: () => ({ member_ids: [], include_ids: [], exclude_ids: [], active: true, rota_mode: "shifts", sort: 0 }),
  rota_shifts: () => ({ created_at: now(), updated_at: now() }), rota_group_periods: () => ({ status: "draft", created_at: now() }),
  holiday_bookings: () => ({}), sickness_records: () => ({ created_at: now(), fit_note: false, rtw_done: false }), rota_changes: () => ({ updated_at: now() }),
};
const BIGINT = new Set(["staff_audit", "staff_login_attempts", "staff_account_attempts", "employee_changes"]);
function now() { return new Date().toISOString(); }

function cols(table: string, list: string) {
  if (!S[table]) throw new Error(`fake db: no table ${table}`);
  if (list === "*" || !list) return S[table];
  const out = list.split(",").map((x) => x.trim()).filter(Boolean);
  for (const c of out) if (!S[table].includes(c)) throw new Error(`fake db: ${table} has no column ${c}`);
  return out;
}
function check(table: string, c: string) { if (!S[table].includes(c)) throw new Error(`fake db: ${table} has no column ${c}`); }
const cmp = (a: any, b: any) => (a == null ? (b == null ? 0 : -1) : b == null ? 1 : a < b ? -1 : a > b ? 1 : 0);

class Q {
  op = "select"; f: ((r: Row) => boolean)[] = []; ord: [string, boolean][] = []; lim: number | null = null; rng: [number, number] | null = null;
  sel: string | null = null; ret = false; cnt = false; head = false; one: "" | "single" | "maybe" = ""; payload: any = null; conflict: string[] | null = null;
  constructor(public t: string) { if (!S[t]) throw new Error(`fake db: no table ${t}`); }
  select(c = "*", o: any = {}) { if (this.op === "select") this.sel = c; else { this.ret = true; this.sel = c; } if (o.count) this.cnt = true; if (o.head) this.head = true; cols(this.t, c); return this; }
  insert(p: any) { this.op = "insert"; this.payload = p; return this; }
  update(p: any) { this.op = "update"; this.payload = p; for (const k of Object.keys(p)) check(this.t, k); return this; }
  upsert(p: any, o: any = {}) { this.op = "upsert"; this.payload = p; this.conflict = o.onConflict ? o.onConflict.split(",") : PK[this.t] || ["id"]; return this; }
  delete() { this.op = "delete"; return this; }
  eq(c: string, v: any) { check(this.t, c); this.f.push((r) => r[c] === v); return this; }
  neq(c: string, v: any) { check(this.t, c); this.f.push((r) => r[c] !== v); return this; }
  in(c: string, v: any[]) { check(this.t, c); this.f.push((r) => v.includes(r[c])); return this; }
  gte(c: string, v: any) { check(this.t, c); this.f.push((r) => r[c] != null && r[c] >= v); return this; }
  lte(c: string, v: any) { check(this.t, c); this.f.push((r) => r[c] != null && r[c] <= v); return this; }
  gt(c: string, v: any) { check(this.t, c); this.f.push((r) => r[c] != null && r[c] > v); return this; }
  lt(c: string, v: any) { check(this.t, c); this.f.push((r) => r[c] != null && r[c] < v); return this; }
  is(c: string, v: any) { check(this.t, c); this.f.push((r) => (v === null ? r[c] == null : r[c] === v)); return this; }
  not(c: string, op: string, v: any) { check(this.t, c); if (op !== "is" || v !== null) throw new Error("fake db: not() only does is null"); this.f.push((r) => r[c] != null); return this; }
  ilike(c: string, pat: string) {
    check(this.t, c);
    const re = new RegExp("^" + pat.replace(/\\([%_\\])/g, "\u0000$1").replace(/[.*+?^${}()|[\]]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".").replace(/\u0000(.)/g, (_m, x) => "\\" + x) + "$", "i");
    this.f.push((r) => re.test(String(r[c] ?? ""))); return this;
  }
  or(s: string) {
    const parts = s.split(",").map((p) => { const [c, op, ...v] = p.split("."); check(this.t, c); return { c, op, v: v.join(".") }; });
    this.f.push((r) => parts.some(({ c, op, v }) => op === "is" ? (v === "null" ? r[c] == null : String(r[c]) === v)
      : op === "gte" ? r[c] != null && r[c] >= v : op === "lte" ? r[c] != null && r[c] <= v : op === "eq" ? String(r[c]) === v
      : op === "gt" ? r[c] != null && r[c] > v : op === "lt" ? r[c] != null && r[c] < v : (() => { throw new Error("fake db: or op " + op); })()));
    return this;
  }
  order(c: string, o: any = {}) { check(this.t, c); this.ord.push([c, o.ascending !== false]); return this; }
  limit(n: number) { this.lim = n; return this; }
  range(a: number, b: number) { this.rng = [a, b]; return this; }
  single() { this.one = "single"; return this; }
  maybeSingle() { this.one = "maybe"; return this; }
  then(res: (v: any) => any, rej?: (e: any) => any) { try { return Promise.resolve(this.run()).then(res, rej); } catch (e) { return Promise.reject(e).then(res, rej); } }
  shape(rows: Row[]) {
    const c = cols(this.t, this.sel || "*");
    return rows.map((r) => { const o: Row = {}; for (const k of c) o[k] = structuredClone(r[k] ?? null); return o; });
  }
  dup(row: Row, except: Row | null) {
    for (const keys of [...(UNIQUE[this.t] || []), ...(PK[this.t] ? [PK[this.t]] : [])]) {
      if (keys.some((k) => row[k] == null)) continue;
      const hit = tables[this.t].find((r) => r !== except && keys.every((k) => String(r[k]).toLowerCase() === String(row[k]).toLowerCase()));
      if (hit) return true;
    }
    return false;
  }
  fresh(p: Row) {
    for (const k of Object.keys(p)) check(this.t, k);
    const row: Row = { ...(DEFAULTS[this.t] ? DEFAULTS[this.t]() : {}), ...structuredClone(p) };
    if (S[this.t].includes("id") && row.id == null) row.id = BIGINT.has(this.t) ? ++seq : crypto.randomUUID();
    for (const k of S[this.t]) if (!(k in row)) row[k] = null;
    return row;
  }
  run(): any {
    const T = tables[this.t];
    let out: Row[] = [];
    if (this.op === "insert") {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload];
      for (const p of list) {
        const row = this.fresh(p);
        if (this.dup(row, null)) return this.fin(null, { code: "23505", message: "duplicate key" });
        T.push(row); out.push(row);
      }
    } else if (this.op === "upsert") {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload];
      for (const p of list) {
        const hit = T.find((r) => this.conflict!.every((k) => r[k] === p[k]));
        if (hit) { for (const k of Object.keys(p)) { check(this.t, k); hit[k] = structuredClone(p[k]); } out.push(hit); }
        else { const row = this.fresh(p); T.push(row); out.push(row); }
      }
    } else {
      const hits = T.filter((r) => this.f.every((fn) => fn(r)));
      if (this.op === "update") {
        for (const r of hits) {
          const next = { ...r, ...structuredClone(this.payload) };
          if (this.dup(next, r)) return this.fin(null, { code: "23505", message: "duplicate key" });
          Object.assign(r, structuredClone(this.payload));
        }
        out = hits;
      } else if (this.op === "delete") { tables[this.t] = T.filter((r) => !hits.includes(r)); out = hits; }
      else {
        out = hits.slice();
        if (this.ord.length) out.sort((a, b) => { for (const [c, asc] of this.ord) { const d = cmp(a[c], b[c]); if (d) return asc ? d : -d; } return 0; });
        const total = out.length;
        if (this.rng) out = out.slice(this.rng[0], this.rng[1] + 1);
        if (this.lim != null) out = out.slice(0, this.lim);
        if (this.head) return { data: null, error: null, count: total };
        return this.fin(this.shape(out), null, this.cnt ? total : null);
      }
    }
    if (!this.ret) return { data: null, error: null };
    return this.fin(this.shape(out), null);
  }
  fin(rows: Row[] | null, error: any, count: number | null = null) {
    if (error) return { data: null, error, count: null };
    if (this.one === "single") return rows!.length === 1 ? { data: rows![0], error: null } : { data: null, error: { message: `single: ${rows!.length} rows` } };
    if (this.one === "maybe") return rows!.length > 1 ? { data: null, error: { message: "maybeSingle: many rows" } } : { data: rows![0] || null, error: null };
    return { data: rows, error: null, count };
  }
}

export const storage: Record<string, string[]> = { "employee-photos": [] };
// Which schema each table lives in on the real database: everything is in `staff` except these.
const PUBLIC = new Set(["employees", "employee_changes", "directory_users", "directory_sessions", "directory_login_attempts", "zite_employee_imports"]);
export function createClient(_url?: unknown, _key?: unknown, o: any = {}) {
  const schema = o?.db?.schema || "public";
  return {
    from: (t: string) => {
      const home = PUBLIC.has(t) ? "public" : "staff";
      if (home !== schema) throw new Error(`fake db: ${t} is in the ${home} schema, not ${schema}`);
      return new Q(t);
    },
    storage: {
      from: (b: string) => ({
        createSignedUrls: async (paths: string[]) => ({ data: paths.map((p) => ({ path: p, signedUrl: `https://example.invalid/${b}/${p}?signed` })), error: null }),
        createSignedUploadUrl: async (p: string) => ({ data: { signedUrl: `https://example.invalid/upload/${p}` }, error: null }),
        list: async (dir: string, o: any) => ({ data: (storage[b] || []).filter((p) => p.startsWith(dir + "/") && p.includes(o?.search || "")).map((p) => ({ name: p.slice(dir.length + 1) })), error: null }),
        remove: async (ps: string[]) => { storage[b] = (storage[b] || []).filter((p) => !ps.includes(p)); return { data: null, error: null }; },
      }),
    },
  };
}
