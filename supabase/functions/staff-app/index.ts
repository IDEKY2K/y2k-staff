// Y2K staff app API. The staff app page talks only to this function.
// All staff_* / rota_* / holiday_* / sickness_* / clock_* / timesheet_* tables have RLS on,
// no policies and no grants to anon/authenticated, so this function (service role) is the only way in.
//
// Phase 1: one admin lock (Sameer only). The lock passcode is set once on a setup screen,
// which needs Sameer's current directory passcode, so no secret ever passes through chat or code.
// Phase 4 replaces the lock with per-person Supabase Auth logins.
// verify_jwt is off because the function does its own auth.
import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const ALLOWED_ORIGINS = [
  /^https:\/\/y2k-staff(-[a-z0-9-]+)?\.vercel\.app$/,
  /^http:\/\/localhost(:\d+)?$/,
];
const BUCKET = "employee-photos";
const SESSION_DAYS = 7;
const MAX_FAILS = 5;            // wrong tries allowed per 15 minutes
const ITERATIONS = 210000;
const ADMIN_LABEL = "Sameer";   // whose directory passcode authorises the one-time setup
const STORE_COLS = "id,name,kind,lat,lng,radius_m,sort,active,warn_max_days,warn_weekend_off,warn_max_week_hours,warn_min_rest_hours";
const LIST_COLS = "id,employee_id,full_name,preferred_name,pronouns,job_title,function,location,additional_locations," +
  "line_manager_ids,role_status,active,old_profile,photo_path,work_email,start_date,working_pattern";

function cors(req: Request) {
  const o = req.headers.get("origin") || "";
  const ok = ALLOWED_ORIGINS.some((r) => r.test(o));
  return {
    "Access-Control-Allow-Origin": ok ? o : "https://y2k-staff.vercel.app",
    "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Cache-Control": "no-store",
  };
}

