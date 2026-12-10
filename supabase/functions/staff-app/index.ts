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
  "line_manager_ids,role_status,active,old_profile,photo_path,work_email,start_date";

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
  const [emps, stores] = await Promise.all([
    db.from("employees").select(LIST_COLS).order("full_name"),
    db.from("staff_stores").select(STORE_COLS).order("sort"),
  ]);
  if (emps.error) throw emps.error;
  if (stores.error) throw stores.error;
  return { employees: await signPhotos(emps.data || []), stores: stores.data || [] };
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


/* ---------- rota (phase 2) ---------- */
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/i;
const SHIFT_COLS = "id,store_id,employee_id,shift_date,start_time,end_time,break_minutes,note,updated_at,updated_by";

function isoDate(d: Date) { return d.toISOString().slice(0, 10); }
function addDays(s: string, n: number) { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return isoDate(d); }
function monthRange(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Http(400, "Bad month.");
  const [y, m] = month.split("-").map(Number);
  const start = `${month}-01`;
  const end = isoDate(new Date(Date.UTC(y, m, 0)));
  return { start, end };
}
function time(v: unknown) {
  const s = String(v || "").trim();
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Http(400, "Times must be like 09:30.");
  return `${m[1].padStart(2, "0")}:${m[2]}`;
}
async function storeOk(id: string) {
  if (!UUID.test(id)) throw new Http(400, "Bad store.");
  const { data } = await db.from("staff_stores").select("id").eq("id", id).maybeSingle();
  if (!data) throw new Http(404, "That store doesn't exist.");
}

// The period for a store and month: a saved one that starts in that month, or the calendar month.
async function periodFor(store_id: string, month: string) {
  const { start, end } = monthRange(month);
  const { data } = await db.from("rota_periods").select("id,store_id,start_date,end_date,label,status,published_at,published_by")
    .eq("store_id", store_id).gte("start_date", addDays(start, -7)).lte("start_date", addDays(end, -7))
    .order("start_date").limit(1);
  return (data && data[0]) || { id: null, store_id, start_date: start, end_date: end, label: null, status: "draft" };
}

async function rotaGet(body: any) {
  const store_id = String(body.store_id || ""); await storeOk(store_id);
  const period = await periodFor(store_id, String(body.month || ""));
  // A week either side, so warnings for days in a row and rest work across period edges.
  const from = addDays(period.start_date, -7), to = addDays(period.end_date, 7);
  const { data: here, error } = await db.from("rota_shifts").select(SHIFT_COLS)
    .eq("store_id", store_id).gte("shift_date", from).lte("shift_date", to).order("shift_date").limit(5000);
  if (error) throw error;
  const ids = [...new Set((here || []).map((s: any) => s.employee_id).concat(Array.isArray(body.employee_ids) ? body.employee_ids.filter((x: unknown) => UUID.test(String(x))).slice(0, 200) : []))];
  let elsewhere: any[] = [];
  if (ids.length) {
    const { data: other } = await db.from("rota_shifts").select(SHIFT_COLS).in("employee_id", ids).neq("store_id", store_id)
      .gte("shift_date", from).lte("shift_date", to).limit(5000);
    elsewhere = other || [];
  }
  return { period, shifts: here || [], elsewhere };
}

async function periodSave(body: any) {
  const store_id = String(body.store_id || ""); await storeOk(store_id);
  const start_date = String(body.start_date || ""), end_date = String(body.end_date || "");
  if (!DATE.test(start_date) || !DATE.test(end_date) || end_date < start_date) throw new Http(400, "Check the period dates.");
  if ((Date.parse(end_date) - Date.parse(start_date)) / 864e5 > 45) throw new Http(400, "A period can be at most about six weeks.");
  const row: Record<string, unknown> = { store_id, start_date, end_date };
  if (body.publish != null) {
    row.status = body.publish ? "published" : "draft";
    row.published_at = body.publish ? new Date().toISOString() : null;
    row.published_by = body.publish ? ADMIN_LABEL : null;
  }
  let id = body.id && UUID.test(String(body.id)) ? String(body.id) : null;
  if (id) {
    const { error } = await db.from("rota_periods").update(row).eq("id", id);
    if (error) throw error;
  } else {
    const { data, error } = await db.from("rota_periods").upsert(row, { onConflict: "store_id,start_date" }).select("id").single();
    if (error) throw error;
    id = data.id;
  }
  await audit(body.publish == null ? "period dates" : body.publish ? "rota published" : "rota unpublished", "rota_periods", id, Object.keys(row));
  const { data } = await db.from("rota_periods").select("id,store_id,start_date,end_date,label,status,published_at,published_by").eq("id", id).single();
  return { period: data };
}

function cleanShift(src: any) {
  const store_id = String(src.store_id || ""), employee_id = String(src.employee_id || ""), shift_date = String(src.shift_date || "");
  if (!UUID.test(store_id) || !UUID.test(employee_id)) throw new Http(400, "Bad store or person.");
  if (!DATE.test(shift_date)) throw new Http(400, "Bad date.");
  const start_time = time(src.start_time), end_time = time(src.end_time);
  if (end_time <= start_time) throw new Http(400, "The shift must end after it starts.");
  const b = src.break_minutes === "" || src.break_minutes == null ? null : Number(src.break_minutes);
  if (b != null && !(Number.isInteger(b) && b >= 0 && b <= 240)) throw new Http(400, "Break must be 0 to 240 minutes.");
  const note = src.note ? String(src.note).trim().slice(0, 200) : null;
  return { store_id, employee_id, shift_date, start_time, end_time, break_minutes: b, note: note || null };
}

