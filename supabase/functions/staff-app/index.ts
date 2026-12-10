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
const STORE_COLS = "id,name,kind,lat,lng,radius_m,sort,active,warn_max_days,warn_weekend_off,warn_max_week_hours,warn_min_rest_hours," +
  "address,postcode,opening_hours,square_location_id";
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

// Reads past the API's 1000-row cap, a page at a time. make() builds a fresh query for each page.
async function pages(make: () => any, max = 20000) {
  const out: any[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await make().range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

// The holiday rules from the managers' manual. Sameer can change them in Admin.
const POLICY_DEFAULTS = {
  ft_days: 28,                // full-time allowance a year (bank holidays only come off it for office staff, below)
  ft_days_per_week: 5,        // part-time allowance = ft_days x their days a week / this, rounded up to a half day
  deadline_day: 10,           // ask by this day of the month before
  blackout_from: "12-20",     // shops: no holiday from this day...
  blackout_to: "01-07",       // ...to this day (MM-DD), across the new year
  max_off_store: 1,           // people off at one shop at the same time
  max_off_retail: 1,          // shop staff off across all shops at the same time
  decide_within_days: 7,      // reply to a request within this many days
  office_bank_holidays: false, // bank holidays on an office worker's usual days come out of their allowance
};
async function policyGet() {
  const { data } = await db.from("staff_settings").select("value").eq("key", "holiday_policy").maybeSingle();
  return { ...POLICY_DEFAULTS, ...((data && data.value) || {}) };
}

// Everything the shell needs on first paint, in one round trip.
async function bootstrap() {
  const y = new Date().getUTCFullYear();
  const [emps, stores, groups, policy, bh, work, pend] = await Promise.all([
    db.from("employees").select(LIST_COLS).order("full_name"),
    db.from("staff_stores").select(STORE_COLS).order("sort"),
    db.from("rota_groups").select(GROUP_COLS).eq("active", true).order("sort"),
    policyGet(),
    db.from("staff_bank_holidays").select("date,name").gte("date", `${y - 1}-01-01`).lte("date", `${y + 2}-12-31`).order("date"),
    db.from("staff_work_settings").select("employee_id,days_per_week,usual_days"),
    db.from("holiday_bookings").select("id", { count: "exact", head: true }).eq("status", "requested"),
  ]);
  for (const r of [emps, stores, groups, bh, work]) if (r.error) throw r.error;
  const first = (e: any) => String(e.preferred_name || e.full_name || "").trim().split(/\s+/)[0].toLowerCase();
  const me = (emps.data || []).filter((e: any) => e.active !== false && first(e) === ADMIN_LABEL.toLowerCase());
  return {
    employees: await signPhotos(emps.data || []), stores: stores.data || [], groups: groups.data || [],
    me_id: me.length === 1 ? me[0].id : null,
    policy, bank_holidays: bh.data || [], work: work.data || [], pending_count: pend.count || 0,
  };
}

async function getOne(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Http(400, "Bad id.");
  const [one, hist, work] = await Promise.all([
    db.from("employees").select("*").eq("id", id).maybeSingle(),
    db.from("employee_changes").select("changed_by,changed_at,action,fields").eq("employee_id", id).order("changed_at", { ascending: false }).limit(25),
    db.from("staff_work_settings").select("days_per_week,usual_days").eq("employee_id", id).maybeSingle(),
  ]);
  if (one.error) throw one.error;
  if (!one.data) throw new Http(404, "That person isn't in the directory.");
  const [row] = await signPhotos([one.data]);
  return { employee: row, history: hist.data || [], work: work.data || null };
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
  if (body.address !== undefined) patch.address = String(body.address || "").trim().slice(0, 200) || null;
  if (body.postcode !== undefined) {
    const pc = String(body.postcode || "").trim().toUpperCase().replace(/\s+/g, " ");
    if (pc && !/^[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}$/.test(pc)) throw new Http(400, "That postcode doesn't look right.");
    patch.postcode = pc || null;
  }
  if (body.opening_hours !== undefined) {
    const h = body.opening_hours, out: Record<string, string> = {};
    if (h != null && typeof h !== "object") throw new Http(400, "Bad opening hours.");
    for (const d of ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]) {
      const v = h && h[d] ? String(h[d]).trim() : "";
      if (!v) continue;
      const m = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(v);
      if (!m || +m[1] > 23 || +m[3] > 23 || +m[2] > 59 || +m[4] > 59 || `${m[3]}:${m[4]}` <= `${m[1]}:${m[2]}`) throw new Http(400, `Opening hours for ${d} should be like 11:00-19:00.`);
      out[d] = v;
    }
    patch.opening_hours = Object.keys(out).length ? out : null;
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
const GROUP_COLS = "id,name,kind,store_id,member_ids,sort,rota_mode,include_ids,exclude_ids,active";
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
const HOL_COLS = "id,employee_id,start_date,end_date,days,status,type";
const SICK_COLS = "id,employee_id,start_date,end_date,fit_note,rtw_done";
const REQ_COLS = HOL_COLS + ",note,requested_at,decided_at,decided_by,decision_note,source";
// Kinds of time off. Only "holiday" comes out of the yearly allowance.
const TYPES = ["holiday", "day_off", "unpaid", "dependants", "medical", "bereavement", "jury", "other"];
function typeOf(v: unknown) {
  const t = String(v || "holiday");
  if (!TYPES.includes(t)) throw new Http(400, "Unknown kind of time off.");
  return t;
}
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
  const t = list.filter((h) => (h.type || "holiday") === "holiday").reduce((sum, h) => {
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
  const [al, ap, sh, ov] = await Promise.all([
    db.from("holiday_allowances").select("employee_id,year,days").in("employee_id", ids).in("year", years),
    pages(() => db.from("holiday_bookings").select(HOL_COLS).eq("status", "approved").in("employee_id", ids)
      .lte("start_date", `${Math.max(...years)}-12-31`).gte("end_date", `${Math.min(...years)}-01-01`).order("id")),
    pages(() => db.from("rota_shifts").select("employee_id,shift_date").in("employee_id", ids).gte("shift_date", lo).lte("shift_date", hi).order("id")),
    // everyone else off (or asking) on those dates, for the cover checks
    pages(() => db.from("holiday_bookings").select("id,employee_id,start_date,end_date,status,type,requested_at")
      .in("status", ["approved", "requested"]).lte("start_date", hi).gte("end_date", lo).order("id")),
  ]);
  if (al.error) throw al.error;
  return list.map((r: any) => {
    const y = Number(r.start_date.slice(0, 4));
    const a = (al.data || []).find((x: any) => x.employee_id === r.employee_id && x.year === y);
    const onRota = new Set(sh.filter((x: any) => x.employee_id === r.employee_id && x.shift_date >= r.start_date && x.shift_date <= r.end_date).map((x: any) => x.shift_date));
    return {
      ...r, allowance: a && a.days != null ? Number(a.days) : null,
      used: usedInYear(ap.filter((x: any) => x.employee_id === r.employee_id), y), shift_days: onRota.size,
      others: ov.filter((x: any) => x.id !== r.id && x.employee_id !== r.employee_id && x.start_date <= r.end_date && x.end_date >= r.start_date),
    };
  });
}

// Approved holidays and sickness that touch the dates, for showing on rotas.
async function timeOff(from: string, to: string) {
  const [h, s] = await Promise.all([
    pages(() => db.from("holiday_bookings").select(HOL_COLS).eq("status", "approved").lte("start_date", to).gte("end_date", from).order("start_date").order("id")),
    pages(() => db.from("sickness_records").select(SICK_COLS).lte("start_date", to).or(`end_date.is.null,end_date.gte.${from}`).order("start_date").order("id")),
  ]);
  return { holidays: h, sickness: s };
}

async function holidaysGet(body: any) {
  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 2024 || year > 2100) throw new Http(400, "Bad year.");
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const since = new Date(Date.now() - 45 * 864e5).toISOString();
  const [off, allow, recent, pending] = await Promise.all([
    timeOff(from, to),
    db.from("holiday_allowances").select("employee_id,days,updated_by").eq("year", year),
    db.from("holiday_bookings").select(REQ_COLS).in("status", ["approved", "declined"]).not("requested_at", "is", null)
      .gte("decided_at", since).order("decided_at", { ascending: false }).limit(80),
    pendingIn(addDays(todayIso(), -60), null),
  ]);
  if (allow.error) throw allow.error;
  if (recent.error) throw recent.error;
  return { year, ...off, allowances: allow.data || [], pending, recent: recent.data || [] };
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
  const type = typeOf(body.type);
  const note = body.note === undefined ? undefined : String(body.note || "").trim().slice(0, 300) || null;
  const id = body.id ? String(body.id) : null;
  if (id && !UUID.test(id)) throw new Http(400, "Bad holiday.");
  let clash = db.from("holiday_bookings").select("id").eq("employee_id", employee_id).eq("status", "approved")
    .lte("start_date", end_date).gte("end_date", start_date).limit(1);
  if (id) clash = clash.neq("id", id);
  const { data: c } = await clash;
  if (c && c.length) throw new Http(409, "They already have holiday booked on some of those days.");
  const row: Record<string, unknown> = { employee_id, start_date, end_date, days, type, status: "approved", decided_by: ADMIN_LABEL, decided_at: new Date().toISOString() };
  if (note !== undefined) row.note = note;
  const res = id
    ? await db.from("holiday_bookings").update(row).eq("id", id).select(HOL_COLS).single()
    : await db.from("holiday_bookings").insert({ ...row, created_by: ADMIN_LABEL }).select(HOL_COLS).single();
  if (res.error) throw res.error;
  await audit(id ? "holiday changed" : "holiday added", "holiday_bookings", res.data.id, ["start_date", "end_date", "days", "type"]);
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
  const row: Record<string, unknown> = { employee_id, start_date, end_date, fit_note: !!body.fit_note };
  if (body.rtw_done !== undefined) row.rtw_done = !!body.rtw_done;
  const res = id
    ? await db.from("sickness_records").update(row).eq("id", id).select(SICK_COLS).single()
    : await db.from("sickness_records").insert({ ...row, created_by: ADMIN_LABEL }).select(SICK_COLS).single();
  if (res.error) throw res.error;
  await audit(id ? "sickness changed" : "sickness added", "sickness_records", res.data.id, ["start_date", "end_date", "fit_note", "rtw_done"]);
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
  // Others in their shop or team who are off: dates only, no names. (Phase 4 works these out on the server.)
  const peers = (Array.isArray(body.peer_ids) ? body.peer_ids : []).map(String).filter((x: string) => UUID.test(x) && x !== id).slice(0, 80);
  const peersOff = peers.length
    ? await db.from("holiday_bookings").select("start_date,end_date,status,type").in("employee_id", peers).in("status", ["approved", "requested"])
      .gte("end_date", todayIso()).lte("start_date", addDays(todayIso(), 400)).order("start_date").limit(500)
    : { data: [], error: null };
  if (peersOff.error) throw peersOff.error;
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
    peers_off: (peersOff.data || []).map((x: any) => ({ start_date: x.start_date, end_date: x.end_date, status: x.status, type: x.type })),
  };
}

// A holiday request: waits for a manager in the Holiday tab and on the rota.
async function holidayRequest(body: any) {
  const employee_id = String(body.employee_id || "");
  await personExists(employee_id);
  const { start_date, end_date } = dateRange(body);
  if (start_date < todayIso()) throw new Http(400, "Holiday requests start from today onwards.");
  const type = typeOf(body.type);
  const days = Number(body.days);
  if (!(days > 0 && days <= 366) || Math.round(days * 2) !== days * 2) throw new Http(400, "Ask for at least half a day, in whole or half days.");
  const note = String(body.note || "").trim().slice(0, 300) || null;
  const { data: c } = await db.from("holiday_bookings").select("id").eq("employee_id", employee_id).in("status", ["approved", "requested"])
    .lte("start_date", end_date).gte("end_date", start_date).limit(1);
  if (c && c.length) throw new Http(409, "There's already holiday booked or asked for on some of those days.");
  const { data, error } = await db.from("holiday_bookings").insert({
    employee_id, start_date, end_date, days, note, type, status: "requested", requested_at: new Date().toISOString(), created_by: `${ADMIN_LABEL} (preview)`,
  }).select(REQ_COLS).single();
  if (error) throw error;
  await audit("holiday requested", "holiday_bookings", data.id, ["start_date", "end_date", "days"]);
  return { holiday: data };
}

async function holidayDecide(body: any) {
  const id = String(body.id || "");
  if (!UUID.test(id)) throw new Http(400, "Bad request.");
  const approve = !!body.approve;
  const note = String(body.note || "").trim().slice(0, 300) || null;
  const { data: h } = await db.from("holiday_bookings").select(HOL_COLS).eq("id", id).maybeSingle();
  if (!h) throw new Http(404, "That request doesn't exist any more.");
  if (h.status !== "requested") throw new Http(409, "That request has already been dealt with.");
  if (approve) {
    const { data: c } = await db.from("holiday_bookings").select("id").eq("employee_id", h.employee_id).eq("status", "approved").neq("id", id)
      .lte("start_date", h.end_date).gte("end_date", h.start_date).limit(1);
    if (c && c.length) throw new Http(409, "They already have holiday booked on some of those days.");
  }
  const { data, error } = await db.from("holiday_bookings").update({
    status: approve ? "approved" : "declined", decided_by: ADMIN_LABEL, decided_at: new Date().toISOString(), decision_note: note,
  }).eq("id", id).eq("status", "requested").select(REQ_COLS).maybeSingle();
  if (error) throw error;
  if (!data) throw new Http(409, "That request has already been dealt with.");
  await audit(approve ? "holiday approved" : "holiday declined", "holiday_bookings", id, ["status"]);
  return { holiday: data };
}


/* ---------- v2: people (edit the shared directory), teams, policy, calendar ----------
 * The employees table is shared with the current directory, so edits here show there too, and every
 * change is logged in employee_changes the same way. People are never deleted: a leaver is active=false. */
const GRID_COLS = LIST_COLS + ",sub_function,employment_type,personal_mobile,personal_email,birthday_day,birthday_month," +
  "probation_end_date,last_role_change_date,seniority,skills,emergency_contact_name,emergency_contact_relationship,emergency_contact_number";
const E_TEXT = [
  "preferred_name", "full_name", "pronouns", "job_title", "function", "sub_function", "location",
  "work_email", "personal_mobile", "personal_email", "emergency_contact_name",
  "emergency_contact_relationship", "emergency_contact_number", "documents_folder_url",
  "new_starter_checklist_url", "signed_contract_url", "right_to_work_url",
  "employment_type", "working_pattern", "role_status",
];
const E_DATES = ["start_date", "probation_end_date", "last_role_change_date", "date_of_birth"];
const E_INTS = ["birthday_day", "birthday_month", "seniority"];
const E_ARRAYS = ["additional_locations", "skills"];
const E_BOOLS = ["active", "old_profile"];
const E_ENUMS: Record<string, string[]> = {
  employment_type: ["Permanent", "Fixed-term contract", "Temporary"],
  working_pattern: ["Full-time", "Part-time"],
  role_status: ["Filled", "Hiring"],
};
const E_URLS = ["documents_folder_url", "new_starter_checklist_url", "signed_contract_url", "right_to_work_url"];

function cleanEmployee(input: any, storeNames: string[]) {
  const out: Record<string, unknown> = {};
  const src = input && typeof input === "object" ? input : {};
  for (const k of E_TEXT) if (k in src) {
    const v = src[k] == null ? "" : String(src[k]).trim().slice(0, 500);
    out[k] = v === "" ? null : v;
  }
  for (const k of E_URLS) if (out[k] != null && !/^https:\/\//i.test(out[k] as string)) throw new Http(400, "Document links must start with https://");
  for (const [k, vals] of Object.entries(E_ENUMS)) if (out[k] != null && !vals.includes(out[k] as string)) throw new Http(400, `Unknown ${k.replace("_", " ")}.`);
  for (const k of ["work_email", "personal_email"]) if (out[k] != null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out[k] as string)) throw new Http(400, "Check the email address.");
  if (out.location != null && !storeNames.includes(out.location as string)) throw new Http(400, "Pick a store or office from the list.");
  for (const k of E_DATES) if (k in src) {
    const v = src[k] ? String(src[k]) : "";
    if (v && !DATE.test(v)) throw new Http(400, "Dates must be YYYY-MM-DD.");
    out[k] = v || null;
  }
  for (const k of E_INTS) if (k in src) out[k] = src[k] === "" || src[k] == null ? null : Number(src[k]);
  if (out.birthday_day != null && !(Number(out.birthday_day) >= 1 && Number(out.birthday_day) <= 31)) throw new Http(400, "Birthday day must be 1 to 31.");
  if (out.birthday_month != null && !(Number(out.birthday_month) >= 1 && Number(out.birthday_month) <= 12)) throw new Http(400, "Birthday month must be 1 to 12.");
  if (out.seniority != null && !(Number(out.seniority) >= 1 && Number(out.seniority) <= 5)) throw new Http(400, "Seniority must be 1 to 5.");
  for (const k of E_ARRAYS) if (k in src) {
    const arr = Array.isArray(src[k]) ? src[k] : [];
    out[k] = [...new Set(arr.map((x: unknown) => String(x).trim().slice(0, 100)).filter(Boolean))].slice(0, 30);
  }
  if (Array.isArray(out.additional_locations) && (out.additional_locations as string[]).some((l) => !storeNames.includes(l))) throw new Http(400, "Pick other stores from the list.");
  for (const k of E_BOOLS) if (k in src) out[k] = !!src[k];
  if ("line_manager_ids" in src) {
    const raw = Array.isArray(src.line_manager_ids) ? src.line_manager_ids : [];
    const ids: string[] = [...new Set<string>(raw.map((x: unknown) => String(x)).filter(Boolean))].slice(0, 10);
    if (ids.some((v) => !UUID.test(v))) throw new Http(400, "Bad line manager.");
    out.line_manager_ids = ids;
  }
  return out;
}

async function peopleGrid() {
  const rows = await pages(() => db.from("employees").select(GRID_COLS).order("full_name").order("id"));
  return { employees: rows };
}

async function empSave(body: any) {
  const { data: stores } = await db.from("staff_stores").select("name");
  const fields = cleanEmployee(body.employee, (stores || []).map((x: any) => x.name));
  const id = body.id ? String(body.id) : "";
  if (id) {
    if (!UUID.test(id)) throw new Http(400, "Bad person.");
    if ((fields.line_manager_ids as string[] | undefined)?.includes(id)) throw new Http(400, "Someone can't be their own line manager.");
    if ("full_name" in fields && !fields.full_name) throw new Http(400, "Full name is required.");
    const { data: before, error: e0 } = await db.from("employees").select("*").eq("id", id).maybeSingle();
    if (e0) throw e0;
    if (!before) throw new Http(404, "That person isn't in the directory.");
    const changed = Object.keys(fields).filter((k) => JSON.stringify(fields[k] ?? null) !== JSON.stringify((before as any)[k] ?? null));
    if (!changed.length) return getOne(id);
    const patch: Record<string, unknown> = { updated_by: ADMIN_LABEL, updated_at: new Date().toISOString() };
    for (const k of changed) patch[k] = fields[k];
    const { error } = await db.from("employees").update(patch).eq("id", id);
    if (error) throw error;
    const action = changed.length === 1 && changed[0] === "active" ? (fields.active ? "restored" : "marked as leaver") : "edit";
    await db.from("employee_changes").insert({ employee_id: id, changed_by: ADMIN_LABEL, action, fields: changed });
    return getOne(id);
  }
  if (!fields.full_name) throw new Http(400, "Full name is required.");
  const { data, error } = await db.from("employees").insert({ active: true, ...fields, updated_by: ADMIN_LABEL }).select("id").single();
  if (error) throw error;
  await db.from("employee_changes").insert({ employee_id: data.id, changed_by: ADMIN_LABEL, action: "added", fields: Object.keys(fields) });
  return getOne(data.id);
}

async function empPhotoUrl(body: any) {
  const id = String(body.id || "");
  if (!UUID.test(id)) throw new Http(400, "Bad person.");
  const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as Record<string, string>)[String(body.type || "")];
  if (!ext) throw new Http(400, "Photos must be JPG, PNG or WebP.");
  const { data: emp } = await db.from("employees").select("id").eq("id", id).maybeSingle();
  if (!emp) throw new Http(404, "Save the person first, then add a photo.");
  const path = `${id}/${crypto.randomUUID()}.${ext}`;
  const { data, error } = await db.storage.from(BUCKET).createSignedUploadUrl(path);
  if (error) throw error;
  return { path, signedUrl: data.signedUrl };
}

async function empPhotoSet(body: any) {
  const id = String(body.id || ""), path = body.path ? String(body.path) : null;
  if (!UUID.test(id)) throw new Http(400, "Bad person.");
  const { data: emp } = await db.from("employees").select("photo_path").eq("id", id).maybeSingle();
  if (!emp) throw new Http(404, "That person isn't in the directory.");
  if (path && (!path.startsWith(`${id}/`) || path.includes(".."))) throw new Http(400, "Bad photo.");
  if (path) {
    const name = path.slice(id.length + 1);
    const { data: files } = await db.storage.from(BUCKET).list(id, { search: name });
    if (!(files || []).some((f: any) => f.name === name)) throw new Http(400, "The photo didn't upload. Try again.");
  }
  const { error } = await db.from("employees").update({ photo_path: path, updated_by: ADMIN_LABEL, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
  if (emp.photo_path && emp.photo_path !== path) await db.storage.from(BUCKET).remove([emp.photo_path]);
  await db.from("employee_changes").insert({ employee_id: id, changed_by: ADMIN_LABEL, action: path ? "photo" : "photo removed", fields: ["photo_path"] });
  return getOne(id);
}

/* Teams and rotas. A shop's rota lists its shop-floor staff automatically; include_ids adds people
 * (say, a cover from another shop) and exclude_ids leaves people out. A team lists member_ids in order.
 * rota_mode: shifts (Builder or Planner), days (in or off each day) or none (holidays only, still viewable). */
async function uuidList(v: unknown, max = 200) {
  const ids = [...new Set((Array.isArray(v) ? v : []).map(String))].slice(0, max);
  if (ids.some((x) => !UUID.test(x))) throw new Http(400, "Bad person.");
  if (ids.length) {
    const { data } = await db.from("employees").select("id").in("id", ids);
    if ((data || []).length !== ids.length) throw new Http(400, "Some of those people aren't in the directory.");
  }
  return ids;
}
async function groupsAll() {
  const { data, error } = await db.from("rota_groups").select(GROUP_COLS).order("sort");
  if (error) throw error;
  return { groups: data || [] };
}
async function groupSave(body: any) {
  const id = body.id ? String(body.id) : null;
  const name = String(body.name || "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (!name) throw new Http(400, "Give it a name.");
  const mode = String(body.rota_mode || "");
  if (!["shifts", "days", "none"].includes(mode)) throw new Http(400, "Choose what kind of rota it has.");
  const { data: same } = await db.from("rota_groups").select("id").ilike("name", name.replace(/[%_\\]/g, (c) => "\\" + c)).eq("active", true);
  if ((same || []).some((x: any) => x.id !== id)) throw new Http(409, "There's already a rota with that name.");
  const now = new Date().toISOString();
  if (id) {
    const g = await groupOf(id);
    const patch: Record<string, unknown> = { name, rota_mode: mode, updated_at: now };
    if (g.kind === "team") patch.member_ids = await uuidList(body.member_ids);
    else { patch.include_ids = await uuidList(body.include_ids, 50); patch.exclude_ids = await uuidList(body.exclude_ids, 50); }
    if (body.active !== undefined) {
      if (g.kind === "shop" && !body.active) throw new Http(400, "Shops can't be archived here.");
      patch.active = !!body.active;
    }
    const { error } = await db.from("rota_groups").update(patch).eq("id", id);
    if (error) throw error;
    await audit("rota group saved", "rota_groups", id, Object.keys(patch).filter((k) => k !== "updated_at"));
  } else {
    let store_id: string | null = null;
    if (body.store_id) {
      store_id = String(body.store_id);
      if (!UUID.test(store_id)) throw new Http(400, "Bad location.");
      const { data: st } = await db.from("staff_stores").select("id").eq("id", store_id).maybeSingle();
      if (!st) throw new Http(400, "Bad location.");
    }
    const { data: last } = await db.from("rota_groups").select("sort").order("sort", { ascending: false }).limit(1);
    const { data, error } = await db.from("rota_groups").insert({
      name, kind: "team", store_id, rota_mode: mode, member_ids: await uuidList(body.member_ids), sort: ((last && last[0] && last[0].sort) || 0) + 10,
    }).select("id").single();
    if (error) throw error;
    await audit("team added", "rota_groups", data.id, ["name", "member_ids"]);
  }
  return groupsAll();
}

async function policySave(body: any) {
  const p = body.policy || {}, cur = await policyGet(), out: Record<string, unknown> = { ...cur };
  const numIn = (k: string, lo: number, hi: number, half = false) => {
    if (p[k] === undefined) return;
    const v = Number(p[k]);
    if (!(v >= lo && v <= hi) || (half ? Math.round(v * 2) !== v * 2 : !Number.isInteger(v))) throw new Http(400, `Check ${k.replace(/_/g, " ")}.`);
    out[k] = v;
  };
  numIn("ft_days", 0, 60, true); numIn("ft_days_per_week", 1, 7, true); numIn("deadline_day", 1, 28);
  numIn("max_off_store", 1, 20); numIn("max_off_retail", 0, 50); numIn("decide_within_days", 1, 60);
  for (const k of ["blackout_from", "blackout_to"]) if (p[k] !== undefined) {
    const v = String(p[k] || "");
    const m = /^(\d{2})-(\d{2})$/.exec(v);
    if (v && (!m || +m[1] < 1 || +m[1] > 12 || +m[2] < 1 || +m[2] > 31)) throw new Http(400, "Blackout dates should be like 12-20 (month-day).");
    out[k] = v;
  }
  if (!out.blackout_from !== !out.blackout_to) throw new Http(400, "Give both blackout dates, or neither.");
  if (p.office_bank_holidays !== undefined) out.office_bank_holidays = !!p.office_bank_holidays;
  const { error } = await db.from("staff_settings").upsert({ key: "holiday_policy", value: out, updated_at: new Date().toISOString(), updated_by: ADMIN_LABEL });
  if (error) throw error;
  await audit("policy saved", "staff_settings", null, Object.keys(p));
  return { policy: out };
}

async function workSave(body: any) {
  const employee_id = String(body.employee_id || "");
  await personExists(employee_id);
  const dpw = body.days_per_week === "" || body.days_per_week == null ? null : Number(body.days_per_week);
  if (dpw != null && !(dpw > 0 && dpw <= 7 && Math.round(dpw * 2) === dpw * 2)) throw new Http(400, "Days a week must be 0.5 to 7, in halves.");
  let usual: number[] | null = null;
  if (Array.isArray(body.usual_days)) {
    usual = [...new Set(body.usual_days.map(Number))].sort() as number[];
    if (usual.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new Http(400, "Bad days.");
  }
  const { error } = await db.from("staff_work_settings").upsert({ employee_id, days_per_week: dpw, usual_days: usual, updated_at: new Date().toISOString(), updated_by: ADMIN_LABEL });
  if (error) throw error;
  await audit("work pattern", "staff_work_settings", employee_id, ["days_per_week", "usual_days"]);
  const { data } = await db.from("staff_work_settings").select("employee_id,days_per_week,usual_days");
  return { work: data || [] };
}

// Fills in missing allowances for a year from the policy: full time gets ft_days; part time gets
// ft_days x days a week / ft_days_per_week, rounded up to a half day. Allowances already set are left alone.
async function allowancesApply(body: any) {
  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 2024 || year > 2100) throw new Http(400, "Bad year.");
  const pol = await policyGet();
  const [emps, als, work] = await Promise.all([
    db.from("employees").select("id,working_pattern,role_status,active").eq("active", true),
    db.from("holiday_allowances").select("employee_id,days").eq("year", year),
    db.from("staff_work_settings").select("employee_id,days_per_week"),
  ]);
  for (const r of [emps, als, work]) if (r.error) throw r.error;
  const have = new Set((als.data || []).filter((a: any) => a.days != null).map((a: any) => a.employee_id));
  const dpw = new Map((work.data || []).map((w: any) => [w.employee_id, w.days_per_week == null ? null : Number(w.days_per_week)]));
  const rows: any[] = [], skipped: string[] = [];
  for (const e of emps.data || []) {
    if (e.role_status === "Hiring" || have.has(e.id)) continue;
    const ft = e.working_pattern === "Full-time";
    const d = dpw.get(e.id) ?? (ft ? pol.ft_days_per_week : null);
    if (d == null) { skipped.push(e.id); continue; }
    const days = Math.min(pol.ft_days, Math.ceil(pol.ft_days * d / pol.ft_days_per_week * 2) / 2);
    rows.push({ employee_id: e.id, year, days, basis: "days", updated_by: ft && d === pol.ft_days_per_week ? "Policy (full time)" : `Policy (${d} days a week)`, updated_at: new Date().toISOString() });
  }
  if (rows.length) {
    const { error } = await db.from("holiday_allowances").upsert(rows, { onConflict: "employee_id,year" });
    if (error) throw error;
  }
  await audit("allowances filled", "holiday_allowances", null, [String(year), `${rows.length} people`]);
  return { filled: rows.length, skipped };
}

async function bankHolidays(body: any) {
  if (body.add) {
    const date = String(body.date || ""), name = String(body.name || "").trim().slice(0, 80);
    if (!DATE.test(date) || !name) throw new Http(400, "Give the date and its name.");
    const { error } = await db.from("staff_bank_holidays").upsert({ date, name });
    if (error) throw error;
    await audit("bank holiday added", "staff_bank_holidays", null, [date]);
  } else if (body.remove) {
    const date = String(body.date || "");
    if (!DATE.test(date)) throw new Http(400, "Bad date.");
    const { error } = await db.from("staff_bank_holidays").delete().eq("date", date);
    if (error) throw error;
    await audit("bank holiday removed", "staff_bank_holidays", null, [date]);
  }
  const { data, error } = await db.from("staff_bank_holidays").select("date,name").order("date");
  if (error) throw error;
  return { bank_holidays: data || [] };
}

// Everyone's days between two dates (at most 9 weeks): every rota's shifts, rota statuses,
// approved time off, sickness and requests waiting. Feeds the company-wide calendar.
async function calendarGet(body: any) {
  const from = String(body.from || ""), to = String(body.to || "");
  if (!DATE.test(from) || !DATE.test(to) || to < from || (Date.parse(to) - Date.parse(from)) / 864e5 > 62) throw new Http(400, "Bad dates.");
  const [shifts, periods, off, reqs] = await Promise.all([
    pages(() => db.from("rota_shifts").select("group_id,store_id,employee_id,shift_date,start_time,end_time,break_minutes,note").gte("shift_date", from).lte("shift_date", to).order("shift_date").order("id")),
    db.from("rota_group_periods").select(PERIOD_COLS).lte("start_date", to).gte("end_date", from).limit(500),
    timeOff(from, to),
    pages(() => db.from("holiday_bookings").select(REQ_COLS).eq("status", "requested").lte("start_date", to).gte("end_date", from).order("start_date").order("id")),
  ]);
  if (periods.error) throw periods.error;
  return { from, to, shifts, periods: periods.data || [], ...off, requests: reqs };
}

// Where each rota is for a month: its period (draft or published) and how many shifts it has.
async function rotaBoard(body: any) {
  const month = String(body.month || "");
  const ms = monthStart(month), nms = monthStart(nextMonth(month));
  const { data: periods, error } = await db.from("rota_group_periods").select(PERIOD_COLS)
    .gte("start_date", addDays(ms, -10)).lt("start_date", addDays(nms, -10)).order("start_date");
  if (error) throw error;
  const list = periods || [];
  const counts: Record<string, number> = {};
  if (list.length) {
    const lo = list.reduce((m: string, p: any) => (p.start_date < m ? p.start_date : m), list[0].start_date);
    const hi = list.reduce((m: string, p: any) => (p.end_date > m ? p.end_date : m), list[0].end_date);
    const rows = await pages(() => db.from("rota_shifts").select("group_id,shift_date").gte("shift_date", lo).lte("shift_date", hi).order("id"));
    for (const p of list) counts[p.group_id] = rows.filter((r: any) => r.group_id === p.group_id && r.shift_date >= p.start_date && r.shift_date <= p.end_date).length;
  }
  return { month, periods: list, counts, default_period: { start_date: firstMondayOnOrAfter(ms), end_date: addDays(firstMondayOnOrAfter(nms), -1) } };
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
        case "people_grid": out = await peopleGrid(); break;
        case "emp_save": out = await empSave(body); break;
        case "emp_photo_url": out = await empPhotoUrl(body); break;
        case "emp_photo_set": out = await empPhotoSet(body); break;
        case "groups_all": out = await groupsAll(); break;
        case "group_save": out = await groupSave(body); break;
        case "policy_save": out = await policySave(body); break;
        case "work_save": out = await workSave(body); break;
        case "allowances_apply": out = await allowancesApply(body); break;
        case "bank_holidays": out = await bankHolidays(body); break;
        case "calendar_get": out = await calendarGet(body); break;
        case "rota_board": out = await rotaBoard(body); break;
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