class Http extends Error { constructor(public status: number, msg: string) { super(msg); } }

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function sha256(s: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(h)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function pbkdf2(pass: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
}

// Stored as pbkdf2$<iterations>$<salt b64>$<hash b64> (same format as the directory)
async function hashPasscode(pass: string) {
  const salt = new Uint8Array(16); crypto.getRandomValues(salt);
  return `pbkdf2$${ITERATIONS}$${b64(salt)}$${b64(await pbkdf2(pass, salt, ITERATIONS))}`;
}
async function checkPasscode(pass: string, stored: string) {
  const [kind, iterS, saltS, hashS] = String(stored || "").split("$");
  if (kind !== "pbkdf2") return false;
  const a = await pbkdf2(pass, unb64(saltS), Number(iterS)), b = unb64(hashS);
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

// Strong passcode: 16+ characters with lower case, upper case, a number and a symbol.
function strongEnough(p: string) {
  if (p.length < 16 || p.length > 128) return "Use at least 16 characters.";
  if (!/[a-z]/.test(p) || !/[A-Z]/.test(p)) return "Mix upper and lower case letters.";
  if (!/[0-9]/.test(p)) return "Include at least one number.";
  if (!/[^A-Za-z0-9]/.test(p)) return "Include at least one symbol.";
  if (/(.)\1\1\1/.test(p)) return "Avoid the same character four times in a row.";
  return "";
}

const ipOf = (req: Request) => (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || null;

async function guardRate() {
  const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { count } = await db.from("staff_login_attempts").select("id", { count: "exact", head: true })
    .eq("ok", false).gte("at", since);
  if ((count || 0) >= MAX_FAILS) throw new Http(429, "Locked after too many wrong tries. Wait 15 minutes and try again.");
}

async function newSession() {
  const raw = new Uint8Array(32); crypto.getRandomValues(raw);
  const token = b64(raw).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" }[c]!));
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  const { error } = await db.from("staff_sessions").insert({ token_hash: await sha256(token), expires_at: expires });
  if (error) throw error;
  await db.from("staff_sessions").delete().lt("expires_at", new Date().toISOString());
  return { token, expires_at: expires };
}

async function audit(action: string, entity: string, entity_id: string | null, fields: string[] | null) {
  await db.from("staff_audit").insert({ actor: ADMIN_LABEL, action, entity, entity_id, fields });
}

async function status() {
  const { data } = await db.from("staff_admin_lock").select("id").maybeSingle();
  return { lock_set: !!data };
}

// One-time setup. Only works while no lock exists, and needs Sameer's directory passcode.
async function setup(req: Request, body: any) {
  await guardRate();
  if ((await status()).lock_set) throw new Http(409, "The passcode is already set.");
  const current = String(body.directory_passcode || "");
  const { data: u } = await db.from("directory_users").select("passcode_hash").eq("label", ADMIN_LABEL).eq("active", true).maybeSingle();
  const ok = !!u && current.length >= 4 && current.length <= 100 && await checkPasscode(current, u.passcode_hash);
  await db.from("staff_login_attempts").insert({ ok, ip: ipOf(req) });
  if (!ok) throw new Http(401, "That directory passcode isn't right.");
  const next = String(body.new_passcode || "");
  const weak = strongEnough(next);
  if (weak) throw new Http(400, weak);
  if (next === current) throw new Http(400, "Choose a passcode that's different from your directory one.");
  const { error } = await db.from("staff_admin_lock").insert({ id: 1, passcode_hash: await hashPasscode(next) });
  if (error) throw new Http(409, "The passcode is already set.");
  await audit("lock set", "staff_admin_lock", null, null);
  return await newSession();
}

async function unlock(req: Request, body: any) {
  await guardRate();
  const pass = String(body.passcode || "");
  const { data: lock } = await db.from("staff_admin_lock").select("passcode_hash").maybeSingle();
  if (!lock) throw new Http(409, "Set your passcode first.");
  const ok = pass.length >= 16 && pass.length <= 128 && await checkPasscode(pass, lock.passcode_hash);
  await db.from("staff_login_attempts").insert({ ok, ip: ipOf(req) });
  if (!ok) throw new Http(401, "That passcode isn't right.");
  return await newSession();
}

async function auth(req: Request) {
  const h = req.headers.get("authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!token || token.split(".").length === 3) throw new Http(401, "Please unlock.");
  const hash = await sha256(token);
  const { data } = await db.from("staff_sessions").select("token_hash,expires_at").eq("token_hash", hash).maybeSingle();
  if (!data || new Date(data.expires_at) < new Date()) throw new Http(401, "Please unlock.");
  return hash;
}

async function changePasscode(body: any) {
  const { data: lock } = await db.from("staff_admin_lock").select("passcode_hash").maybeSingle();
  if (!lock || !(await checkPasscode(String(body.passcode || ""), lock.passcode_hash))) throw new Http(401, "Your current passcode isn't right.");
  const next = String(body.new_passcode || "");
  const weak = strongEnough(next);
  if (weak) throw new Http(400, weak);
  await db.from("staff_admin_lock").update({ passcode_hash: await hashPasscode(next), set_at: new Date().toISOString() }).eq("id", 1);
  await db.from("staff_sessions").delete().neq("token_hash", "");   // sign out everywhere
  await audit("lock changed", "staff_admin_lock", null, null);
  return { ok: true };
}

async function signPhotos(rows: any[]) {
  const paths = rows.map((r) => r.photo_path).filter(Boolean);
  if (!paths.length) return rows;
  const { data } = await db.storage.from(BUCKET).createSignedUrls(paths, 3600);
  const map = new Map((data || []).map((d: any) => [d.path, d.signedUrl]));
  return rows.map((r) => ({ ...r, photo_url: r.photo_path ? map.get(r.photo_path) || null : null }));
}

// Everything the shell needs on first paint, in one round trip.
async function bootstrap() {
  const [emps, stores, groups] = await Promise.all([
    db.from("employees").select(LIST_COLS).order("full_name"),
    db.from("staff_stores").select(STORE_COLS).order("sort"),
    db.from("rota_groups").select("id,name,kind,store_id,member_ids,sort,rota_mode").eq("active", true).order("sort"),
  ]);
  if (emps.error) throw emps.error;
  if (stores.error) throw stores.error;
  if (groups.error) throw groups.error;
  const first = (e: any) => String(e.preferred_name || e.full_name || "").trim().split(/\s+/)[0].toLowerCase();
  const me = (emps.data || []).filter((e: any) => e.active !== false && first(e) === ADMIN_LABEL.toLowerCase());
  return {
    employees: await signPhotos(emps.data || []), stores: stores.data || [], groups: groups.data || [],
    me_id: me.length === 1 ? me[0].id : null,
  };
}

async function getOne(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Http(400, "Bad id.");
  const { data, error } = await db.from("employees").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Http(404, "That person isn't in the directory.");
  const [row] = await signPhotos([data]);
  return { employee: row };
}

async function saveStore(body: any) {
  const id = String(body.id || "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Http(400, "Bad store.");
  const num = (v: unknown) => (v === "" || v == null ? null : Number(v));
  const lat = num(body.lat), lng = num(body.lng), radius = num(body.radius_m);
  if ((lat == null) !== (lng == null)) throw new Http(400, "Enter both latitude and longitude, or neither.");
  if (lat != null && !(lat >= 49 && lat <= 61)) throw new Http(400, "Latitude should be a UK value, between 49 and 61.");
  if (lng != null && !(lng >= -9 && lng <= 2)) throw new Http(400, "Longitude should be a UK value, between -9 and 2.");
  if (radius == null || !(radius >= 25 && radius <= 2000)) throw new Http(400, "Radius must be 25 to 2000 metres.");
  const patch: Record<string, unknown> = { lat, lng, radius_m: Math.round(radius), updated_at: new Date().toISOString() };
  if (body.kind != null) {
    if (!["store", "head_office", "wholesale"].includes(String(body.kind))) throw new Http(400, "Unknown location type.");
    patch.kind = String(body.kind);
  }
  const { error } = await db.from("staff_stores").update(patch).eq("id", id);
  if (error) throw error;
  await audit("store pin", "staff_stores", id, Object.keys(patch).filter((k) => k !== "updated_at"));
  const { data } = await db.from("staff_stores").select(STORE_COLS).order("sort");
  return { stores: data || [] };
}


/* ---------- rota (phase 2) ----------
 * A rota belongs to a group: a shop (people based at that location) or a head-office team
 * (a fixed member list). The page is the Rota Builder; it saves a whole period at a time. */
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/i;
const SHIFT_COLS = "id,group_id,store_id,employee_id,shift_date,start_time,end_time,break_minutes,note,updated_at";
const GROUP_COLS = "id,name,kind,store_id,member_ids,sort,rota_mode";
const PERIOD_COLS = "id,group_id,start_date,end_date,status,published_at,published_by,saved_at";

function isoDate(d: Date) { return d.toISOString().slice(0, 10); }
function addDays(s: string, n: number) { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return isoDate(d); }
function firstMondayOnOrAfter(s: string) { const d = new Date(s + "T00:00:00Z"); const k = (8 - d.getUTCDay()) % 7; d.setUTCDate(d.getUTCDate() + k); return isoDate(d); }
function monthStart(month: string) { if (!/^\d{4}-\d{2}$/.test(month)) throw new Http(400, "Bad month."); return `${month}-01`; }
function nextMonth(month: string) { const [y, m] = month.split("-").map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; }
function time(v: unknown) {
  const s = String(v || "").trim();
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Http(400, "Times must be like 09:30.");
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}
async function groupOf(id: string) {
  if (!UUID.test(id)) throw new Http(400, "Bad rota.");
  const { data } = await db.from("rota_groups").select(GROUP_COLS).eq("id", id).maybeSingle();
  if (!data) throw new Http(404, "That rota doesn't exist.");
  return data;
}

// The period shown for a month: a saved one starting near that month, else whole weeks from the
// first Monday of the month up to the day before the first Monday of the next month.
async function periodFor(group_id: string, month: string) {
  const ms = monthStart(month), nms = monthStart(nextMonth(month));
  const { data } = await db.from("rota_group_periods").select(PERIOD_COLS).eq("group_id", group_id)
    .gte("start_date", addDays(ms, -10)).lt("start_date", addDays(nms, -10)).order("start_date").limit(1);
  if (data && data[0]) return data[0];
  const start = firstMondayOnOrAfter(ms), end = addDays(firstMondayOnOrAfter(nms), -1);
  return { id: null, group_id, start_date: start, end_date: end, status: "draft", published_at: null, published_by: null, saved_at: null };
}

async function rotaGet(body: any) {
  const g = await groupOf(String(body.group_id || ""));
  const period = await periodFor(g.id, String(body.month || ""));
  const [shifts, setup, off, requests] = await Promise.all([
    db.from("rota_shifts").select(SHIFT_COLS).eq("group_id", g.id).gte("shift_date", period.start_date).lte("shift_date", period.end_date).order("shift_date").limit(5000),
    db.from("rota_groups").select("setup").eq("id", g.id).single(),
    timeOff(period.start_date, period.end_date),
    pendingIn(period.start_date, period.end_date),
  ]);
  if (shifts.error) throw shifts.error;
  return { group: g, period, shifts: shifts.data || [], setup: setup.data?.setup || null, ...off, requests };
}

// Save the whole period: replaces this rota's shifts between the dates (and the old dates if they moved).
async function rotaSave(body: any) {
  const g = await groupOf(String(body.group_id || ""));
  const start_date = String(body.start_date || ""), end_date = String(body.end_date || "");
  if (!DATE.test(start_date) || !DATE.test(end_date) || end_date < start_date) throw new Http(400, "Check the rota dates.");
  if ((Date.parse(end_date) - Date.parse(start_date)) / 864e5 > 45) throw new Http(400, "A rota can be at most six weeks.");
  const list = Array.isArray(body.shifts) ? body.shifts : [];
  if (list.length > 2000) throw new Http(400, "That's too many shifts for one rota.");
  const ids = [...new Set(list.map((x: any) => String(x.employee_id || "")))] as string[];
  if (ids.some((id) => !UUID.test(id))) throw new Http(400, "Bad person.");
  const homes = new Map<string, string>();
  if (ids.length) {
    const [{ data: emps }, { data: stores }] = await Promise.all([
      db.from("employees").select("id,location").in("id", ids),
      db.from("staff_stores").select("id,name"),
    ]);
    if ((emps || []).length !== ids.length) throw new Http(400, "Some people on the rota aren't in the directory.");
    const byName = new Map((stores || []).map((s: any) => [s.name, s.id]));
    (emps || []).forEach((e: any) => homes.set(e.id, byName.get(e.location) || g.store_id));
  }
  const rows = list.map((x: any) => {
    const shift_date = String(x.shift_date || "");
    if (!DATE.test(shift_date) || shift_date < start_date || shift_date > end_date) throw new Http(400, "A shift is outside the rota dates.");
    const start_time = time(x.start_time), end_time = time(x.end_time);
    if (end_time <= start_time) throw new Http(400, "A shift must end after it starts.");
    const b = x.break_minutes === "" || x.break_minutes == null ? null : Number(x.break_minutes);
    if (b != null && !(Number.isInteger(b) && b >= 0 && b <= 240)) throw new Http(400, "Break must be 0 to 240 minutes.");
    return {
      group_id: g.id, store_id: g.kind === "shop" ? g.store_id : homes.get(String(x.employee_id)) || g.store_id,
      employee_id: String(x.employee_id), shift_date, start_time, end_time, break_minutes: b,
      note: x.note ? String(x.note).trim().slice(0, 200) : null, updated_by: ADMIN_LABEL,
    };
  });
  // the period row for these dates (re-use the one for this month if its dates moved)
  const { data: near } = await db.from("rota_group_periods").select(PERIOD_COLS).eq("group_id", g.id)
    .gte("start_date", addDays(start_date, -14)).lte("start_date", addDays(start_date, 14)).order("start_date").limit(1);
  const old = near && near[0];
  const delFrom = old && old.start_date < start_date ? old.start_date : start_date;
  const delTo = old && old.end_date > end_date ? old.end_date : end_date;
  const del = await db.from("rota_shifts").delete().eq("group_id", g.id).gte("shift_date", delFrom).lte("shift_date", delTo);
  if (del.error) throw del.error;
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from("rota_shifts").insert(rows.slice(i, i + 500));
    if (error) throw error;
  }
  const prow: Record<string, unknown> = { group_id: g.id, start_date, end_date, saved_at: new Date().toISOString() };
  const res = old
    ? await db.from("rota_group_periods").update(prow).eq("id", old.id).select(PERIOD_COLS).single()
    : await db.from("rota_group_periods").insert(prow).select(PERIOD_COLS).single();
  if (res.error) throw res.error;
  if (body.setup !== undefined) await setupSave({ group_id: g.id, setup: body.setup }, true);
  await audit("rota saved", "rota_groups", g.id, [`${rows.length} shifts`, `${start_date} to ${end_date}`]);
  return { period: res.data, saved: rows.length };
}

async function setupSave(body: any, quiet = false) {
  const g = await groupOf(String(body.group_id || ""));
  const setup = body.setup ?? null;
  if (setup !== null && (typeof setup !== "object" || JSON.stringify(setup).length > 200000)) throw new Http(400, "That setup is too big.");
  const { error } = await db.from("rota_groups").update({ setup, updated_at: new Date().toISOString() }).eq("id", g.id);
  if (error) throw error;
  if (!quiet) await audit("rota setup", "rota_groups", g.id, ["setup"]);
  return { ok: true };
}

async function rotaPublish(body: any) {
  const id = String(body.period_id || "");
  if (!UUID.test(id)) throw new Http(400, "Save the rota before publishing it.");
  const pub = !!body.publish;
  const { data, error } = await db.from("rota_group_periods").update({
    status: pub ? "published" : "draft", published_at: pub ? new Date().toISOString() : null, published_by: pub ? ADMIN_LABEL : null,
  }).eq("id", id).select(PERIOD_COLS).single();
  if (error) throw error;
  await audit(pub ? "rota published" : "rota unpublished", "rota_group_periods", id, ["status"]);
  return { period: data };
}

/* ---------- holidays and sickness (phase 3) ----------
 * Sameer enters holidays directly (approved), or people ask from My page (requested) and a manager
 * approves or declines. Sickness keeps dates only (no medical details). Allowances are days per year. */
const HOL_COLS = "id,employee_id,start_date,end_date,days,status";
const SICK_COLS = "id,employee_id,start_date,end_date,fit_note";
const REQ_COLS = HOL_COLS + ",note,requested_at,decided_at";
const ME_COLS = "id,full_name,preferred_name,pronouns,job_title,location,additional_locations,line_manager_ids,photo_path,work_email,start_date,working_pattern,active";

function todayIso() { return new Date().toISOString().slice(0, 10); }
function weekdays(a: string, b: string) {
  let n = 0;
  for (let d = a; d <= b; d = addDays(d, 1)) { const w = new Date(d + "T00:00:00Z").getUTCDay(); if (w && w < 6) n++; }
  return n;
}
// Holiday days used in a year: each booking's days, split by how many of its weekdays fall in the year.
function usedInYear(list: any[], year: number) {
  const a = `${year}-01-01`, b = `${year}-12-31`;
  const t = list.reduce((sum, h) => {
    const from = h.start_date < a ? a : h.start_date, to = h.end_date > b ? b : h.end_date;
    if (from > to) return sum;
    const all = weekdays(h.start_date, h.end_date);
    return sum + (all ? Number(h.days || 0) * weekdays(from, to) / all : Number(h.days || 0));
  }, 0);
  return Math.round(t * 10) / 10;
}

// Holiday requests waiting for a decision, with what a manager needs to decide: the person's
// allowance and days already approved that year, and how many days they're already on a rota.
async function pendingIn(from: string | null, to: string | null) {
  let q = db.from("holiday_bookings").select(REQ_COLS).eq("status", "requested").order("start_date").limit(500);
  if (from) q = q.gte("end_date", from);
  if (to) q = q.lte("start_date", to);
  const { data, error } = await q;
  if (error) throw error;
  const list = data || [];
  if (!list.length) return [];
  const ids = [...new Set(list.map((r: any) => r.employee_id))];
  const years = [...new Set(list.map((r: any) => Number(r.start_date.slice(0, 4))))];
  const lo = list.reduce((m: string, r: any) => (r.start_date < m ? r.start_date : m), list[0].start_date);
  const hi = list.reduce((m: string, r: any) => (r.end_date > m ? r.end_date : m), list[0].end_date);
  const [al, ap, sh] = await Promise.all([
    db.from("holiday_allowances").select("employee_id,year,days").in("employee_id", ids).in("year", years),
    db.from("holiday_bookings").select(HOL_COLS).eq("status", "approved").in("employee_id", ids)
      .lte("start_date", `${Math.max(...years)}-12-31`).gte("end_date", `${Math.min(...years)}-01-01`).limit(5000),
    db.from("rota_shifts").select("employee_id,shift_date").in("employee_id", ids).gte("shift_date", lo).lte("shift_date", hi).limit(10000),
  ]);
  if (al.error) throw al.error;
  if (ap.error) throw ap.error;
  if (sh.error) throw sh.error;
  return list.map((r: any) => {
    const y = Number(r.start_date.slice(0, 4));
    const a = (al.data || []).find((x: any) => x.employee_id === r.employee_id && x.year === y);
    const onRota = new Set((sh.data || []).filter((x: any) => x.employee_id === r.employee_id && x.shift_date >= r.start_date && x.shift_date <= r.end_date).map((x: any) => x.shift_date));
    return {
      ...r, allowance: a && a.days != null ? Number(a.days) : null,
      used: usedInYear((ap.data || []).filter((x: any) => x.employee_id === r.employee_id), y), shift_days: onRota.size,
    };
  });
}

// Approved holidays and sickness that touch the dates, for showing on rotas.
async function timeOff(from: string, to: string) {
  const [h, s] = await Promise.all([
    db.from("holiday_bookings").select(HOL_COLS).eq("status", "approved").lte("start_date", to).gte("end_date", from).limit(2000),
    db.from("sickness_records").select(SICK_COLS).lte("start_date", to).or(`end_date.is.null,end_date.gte.${from}`).limit(2000),
  ]);
  if (h.error) throw h.error;
  if (s.error) throw s.error;
  return { holidays: h.data || [], sickness: s.data || [] };
}

async function holidaysGet(body: any) {
  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 2024 || year > 2100) throw new Http(400, "Bad year.");
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const [off, allow] = await Promise.all([
    timeOff(from, to),
    db.from("holiday_allowances").select("employee_id,days").eq("year", year),
  ]);
  if (allow.error) throw allow.error;
  return { year, ...off, allowances: allow.data || [], pending: await pendingIn(addDays(todayIso(), -60), null) };
}

async function personExists(id: string) {
  if (!UUID.test(id)) throw new Http(400, "Choose a person.");
  const { data } = await db.from("employees").select("id").eq("id", id).maybeSingle();
  if (!data) throw new Http(404, "That person isn't in the directory.");
}
function dateRange(body: any, endOptional = false) {
  const start_date = String(body.start_date || ""), end_date = body.end_date ? String(body.end_date) : "";
  if (!DATE.test(start_date)) throw new Http(400, "Choose the first day.");
  if (!end_date && endOptional) return { start_date, end_date: null };
  if (!DATE.test(end_date) || end_date < start_date) throw new Http(400, "The last day must be on or after the first day.");
  if ((Date.parse(end_date) - Date.parse(start_date)) / 864e5 > 366) throw new Http(400, "That's more than a year.");
  return { start_date, end_date };
}

async function holidaySave(body: any) {
  const employee_id = String(body.employee_id || "");
  await personExists(employee_id);
  const { start_date, end_date } = dateRange(body);
  const days = Number(body.days);
  if (!(days >= 0 && days <= 366) || Math.round(days * 2) !== days * 2) throw new Http(400, "Days must be a whole or half number.");
  const id = body.id ? String(body.id) : null;
  if (id && !UUID.test(id)) throw new Http(400, "Bad holiday.");
  let clash = db.from("holiday_bookings").select("id").eq("employee_id", employee_id).eq("status", "approved")
    .lte("start_date", end_date).gte("end_date", start_date).limit(1);
  if (id) clash = clash.neq("id", id);
  const { data: c } = await clash;
  if (c && c.length) throw new Http(409, "They already have holiday booked on some of those days.");
  const row = { employee_id, start_date, end_date, days, status: "approved", decided_by: ADMIN_LABEL, decided_at: new Date().toISOString() };
  const res = id
    ? await db.from("holiday_bookings").update(row).eq("id", id).select(HOL_COLS).single()
    : await db.from("holiday_bookings").insert({ ...row, created_by: ADMIN_LABEL }).select(HOL_COLS).single();
  if (res.error) throw res.error;
  await audit(id ? "holiday changed" : "holiday added", "holiday_bookings", res.data.id, ["start_date", "end_date", "days"]);
  return { holiday: res.data };
}

async function holidayCancel(body: any) {
  const id = String(body.id || "");
  if (!UUID.test(id)) throw new Http(400, "Bad holiday.");
  const { error } = await db.from("holiday_bookings").update({ status: "cancelled", decided_by: ADMIN_LABEL, decided_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
  await audit("holiday cancelled", "holiday_bookings", id, ["status"]);
  return { ok: true };
}

async function sickSave(body: any) {
  const employee_id = String(body.employee_id || "");
  await personExists(employee_id);
  const { start_date, end_date } = dateRange(body, true);
  const id = body.id ? String(body.id) : null;
  if (id && !UUID.test(id)) throw new Http(400, "Bad record.");
  const row = { employee_id, start_date, end_date, fit_note: !!body.fit_note };
  const res = id
    ? await db.from("sickness_records").update(row).eq("id", id).select(SICK_COLS).single()
    : await db.from("sickness_records").insert({ ...row, created_by: ADMIN_LABEL }).select(SICK_COLS).single();
  if (res.error) throw res.error;
  await audit(id ? "sickness changed" : "sickness added", "sickness_records", res.data.id, ["start_date", "end_date", "fit_note"]);
  return { sickness: res.data };
}

async function sickDelete(body: any) {
  const id = String(body.id || "");
  if (!UUID.test(id)) throw new Http(400, "Bad record.");
  const { error } = await db.from("sickness_records").delete().eq("id", id);
  if (error) throw error;
  await audit("sickness removed", "sickness_records", id, null);
  return { ok: true };
}

async function allowanceSave(body: any) {
  const employee_id = String(body.employee_id || "");
  await personExists(employee_id);
  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 2024 || year > 2100) throw new Http(400, "Bad year.");
  const days = body.days === "" || body.days == null ? null : Number(body.days);
  if (days != null && !(days >= 0 && days <= 60 && Math.round(days * 2) === days * 2)) throw new Http(400, "Allowance must be 0 to 60 days, in halves.");
  const { error } = await db.from("holiday_allowances").upsert({ employee_id, year, days, basis: "days", updated_by: ADMIN_LABEL, updated_at: new Date().toISOString() }, { onConflict: "employee_id,year" });
  if (error) throw error;
  await audit("allowance set", "holiday_allowances", employee_id, [String(year)]);
  return { ok: true };
}

/* ---------- My page ----------
 * What one person sees about themselves: details, holiday allowance, used and waiting, sick days,
 * and their days on rotas that have been published (drafts stay hidden). Sameer previews it as
 * anyone until logins arrive in phase 4, when it will only ever return the signed-in person. */
async function meGet(body: any) {
  const id = String(body.employee_id || "");
  if (!UUID.test(id)) throw new Http(400, "Choose a person.");
  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 2024 || year > 2100) throw new Http(400, "Bad year.");
  const from = String(body.from || ""), to = String(body.to || "");
  if (!DATE.test(from) || !DATE.test(to) || to < from || (Date.parse(to) - Date.parse(from)) / 864e5 > 62) throw new Http(400, "Bad dates.");
  const { data: e, error } = await db.from("employees").select(ME_COLS).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!e) throw new Http(404, "That person isn't in the directory.");
  const lo = `${year}-01-01` < from ? `${year}-01-01` : from, hi = `${year}-12-31` > to ? `${year}-12-31` : to;
  const [hol, sick, al, shifts, pubs] = await Promise.all([
    db.from("holiday_bookings").select(REQ_COLS).eq("employee_id", id).neq("status", "cancelled").lte("start_date", hi).gte("end_date", lo).order("start_date").limit(500),
    db.from("sickness_records").select(SICK_COLS).eq("employee_id", id).lte("start_date", hi).or(`end_date.is.null,end_date.gte.${lo}`).order("start_date").limit(500),
    db.from("holiday_allowances").select("days").eq("employee_id", id).eq("year", year).maybeSingle(),
    db.from("rota_shifts").select(SHIFT_COLS).eq("employee_id", id).gte("shift_date", from).lte("shift_date", to).order("shift_date").limit(400),
    db.from("rota_group_periods").select("group_id,start_date,end_date").eq("status", "published").lte("start_date", to).gte("end_date", from).limit(500),
  ]);
  for (const r of [hol, sick, al, shifts, pubs]) if (r.error) throw r.error;
  const published = pubs.data || [];
  const visible = (shifts.data || []).filter((x: any) => published.some((p: any) => p.group_id === x.group_id && p.start_date <= x.shift_date && p.end_date >= x.shift_date));
  const [emp] = await signPhotos([e]);
  return {
    employee: emp, year, allowance: al.data && al.data.days != null ? Number(al.data.days) : null,
    holidays: hol.data || [], sickness: sick.data || [], shifts: visible, published,
  };
}

// A holiday request: waits for a manager in the Holiday tab and on the rota.
async function holidayRequest(body: any) {
  const employee_id = String(body.employee_id || "");
  await personExists(employee_id);
  const { start_date, end_date } = dateRange(body);
  if (start_date < todayIso()) throw new Http(400, "Holiday requests start from today onwards.");
  const days = Number(body.days);
  if (!(days > 0 && days <= 366) || Math.round(days * 2) !== days * 2) throw new Http(400, "Ask for at least half a day, in whole or half days.");
  const note = String(body.note || "").trim().slice(0, 300) || null;
  const { data: c } = await db.from("holiday_bookings").select("id").eq("employee_id", employee_id).in("status", ["approved", "requested"])
    .lte("start_date", end_date).gte("end_date", start_date).limit(1);
  if (c && c.length) throw new Http(409, "There's already holiday booked or asked for on some of those days.");
  const { data, error } = await db.from("holiday_bookings").insert({
    employee_id, start_date, end_date, days, note, status: "requested", requested_at: new Date().toISOString(), created_by: `${ADMIN_LABEL} (preview)`,
  }).select(REQ_COLS).single();
  if (error) throw error;
  await audit("holiday requested", "holiday_bookings", data.id, ["start_date", "end_date", "days"]);
  return { holiday: data };
}

async function holidayDecide(body: any) {
  const id = String(body.id || "");
  if (!UUID.test(id)) throw new Http(400, "Bad request.");
  const approve = !!body.approve;
  const { data: h } = await db.from("holiday_bookings").select(HOL_COLS).eq("id", id).maybeSingle();
  if (!h) throw new Http(404, "That request doesn't exist any more.");
  if (h.status !== "requested") throw new Http(409, "That request has already been dealt with.");
  if (approve) {
    const { data: c } = await db.from("holiday_bookings").select("id").eq("employee_id", h.employee_id).eq("status", "approved").neq("id", id)
      .lte("start_date", h.end_date).gte("end_date", h.start_date).limit(1);
    if (c && c.length) throw new Http(409, "They already have holiday booked on some of those days.");
  }
  const { data, error } = await db.from("holiday_bookings").update({
    status: approve ? "approved" : "declined", decided_by: ADMIN_LABEL, decided_at: new Date().toISOString(),
  }).eq("id", id).eq("status", "requested").select(REQ_COLS).maybeSingle();
  if (error) throw error;
  if (!data) throw new Http(409, "That request has already been dealt with.");
  await audit(approve ? "holiday approved" : "holiday declined", "holiday_bookings", id, ["status"]);
  return { holiday: data };
}

async function personRota(body: any) {
  const id = String(body.employee_id || ""), from = String(body.from || ""), to = String(body.to || "");
  if (!UUID.test(id) || !DATE.test(from) || !DATE.test(to)) throw new Http(400, "Bad request.");
  const { data, error } = await db.from("rota_shifts").select(SHIFT_COLS).eq("employee_id", id)
    .gte("shift_date", from).lte("shift_date", to).order("shift_date").limit(400);
  if (error) throw error;
  return { shifts: data || [] };
}

Deno.serve(async (req) => {
  const headers = { ...cors(req), "Content-Type": "application/json" };
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "POST only" }), { status: 405, headers });
  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");
    let out: unknown;
    if (action === "status") out = await status();
    else if (action === "setup") out = await setup(req, body);
    else if (action === "unlock") out = await unlock(req, body);
    else {
      const tokenHash = await auth(req);
      switch (action) {
        case "bootstrap": out = await bootstrap(); break;
        case "get": out = await getOne(String(body.id || "")); break;
        case "store_save": out = await saveStore(body); break;
        case "change_passcode": out = await changePasscode(body); break;
        case "rota_get": out = await rotaGet(body); break;
        case "rota_save": out = await rotaSave(body); break;
        case "setup_save": out = await setupSave(body); break;
        case "rota_publish": out = await rotaPublish(body); break;
        case "person_rota": out = await personRota(body); break;
        case "holidays_get": out = await holidaysGet(body); break;
        case "holiday_save": out = await holidaySave(body); break;
        case "holiday_cancel": out = await holidayCancel(body); break;
        case "sick_save": out = await sickSave(body); break;
        case "sick_delete": out = await sickDelete(body); break;
        case "allowance_save": out = await allowanceSave(body); break;
        case "me_get": out = await meGet(body); break;
        case "holiday_request": out = await holidayRequest(body); break;
        case "holiday_decide": out = await holidayDecide(body); break;
        case "lock": await db.from("staff_sessions").delete().eq("token_hash", tokenHash); out = { ok: true }; break;
        default: throw new Http(400, "Unknown action.");
      }
    }
    return new Response(JSON.stringify(out), { headers });
  } catch (e) {
    const status = e instanceof Http ? e.status : 500;
    const msg = e instanceof Http ? e.message : "Something went wrong. Try again.";
    if (!(e instanceof Http)) console.error("staff-app error", (e as any)?.message || e); // no personal data logged
    return new Response(JSON.stringify({ error: msg }), { status, headers });
  }
});