async function shiftSave(body: any) {
  const row = { ...cleanShift(body), updated_at: new Date().toISOString(), updated_by: ADMIN_LABEL };
  const { data: emp } = await db.from("employees").select("id").eq("id", row.employee_id).maybeSingle();
  if (!emp) throw new Http(404, "That person isn't in the directory.");
  let out;
  if (body.id) {
    if (!UUID.test(String(body.id))) throw new Http(400, "Bad shift.");
    out = await db.from("rota_shifts").update(row).eq("id", String(body.id)).select(SHIFT_COLS).single();
  } else {
    out = await db.from("rota_shifts").insert(row).select(SHIFT_COLS).single();
  }
  if (out.error) throw out.error;
  await audit(body.id ? "shift edited" : "shift added", "rota_shifts", out.data.id, ["shift_date", "start_time", "end_time", "break_minutes", "note"]);
  return { shift: out.data };
}

async function shiftDelete(body: any) {
  const id = String(body.id || "");
  if (!UUID.test(id)) throw new Http(400, "Bad shift.");
  const { error } = await db.from("rota_shifts").delete().eq("id", id);
  if (error) throw error;
  await audit("shift deleted", "rota_shifts", id, null);
  return { ok: true };
}

// Bulk save: an upload, or a copied month. Optionally clears the store's shifts in a date range first.
async function rotaImport(body: any) {
  const store_id = String(body.store_id || ""); await storeOk(store_id);
  const list = Array.isArray(body.shifts) ? body.shifts : [];
  if (list.length > 3000) throw new Http(400, "That's too many shifts for one upload (3,000 at most).");
  const rows = list.map((s: any) => ({ ...cleanShift({ ...s, store_id }), updated_by: ADMIN_LABEL }));
  const ids = [...new Set(rows.map((r: any) => r.employee_id))];
  if (ids.length) {
    const { data: emps } = await db.from("employees").select("id").in("id", ids);
    if ((emps || []).length !== ids.length) throw new Http(400, "Some people in the upload aren't in the directory.");
  }
  if (body.replace_from || body.replace_to) {
    const a = String(body.replace_from || ""), b = String(body.replace_to || "");
    if (!DATE.test(a) || !DATE.test(b) || b < a) throw new Http(400, "Bad replace range.");
    const { error } = await db.from("rota_shifts").delete().eq("store_id", store_id).gte("shift_date", a).lte("shift_date", b);
    if (error) throw error;
  }
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from("rota_shifts").insert(rows.slice(i, i + 500));
    if (error) throw error;
  }
  // Optionally line this store's rota period up with the uploaded file's dates (e.g. a 5-week fiscal month).
  if (body.set_period) {
    const a = String(body.set_period.start_date || ""), b = String(body.set_period.end_date || "");
    if (!DATE.test(a) || !DATE.test(b) || b < a || (Date.parse(b) - Date.parse(a)) / 864e5 > 45) throw new Http(400, "Check the period dates.");
    const lo = new Date(Date.parse(a) - 14 * 864e5).toISOString().slice(0, 10), hi = new Date(Date.parse(a) + 14 * 864e5).toISOString().slice(0, 10);
    const { data: near } = await db.from("rota_periods").select("id").eq("store_id", store_id).gte("start_date", lo).lte("start_date", hi).limit(1);
    const res = near && near.length
      ? await db.from("rota_periods").update({ start_date: a, end_date: b }).eq("id", near[0].id)
      : await db.from("rota_periods").insert({ store_id, start_date: a, end_date: b });
    if (res.error) throw res.error;
  }
  await audit(body.replace_from ? "rota replaced" : "rota imported", "rota_shifts", store_id, [`${rows.length} shifts`]);
  return { saved: rows.length };
}

async function personRota(body: any) {
  const id = String(body.employee_id || ""), from = String(body.from || ""), to = String(body.to || "");
  if (!UUID.test(id) || !DATE.test(from) || !DATE.test(to)) throw new Http(400, "Bad request.");
  const { data, error } = await db.from("rota_shifts").select(SHIFT_COLS).eq("employee_id", id)
    .gte("shift_date", from).lte("shift_date", to).order("shift_date").limit(400);
  if (error) throw error;
  return { shifts: data || [] };
}

async function rulesSave(body: any) {
  const id = String(body.id || ""); await storeOk(id);
  const n = (v: unknown) => (v === "" || v == null ? null : Number(v));
  const patch = {
    warn_max_days: n(body.warn_max_days), warn_weekend_off: !!body.warn_weekend_off,
    warn_max_week_hours: n(body.warn_max_week_hours), warn_min_rest_hours: n(body.warn_min_rest_hours),
  };
  if (patch.warn_max_days != null && !(Number.isInteger(patch.warn_max_days) && patch.warn_max_days >= 1 && patch.warn_max_days <= 14)) throw new Http(400, "Days in a row must be 1 to 14.");
  if (patch.warn_max_week_hours != null && !(patch.warn_max_week_hours >= 1 && patch.warn_max_week_hours <= 100)) throw new Http(400, "Weekly hours must be 1 to 100.");
  if (patch.warn_min_rest_hours != null && !(patch.warn_min_rest_hours >= 1 && patch.warn_min_rest_hours <= 24)) throw new Http(400, "Rest must be 1 to 24 hours.");
  const { error } = await db.from("staff_stores").update(patch).eq("id", id);
  if (error) throw error;
  await audit("rota warnings", "staff_stores", id, Object.keys(patch));
  const { data } = await db.from("staff_stores").select(STORE_COLS).order("sort");
  return { stores: data || [] };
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
        case "period_save": out = await periodSave(body); break;
        case "shift_save": out = await shiftSave(body); break;
        case "shift_delete": out = await shiftDelete(body); break;
        case "rota_import": out = await rotaImport(body); break;
        case "person_rota": out = await personRota(body); break;
        case "rules_save": out = await rulesSave(body); break;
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
