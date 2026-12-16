// Y2K staff app API. The staff app page talks only to this function.
// All staff_* / rota_* / holiday_* / sickness_* / clock_* / timesheet_* tables have RLS on,
// no policies and no grants to anon/authenticated, so this function (service role) is the only way in.
//
// Two ways in:
//  - Sameer's admin passcode (16+ characters, set once on a setup screen that needs his directory passcode).
//    It is the admin level, and can "view as" anyone, read only, to check what they would see.
//  - Staff logins: email and password, set from a one-time link an admin shares (nothing is emailed).
//    Each login has a level (staff, manager, HR, admin) and, for managers, the rotas they look after.
// Every action names the level it needs, and managers only reach their team: the people on the rotas they
// look after and everyone below them in the reporting lines. No pay data is stored anywhere.
// Staff logins have their own tables, so the live site's older function never accepts one.
// verify_jwt is off because the function does its own auth.
import { createClient } from "jsr:@supabase/supabase-js@2";
import * as L from "./logic.ts";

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
const SESSION_DAYS = 7;          // the admin passcode
const KEEP_DAYS = 60;            // staff who tick "keep me signed in"
const SHORT_HOURS = 12;          // staff who don't
const MAX_FAILS = 5;             // wrong tries allowed per 15 minutes (the passcode; each email)
const MAX_IP_FAILS = 30;         // wrong tries from one address per 15 minutes
const ITERATIONS = 210000;       // the admin passcode (same as the directory)
const PW_ITERATIONS = 600000;    // staff passwords
const INVITE_DAYS = 7;
const ADMIN_LABEL = "Sameer";    // whose directory passcode authorises the one-time setup
const STORE_COLS = "id,name,kind,lat,lng,radius_m,sort,active,warn_max_days,warn_weekend_off,warn_max_week_hours,warn_min_rest_hours," +
  "address,postcode,opening_hours,square_location_id";
const LIST_COLS = "id,employee_id,full_name,preferred_name,pronouns,job_title,function,sub_function,location,additional_locations," +
  "line_manager_ids,role_status,active,old_profile,photo_path,work_email,start_date,working_pattern,employment_type,birthday_day,birthday_month";
// What everyone in the company sees about each other (name, photo, role, store, work email, manager, birthday).
const PUBLIC = ["id", "full_name", "preferred_name", "pronouns", "job_title", "function", "sub_function", "location", "additional_locations",
  "line_manager_ids", "role_status", "active", "photo_path", "work_email", "birthday_day", "birthday_month"];
// What someone sees about themselves, and a manager about their team.
const TEAM_LIST = [...PUBLIC, "employee_id", "start_date", "working_pattern", "employment_type", "old_profile"];
const TEAM_FULL = [...TEAM_LIST, "personal_mobile", "personal_email", "emergency_contact_name", "emergency_contact_relationship",
  "emergency_contact_number", "probation_end_date", "last_role_change_date", "skills", "seniority"];

function cors(req: Request) {
  const o = req.headers.get("origin") || "";
  const ok = ALLOWED_ORIGINS.some((r) => r.test(o));
  return {
    "Access-Control-Allow-Origin": ok ? o : "https://y2k-staff.vercel.app",
    "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    // the browser's pre-check before each call: remembered for two hours (the most Chrome allows) instead of asked again every time
    "Access-Control-Max-Age": "7200",
    "Vary": "Origin",
    "Cache-Control": "no-store",
  };
}

class Http extends Error { constructor(public status: number, msg: string) { super(msg); } }

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (b: Uint8Array) => b64(b).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" }[c]!));
function randomCode(bytes = 32) { const r = new Uint8Array(bytes); crypto.getRandomValues(r); return b64url(r); }

async function sha256(s: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(h)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function pbkdf2(pass: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256));
}

// Stored as pbkdf2$<iterations>$<salt b64>$<hash b64> (same format as the directory)
async function hashPasscode(pass: string, iterations = ITERATIONS) {
  const salt = new Uint8Array(16); crypto.getRandomValues(salt);
  return `pbkdf2$${iterations}$${b64(salt)}$${b64(await pbkdf2(pass, salt, iterations))}`;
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
  const token = randomCode();
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  const { error } = await db.from("staff_sessions").insert({ token_hash: await sha256(token), expires_at: expires });
  if (error) throw error;
  await db.from("staff_sessions").delete().lt("expires_at", new Date().toISOString());
  return { token, expires_at: expires };
}

async function audit(actor: string, action: string, entity: string, entity_id: string | null, fields: string[] | null) {
  await db.from("staff_audit").insert({ actor, action, entity, entity_id, fields });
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
  await audit(ADMIN_LABEL, "lock set", "staff_admin_lock", null, null);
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

async function changePasscode(c: Ctx, body: any) {
  const { data: lock } = await db.from("staff_admin_lock").select("passcode_hash").maybeSingle();
  if (!lock || !(await checkPasscode(String(body.passcode || ""), lock.passcode_hash))) throw new Http(401, "Your current passcode isn't right.");
  const next = String(body.new_passcode || "");
  const weak = strongEnough(next);
  if (weak) throw new Http(400, weak);
  await db.from("staff_admin_lock").update({ passcode_hash: await hashPasscode(next), set_at: new Date().toISOString() }).eq("id", 1);
  await db.from("staff_sessions").delete().neq("token_hash", "");   // sign the passcode out everywhere
  await audit(c.actor, "lock changed", "staff_admin_lock", null, null);
  return { ok: true };
}

/* ---------- who is asking ---------- */
type Level = "staff" | "manager" | "hr" | "admin";
const LEVELS: Level[] = ["staff", "manager", "hr", "admin"];
const RANK: Record<Level, number> = { staff: 0, manager: 1, hr: 2, admin: 3 };
type Org = { emps: any[]; byId: Map<string, any>; groups: any[]; storeName: Map<string, string>; members: Map<string, string[]>; rules: L.RoleRules };
type Scope = { all: boolean; people: Set<string>; manage: Set<string>; member: Set<string> };
type Ctx = {
  via: "passcode" | "account" | "view_as";   // view_as: the passcode looking as someone else, read only
  level: Level; rank: number;
  actor: string;                             // the name written into logs
  employee_id: string | null;                // who they are in the directory
  account_id: string | null;
  group_ids: string[];                       // the rotas they look after
  pay: boolean;
  tokenHash: string;
  _org?: Org; _scope?: Scope; _set?: Settings; _modes?: Map<string, string>; _below?: Set<string>;
};

const displayName = (e: any) => String(e.preferred_name && e.full_name && !e.full_name.startsWith(e.preferred_name)
  ? `${e.preferred_name} ${e.full_name.trim().split(/\s+/).slice(-1)[0]}` : e.full_name || e.preferred_name || "Someone").slice(0, 80);
const firstWord = (e: any) => String(e.preferred_name || e.full_name || "").trim().split(/\s+/)[0].toLowerCase();

// Sameer's own directory record, for the passcode (found by first name, as before).
let adminSelfCache: { id: string | null; at: number } | null = null;
async function adminSelf() {
  if (adminSelfCache && Date.now() - adminSelfCache.at < 300000) return adminSelfCache.id;
  const { data } = await db.from("employees").select("id,full_name,preferred_name,active");
  const me = (data || []).filter((e: any) => e.active !== false && firstWord(e) === ADMIN_LABEL.toLowerCase());
  adminSelfCache = { id: me.length === 1 ? me[0].id : null, at: Date.now() };
  return adminSelfCache.id;
}

async function auth(req: Request, body: any): Promise<Ctx> {
  const h = req.headers.get("authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!token || token.length > 200 || token.split(".").length === 3) throw new Http(401, "Please sign in.");
  const hash = await sha256(token), now = Date.now();
  const { data: ps } = await db.from("staff_sessions").select("expires_at").eq("token_hash", hash).maybeSingle();
  if (ps) {
    if (Date.parse(ps.expires_at) < now) throw new Http(401, "Please sign in.");
    const c: Ctx = { via: "passcode", level: "admin", rank: RANK.admin, actor: ADMIN_LABEL, employee_id: await adminSelf(), account_id: null, group_ids: [], pay: true, tokenHash: hash };
    // "View as" yourself is just you: the full admin view, not a read-only preview.
    return body.view_as && body.view_as !== c.employee_id ? await viewAs(c, String(body.view_as), String(body.view_level || "")) : c;
  }
  const { data: s } = await db.from("staff_account_sessions").select("account_id,expires_at").eq("token_hash", hash).maybeSingle();
  if (!s || Date.parse(s.expires_at) < now) throw new Http(401, "Please sign in.");
  const { data: a } = await db.from("staff_accounts").select("id,employee_id,level,group_ids,pay_access,status").eq("id", s.account_id).maybeSingle();
  if (!a || a.status !== "active") throw new Http(401, "Please sign in.");
  const { data: e } = await db.from("employees").select("full_name,preferred_name,active").eq("id", a.employee_id).maybeSingle();
  if (!e || e.active === false) throw new Http(401, "Please sign in.");
  const level = a.level as Level;
  return {
    via: "account", level, rank: RANK[level], actor: displayName(e), employee_id: a.employee_id, account_id: a.id,
    group_ids: a.group_ids || [], pay: !!a.pay_access && level === "admin", tokenHash: hash,
  };
}

// Sameer looking as someone else: their level and rotas if they have a login, otherwise a best guess
// (shop managers and supervisors as managers of their shop). Read only.
async function viewAs(c: Ctx, id: string, lvl: string): Promise<Ctx> {
  if (!UUID.test(id)) throw new Http(400, "Bad person.");
  const [{ data: e }, { data: a }] = await Promise.all([
    db.from("employees").select("id,full_name,preferred_name,job_title,active,role_status").eq("id", id).maybeSingle(),
    db.from("staff_accounts").select("level,group_ids").eq("employee_id", id).maybeSingle(),
  ]);
  if (!e || !L.live(e)) throw new Http(404, "That person isn't in the directory.");
  const o = await org(c);
  const mine = o.groups.filter((g) => (o.members.get(g.id) || []).includes(id));
  const guess: Level = L.leadTitle(e.job_title, o.rules) && mine.length ? "manager" : "staff";
  const level: Level = (["staff", "manager", "hr"] as string[]).includes(lvl) ? lvl as Level
    : a ? (a.level === "admin" ? "hr" : a.level) : guess;
  const group_ids = a && (a.group_ids || []).length ? a.group_ids : level === "manager" && L.leadTitle(e.job_title, o.rules) ? mine.map((g) => g.id) : [];
  return { via: "view_as", level, rank: RANK[level], actor: `${ADMIN_LABEL} (preview)`, employee_id: id, account_id: null, group_ids, pay: false, tokenHash: c.tokenHash, _org: o };
}

// The company's shape, loaded once per request: people, rotas and who is on each.
async function org(c: Ctx): Promise<Org> {
  if (c._org) return c._org;
  const [emps, g, s, set] = await Promise.all([
    pages(() => db.from("employees").select("id,full_name,preferred_name,job_title,location,additional_locations,line_manager_ids,role_status,active,working_pattern").order("id")),
    db.from("rota_groups").select(GROUP_COLS).eq("active", true).order("sort"),
    db.from("staff_stores").select("id,name"),
    settings(c),
  ]);
  if (g.error) throw g.error;
  const storeName = new Map<string, string>((s.data || []).map((x: any) => [x.id, x.name]));
  const groups = g.data || [];
  c._org = {
    emps, byId: new Map(emps.map((e: any) => [e.id, e])), groups, storeName, rules: set.rules,
    members: new Map(groups.map((x: any) => [x.id, L.membersOf(x, emps, storeName, set.rules)])),
  };
  return c._org;
}

// Who someone can reach. HR and admin: everyone. A manager: the people on the rotas they look after and
// everyone below them in the reporting lines. Everyone: themselves, and the rotas they're on (published only).
async function scope(c: Ctx): Promise<Scope> {
  if (c._scope) return c._scope;
  const o = await org(c), me = c.employee_id;
  const member = new Set(o.groups.filter((g) => me && (o.members.get(g.id) || []).includes(me)).map((g) => g.id as string));
  if (c.rank >= RANK.hr) return c._scope = { all: true, people: new Set(o.emps.map((e) => e.id as string)), manage: new Set(o.groups.map((g) => g.id as string)), member };
  const people = new Set<string>(), manage = new Set<string>();
  if (c.rank >= RANK.manager) {
    for (const gid of c.group_ids) if (o.members.has(gid)) { manage.add(gid); o.members.get(gid)!.forEach((id) => people.add(id)); }
    if (me) L.reportTree(o.emps, me).forEach((id) => people.add(id));
  }
  if (me) people.add(me);
  return c._scope = { all: false, people, manage, member };
}
// Acting on someone (deciding, recording sickness, fixing hours): never on yourself unless you're the admin.
async function canManage(c: Ctx, id: string) {
  if (c.rank >= RANK.admin) return true;
  if (!id || id === c.employee_id) return false;
  if (c.rank >= RANK.hr) return true;
  if (c.rank < RANK.manager) return false;
  return (await scope(c)).people.has(id);
}
// Time off requests go up the reporting line only (Sameer, 15 Dec 2026): the people above someone can see and
// decide their requests, nobody else (running their rota isn't enough). "direct": it waits for you and you're
// told (their own manager; HR and the admin when nobody is set as their manager). "above": you're further up the
// line, or HR or the admin: you can open it and step in, but it isn't in your list to do.
async function leaveAbove(c: Ctx, id: string): Promise<false | "direct" | "above"> {
  if (!id) return false;
  if (id === c.employee_id) return c.rank >= RANK.admin ? "above" : false;
  if (c.rank < RANK.manager) return false;
  const o = await org(c), lm: string[] = (o.byId.get(id)?.line_manager_ids || []).filter((m: string) => o.byId.has(m));
  if (c.employee_id && lm.includes(c.employee_id)) return "direct";
  if (c.rank >= RANK.hr) return lm.length ? "above" : "direct";
  if (!c.employee_id) return false;
  if (!c._below) c._below = L.reportTree(o.emps, c.employee_id);
  return c._below.has(id) ? "above" : false;
}
async function mustManage(c: Ctx, id: string) {
  if (!(await canManage(c, id))) throw new Http(403, id === c.employee_id ? "Someone else needs to do this for you." : "That person isn't in your team.");
}
async function canSee(c: Ctx, id: string) {
  if (c.rank >= RANK.hr || id === c.employee_id) return true;
  return (await scope(c)).people.has(id);
}
function mustSelf(c: Ctx) {
  if (!c.employee_id) throw new Http(400, "Your login isn't linked to anyone in the directory.");
  return c.employee_id;
}
const pick = (row: any, keys: string[]) => { const o: any = {}; for (const k of keys) if (k in row) o[k] = row[k]; return o; };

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
  max_off_retail: 0,          // shop staff off across all shops at once (0 = no limit; Sameer 14 Dec: per shop only)
  decide_within_days: 7,      // reply to a request within this many days
  office_bank_holidays: true,  // bank holidays on an office worker's usual days come out of their allowance (decided 11 Dec 2026)
  blackout_name: "Christmas blackout", // what the blackout is called on the page
  escalate_to: "Senior Store Manager", // who decides shop managers' time off, and leave that isn't holiday
  rota_built_day: 20,         // rotas built and sent for checking by this day of the month before...
  rota_publish_day: 25,       // ...and published by this day
};

/* ---------- settings an admin changes in the app ----------
 * Everything that used to be fixed in code lives in staff_settings, one row per area, over a preset that is
 * how the company works today. Nothing here needs a code change or a redeploy: save it in Admin and every
 * page picks it up (pages also reload these by themselves every few minutes). */
const SELF_ALL = ["preferred_name", "pronouns", "photo", "personal_mobile", "personal_email", "emergency_contact"];
const CLOCK_PRESET = { grace_min: 5, missed_out_hours: L.MAX_OPEN_H, default_radius_m: 150 };
const PROFILE_PRESET = { skills: ["First Aid", "Fire Marshal"], self_edit: SELF_ALL };
const BANK_PRESET = { region: "england-and-wales", auto: true, removed: [] as string[], checked_at: null as string | null };
// Each place's colour (Admin > Shops and offices). Empty means the page's default: the shop's own logo colour.
const COLOURS_PRESET = { places: {} as Record<string, string> };
type Settings = {
  policy: typeof POLICY_DEFAULTS; roles: L.Roles; rules: L.RoleRules; leave: L.LeaveType[];
  clock: typeof CLOCK_PRESET; profile: typeof PROFILE_PRESET; bank: typeof BANK_PRESET; colours: typeof COLOURS_PRESET;
};
async function settings(c?: Ctx | null): Promise<Settings> {
  if (c && c._set) return c._set;
  const { data, error } = await db.from("staff_settings").select("key,value");
  if (error) throw error;
  const v = new Map<string, any>((data || []).map((r: any) => [r.key, r.value || {}]));
  const roles: L.Roles = { ...L.ROLE_PRESET, ...(v.get("roles") || {}) };
  const out: Settings = {
    policy: { ...POLICY_DEFAULTS, ...(v.get("holiday_policy") || {}) },
    roles, rules: L.roleRules(roles),
    leave: L.leaveTypes(v.get("leave_types")),
    clock: { ...CLOCK_PRESET, ...(v.get("clock") || {}) },
    profile: { ...PROFILE_PRESET, ...(v.get("profile") || {}) },
    bank: { ...BANK_PRESET, ...(v.get("bank_holidays") || {}) },
    colours: { places: { ...((v.get("colours") || {}).places || {}) } },
  };
  if (c) c._set = out;
  return out;
}
async function policyGet(c?: Ctx | null) { return (await settings(c)).policy; }
// What the pages get: the settings, and the presets so Admin can put any area back the way it started.
function pageSettings(s: Settings) {
  return {
    roles: s.roles, leave_types: s.leave, clock: s.clock, profile: s.profile, bank_holidays: { region: s.bank.region, auto: s.bank.auto },
    colours: s.colours,
  };
}
const PRESETS = { roles: L.ROLE_PRESET, leave_types: L.LEAVE_PRESET, clock: CLOCK_PRESET, profile: PROFILE_PRESET, policy: POLICY_DEFAULTS, colours: COLOURS_PRESET };
const leaveOf = (s: Settings, key: string) => s.leave.find((t) => t.key === key) || s.leave.find((t) => t.key === "other")!;
// Booking rows read from the database carry the kind in type (built-in) or leave_key (added in Admin).
function kinds<T extends Record<string, any>>(rows: T[] | null | undefined): T[] {
  for (const r of rows || []) { if (r && "leave_key" in r) { if (r.leave_key) (r as any).type = r.leave_key; delete (r as any).leave_key; } }
  return (rows || []) as T[];
}

// Everything the shell needs on first paint, in one round trip. Staff and managers get the company
// directory's public fields for everyone, and more only for themselves and their team.
async function bootstrap(c: Ctx) {
  const y = Number(todayIso().slice(0, 4));
  const sc = await scope(c);
  const [emps, stores, groups, set, bh, work, unread] = await Promise.all([
    pages(() => db.from("employees").select(LIST_COLS).order("full_name").order("id")),
    db.from("staff_stores").select(STORE_COLS).order("sort"),
    db.from("rota_groups").select(GROUP_COLS).eq("active", true).order("sort"),
    settings(c),
    db.from("staff_bank_holidays").select("date,name").gte("date", `${y - 1}-01-01`).lte("date", `${y + 2}-12-31`).order("date"),
    db.from("staff_work_settings").select("employee_id,days_per_week,usual_days,hours"),
    c.employee_id ? db.from("staff_notifications").select("id", { count: "exact", head: true }).eq("employee_id", c.employee_id).is("read_at", null) : Promise.resolve({ count: 0, error: null }),
  ]);
  for (const r of [stores, groups, bh, work]) if (r.error) throw r.error;
  const list = sc.all ? emps : emps.filter((e: any) => e.active !== false).map((e: any) => pick(e, sc.people.has(e.id) ? TEAM_LIST : PUBLIC));
  // Next year's bank holidays missing: fetch them from GOV.UK in the background (at most once a day).
  if (set.bank.auto && !(bh.data || []).some((b: any) => b.date.startsWith(String(y + 1)))) later(bankRefresh(null, set, true).catch(() => null));
  return {
    employees: await signPhotos(list), stores: stores.data || [], groups: groups.data || [],
    me_id: c.employee_id, policy: set.policy, bank_holidays: bh.data || [], settings: pageSettings(set), presets: PRESETS,
    work: (work.data || []).filter((w: any) => sc.all || sc.people.has(w.employee_id)),
    pending_count: await pendingCount(c),
    form_count: await formCount(c),
    unread: (unread as any).count || 0,
    me: {
      level: c.level, via: c.via, name: c.actor, employee_id: c.employee_id, pay: c.pay,
      manage: [...sc.manage], member: [...sc.member], team: sc.all ? null : [...sc.people],
    },
  };
}

async function getOne(c: Ctx, id: string) {
  if (!UUID.test(id)) throw new Http(400, "Bad id.");
  const full = c.rank >= RANK.hr, team = full || await canSee(c, id);
  const [one, hist, work] = await Promise.all([
    db.from("employees").select("*").eq("id", id).maybeSingle(),
    full ? db.from("employee_changes").select("changed_by,changed_at,action,fields").eq("employee_id", id).order("changed_at", { ascending: false }).limit(25) : Promise.resolve({ data: [] }),
    team ? db.from("staff_work_settings").select("days_per_week,usual_days,hours").eq("employee_id", id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  if (one.error) throw one.error;
  if (!one.data || (!full && one.data.active === false)) throw new Http(404, "That person isn't in the directory.");
  const [row] = await signPhotos([full ? one.data : pick(one.data, team ? TEAM_FULL : PUBLIC)]);
  return { employee: row, history: (hist as any).data || [], work: (work as any).data || null, access: full ? "full" : team ? "team" : "public" };
}

/* ---------- shops and offices ----------
 * An admin adds, renames, archives and reorders places in Admin > Shops and offices. A shop gets its own rota
 * straight away. Renaming a place renames it on everyone's profile and on its rota, so nothing points at the
 * old name. Archiving hides a place (and its rota) once nobody is based there; its history is kept. */
const KINDS = ["store", "head_office", "wholesale"];
const escLike = (x: string) => x.replace(/[%_\\]/g, (ch) => "\\" + ch);
function placeName(v: unknown) {
  const name = String(v || "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 60) throw new Http(400, "Give it a name of 2 to 60 characters.");
  if (!/^[\p{L}\p{N} &'’().,\/-]+$/u.test(name)) throw new Http(400, "Use letters, numbers, spaces and & ' - . , / ( ) in the name.");
  return name;
}
async function placesOut() {
  const [st, gs] = await Promise.all([
    db.from("staff_stores").select(STORE_COLS).order("sort"),
    db.from("rota_groups").select(GROUP_COLS).eq("active", true).order("sort"),
  ]);
  if (st.error) throw st.error;
  if (gs.error) throw gs.error;
  return { stores: st.data || [], groups: gs.data || [] };
}
// A shop's rota: brought back if it had one, otherwise made (named after the shop).
async function shopRota(c: Ctx, store: { id: string; name: string; sort: number }) {
  const now = new Date().toISOString();
  const { data: had } = await db.from("rota_groups").select("id").eq("store_id", store.id).eq("kind", "shop").order("sort").limit(1);
  if (had && had.length) {
    const { error } = await db.from("rota_groups").update({ active: true, updated_at: now }).eq("id", had[0].id);
    if (error) throw error;
    return;
  }
  const { data: same } = await db.from("rota_groups").select("id").ilike("name", escLike(store.name)).eq("active", true);
  const { data, error } = await db.from("rota_groups").insert({
    name: same && same.length ? `${store.name} shop` : store.name, kind: "shop", store_id: store.id, rota_mode: "shifts",
    member_ids: [], include_ids: [], exclude_ids: [], sort: store.sort, active: true,
  }).select("id").single();
  if (error) throw error;
  await audit(c.actor, "shop rota added", "rota_groups", data.id, ["name", "store_id"]);
}
async function shopRotaOff(store_id: string) {
  const { error } = await db.from("rota_groups").update({ active: false, updated_at: new Date().toISOString() }).eq("store_id", store_id).eq("kind", "shop");
  if (error) throw error;
}
// Everyone based at (or also working at) a place, for renaming and archiving.
async function peopleAt(name: string) {
  const emps = await pages(() => db.from("employees").select("id,full_name,location,additional_locations,active,role_status").order("id"));
  return emps.filter((e: any) => e.location === name || (e.additional_locations || []).includes(name));
}

async function saveStore(c: Ctx, body: any) {
  const id = body.id ? String(body.id) : null;
  if (id && !UUID.test(id)) throw new Http(400, "Bad place.");
  const { data: all, error: e0 } = await db.from("staff_stores").select(STORE_COLS).order("sort");
  if (e0) throw e0;
  const cur: any = id ? (all || []).find((x: any) => x.id === id) : null;
  if (id && !cur) throw new Http(404, "That place doesn't exist.");
  const set = await settings(c);
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { updated_at: now };
  if (!id || body.name !== undefined) {
    const name = placeName(body.name);
    const clash: any = (all || []).find((x: any) => x.id !== id && x.name.toLowerCase() === name.toLowerCase());
    if (clash) throw new Http(409, clash.active === false ? `${clash.name} is archived. Restore it instead of adding it again.` : `There's already a place called ${clash.name}.`);
    if (!cur || cur.name !== name) {
      const { data: team } = await db.from("rota_groups").select("id,store_id,kind").ilike("name", escLike(name)).eq("active", true);
      if ((team || []).some((g: any) => !(g.kind === "shop" && g.store_id === id))) throw new Http(409, `There's already a team called ${name}. Pick another name, or rename the team first.`);
    }
    patch.name = name;
  }
  if (!id || body.kind != null) {
    const kind = String(body.kind || "store");
    if (!KINDS.includes(kind)) throw new Http(400, "Unknown kind of place.");
    patch.kind = kind;
  }
  const num = (v: unknown) => (v === "" || v == null ? null : Number(v));
  if (!id || body.lat !== undefined || body.lng !== undefined) {
    const lat = num(body.lat), lng = num(body.lng);
    if ((lat == null) !== (lng == null)) throw new Http(400, "Enter both latitude and longitude, or neither.");
    if (lat != null && !(lat >= 49 && lat <= 61)) throw new Http(400, "Latitude should be a UK value, between 49 and 61.");
    if (lng != null && !(lng >= -9 && lng <= 2)) throw new Http(400, "Longitude should be a UK value, between -9 and 2.");
    patch.lat = lat; patch.lng = lng;
  }
  if (!id || body.radius_m !== undefined) {
    const radius = body.radius_m === "" || body.radius_m == null ? (cur ? cur.radius_m : set.clock.default_radius_m) : Number(body.radius_m);
    if (!(radius >= 25 && radius <= 2000)) throw new Http(400, "Radius must be 25 to 2000 metres.");
    patch.radius_m = Math.round(radius);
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
  if (body.square_location_id !== undefined) {
    const sq = String(body.square_location_id || "").trim().toUpperCase();
    if (sq && !/^[A-Z0-9]{6,32}$/.test(sq)) throw new Http(400, "A Square location id is letters and numbers, like L1A2B3C4D5E6F.");
    patch.square_location_id = sq || null;
  }
  if (!id) {
    const sort = Math.max(0, ...(all || []).map((x: any) => Number(x.sort) || 0)) + 1;
    const { data, error } = await db.from("staff_stores").insert({ ...patch, sort, active: true }).select("id,name,sort,kind").single();
    if (error) throw error;
    await audit(c.actor, "place added", "staff_stores", data.id, Object.keys(patch).filter((k) => k !== "updated_at"));
    if (data.kind === "store") await shopRota(c, data);
    return placesOut();
  }
  const { error } = await db.from("staff_stores").update(patch).eq("id", id);
  if (error) throw error;
  await audit(c.actor, "place saved", "staff_stores", id, Object.keys(patch).filter((k) => k !== "updated_at"));
  // A new name everywhere the old one was: people's profiles and the shop's rota.
  if (patch.name && patch.name !== cur.name) {
    const was = cur.name, to = String(patch.name), moved = await peopleAt(was);
    for (const e of moved) {
      const up: Record<string, unknown> = { updated_by: c.actor, updated_at: now };
      if (e.location === was) up.location = to;
      if ((e.additional_locations || []).includes(was)) up.additional_locations = e.additional_locations.map((x: string) => (x === was ? to : x));
      const { error: ue } = await db.from("employees").update(up).eq("id", e.id);
      if (ue) throw ue;
    }
    if (moved.length) await db.from("employee_changes").insert(moved.map((e: any) => ({
      employee_id: e.id, changed_by: c.actor, action: "place renamed",
      fields: [e.location === was ? "location" : "", (e.additional_locations || []).includes(was) ? "additional_locations" : ""].filter(Boolean),
    })));
    await db.from("rota_groups").update({ name: to, updated_at: now }).eq("store_id", id).eq("kind", "shop").eq("name", was);
  }
  // Turned into a shop, or no longer one.
  if (patch.kind && patch.kind !== cur.kind && cur.active !== false) {
    if (patch.kind === "store") await shopRota(c, { id, name: String(patch.name || cur.name), sort: cur.sort });
    else if (cur.kind === "store") await shopRotaOff(id);
  }
  return placesOut();
}

// Archive (or bring back) a place. Not while anyone current is based there or a team works from it.
async function storeArchive(c: Ctx, body: any) {
  const id = String(body.id || "");
  if (!UUID.test(id)) throw new Http(400, "Bad place.");
  const { data: st } = await db.from("staff_stores").select("id,name,kind,sort,active").eq("id", id).maybeSingle();
  if (!st) throw new Http(404, "That place doesn't exist.");
  const on = !!body.active;
  if (!on) {
    const here = (await peopleAt(st.name)).filter((e: any) => L.live(e));
    if (here.length) throw new Http(409, `${here.length === 1 ? "1 person works" : here.length + " people work"} at ${st.name}. Move ${here.length === 1 ? "them" : "everyone"} to another place on their profile first.`);
    const { data: teams } = await db.from("rota_groups").select("name").eq("store_id", id).eq("kind", "team").eq("active", true);
    if (teams && teams.length) throw new Http(409, `${teams.map((t: any) => t.name).join(" and ")} ${teams.length === 1 ? "is" : "are"} based at ${st.name}. Change that in Teams and rotas first.`);
  }
  const { error } = await db.from("staff_stores").update({ active: on, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
  if (st.kind === "store") { if (on) await shopRota(c, st); else await shopRotaOff(id); }
  await audit(c.actor, on ? "place restored" : "place archived", "staff_stores", id, ["active"]);
  return placesOut();
}

// The order places are listed in (shops' rotas follow it).
async function storeOrder(c: Ctx, body: any) {
  const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).map(String))] as string[];
  const { data: all } = await db.from("staff_stores").select("id");
  if (ids.some((x) => !UUID.test(x)) || ids.length !== (all || []).length || (all || []).some((x: any) => !ids.includes(x.id))) throw new Http(400, "Send every place, in order.");
  for (let i = 0; i < ids.length; i++) {
    const { error } = await db.from("staff_stores").update({ sort: i + 1 }).eq("id", ids[i]);
    if (error) throw error;
    await db.from("rota_groups").update({ sort: i + 1 }).eq("store_id", ids[i]).eq("kind", "shop");
  }
  await audit(c.actor, "places reordered", "staff_stores", null, ["sort"]);
  return placesOut();
}

/* ---------- rota (phase 2) ----------
 * A rota belongs to a group: a shop (people based at that location) or a head-office team
 * (a fixed member list). The page is the Rota Builder; it saves a whole period at a time.
 * The admin edits every rota and managers the ones they look after; HR reads them all; everyone
 * else sees the published rotas they're on. */
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/i;
const SHIFT_COLS = "id,group_id,store_id,employee_id,shift_date,start_time,end_time,break_minutes,note,updated_at";
const GROUP_COLS = "id,name,kind,store_id,member_ids,sort,rota_mode,include_ids,exclude_ids,active";
const PERIOD_COLS = "id,group_id,start_date,end_date,status,published_at,published_by,saved_at";

function isoDate(d: Date) { return d.toISOString().slice(0, 10); }

/** A shift only counts for clocking in, lateness, Today and timesheets once its rota is published:
 *  staff can't see a draft, so they can't be late for it or missing from it. */
async function onPublished<T extends { group_id: string | null; shift_date: string }>(shifts: T[]): Promise<T[]> {
  if (!shifts.length) return shifts;
  let from = shifts[0].shift_date, to = from;
  for (const x of shifts) { if (x.shift_date < from) from = x.shift_date; if (x.shift_date > to) to = x.shift_date; }
  const pubs = await pages(() => db.from("rota_group_periods").select("id,group_id,start_date,end_date").eq("status", "published").lte("start_date", to).gte("end_date", from).order("id"));
  return shifts.filter((x) => pubs.some((p: any) => p.group_id === x.group_id && p.start_date <= x.shift_date && p.end_date >= x.shift_date));
}

/* ---------- office teams: set hours ----------
 * Shops build a rota each month and publish it. Every other team (rota_mode "days" or "none", from before) is an
 * office team: each person has set hours a week (staff_work_settings.hours) and the rota only holds changes for a
 * day (rota_changes: other hours, or off), saved straight away. Nothing to build or publish, so their days count
 * for clocking in, Today, timesheets and payroll as soon as they're set. Someone whose hours aren't set yet has
 * no planned days (the rota shows their usual days, marked as not set). */
const isOffice = (g: any) => !!g && g.rota_mode !== "shifts";
const CHANGE_COLS = "id,employee_id,day,group_id,start_time,end_time,break_minutes,note,updated_at,updated_by";
async function groupModes(c: Ctx) {
  if (c._modes) return c._modes;
  const { data, error } = await db.from("rota_groups").select("id,rota_mode");
  if (error) throw error;
  return c._modes = new Map<string, string>((data || []).map((g: any) => [g.id, g.rota_mode]));
}
// Each office person once, on their first office team (in the rotas' order).
async function officeHomes(c: Ctx, ids?: string[] | null) {
  const o = await org(c), home = new Map<string, any>();
  for (const g of o.groups) if (isOffice(g)) for (const id of o.members.get(g.id) || []) if (!home.has(id) && (!ids || ids.includes(id))) home.set(id, g);
  return home;
}
// Office teams' days between two dates, shaped like rota_shifts rows (office: true; change: made on the rota).
// shop: the shop shifts already found, as a day on a shop's rota replaces someone's set hours.
async function officePlan(c: Ctx, from: string, to: string, ids?: string[] | null, shop: any[] = []) {
  const home = await officeHomes(c, ids);
  if (!home.size) return [];
  const o = await org(c), people = [...home.keys()];
  const [work, ch, bh] = await Promise.all([
    db.from("staff_work_settings").select("employee_id,hours").in("employee_id", people),
    pages(() => db.from("rota_changes").select(CHANGE_COLS).in("employee_id", people).gte("day", from).lte("day", to).order("id")),
    db.from("staff_bank_holidays").select("date").gte("date", from).lte("date", to),
  ]);
  if (work.error) throw work.error;
  if (bh.error) throw bh.error;
  const weeks = new Map<string, any>((work.data || []).map((w: any) => [w.employee_id, w.hours]));
  const bank = new Set<string>((bh.data || []).map((b: any) => b.date));
  const placeId = new Map<string, string>();
  for (const [sid, name] of o.storeName) placeId.set(name, sid);
  const out: any[] = [];
  for (const [id, g] of home) {
    const changes = new Map<string, L.Change>(ch.filter((x: any) => x.employee_id === id).map((x: any) => [x.day, x]));
    const busy = new Set<string>(shop.filter((x: any) => x.employee_id === id).map((x: any) => x.shift_date));
    const e = o.byId.get(id), store_id = (e && e.location && placeId.get(e.location)) || g.store_id || null;
    for (const d of L.officeDays(from, to, weeks.get(id) ?? null, changes, bank, busy)) out.push({
      id: d.id, group_id: g.id, store_id, employee_id: id, shift_date: d.date, start_time: d.start, end_time: d.end,
      break_minutes: d.brk, note: d.note, office: true, change: d.change,
    });
  }
  return out;
}
// Everyone's planned days between two dates: shop rotas (published ones, unless drafts) and office teams'
// set hours with their changes. ids: only these people.
async function planned(c: Ctx, from: string, to: string, ids?: string[] | null, drafts = false) {
  if (ids && !ids.length) return [];
  const modes = await groupModes(c);
  const rows = await pages(() => {
    let q = db.from("rota_shifts").select(SHIFT_COLS).gte("shift_date", from).lte("shift_date", to);
    if (ids) q = q.in("employee_id", ids);
    return q.order("shift_date").order("id");
  });
  // an office team's old "days" rota (from before set hours) isn't used any more
  const shopRows = rows.filter((x: any) => !(x.group_id && modes.has(x.group_id) && modes.get(x.group_id) !== "shifts"));
  const pub = await onPublished(shopRows);
  // cover wins: a published shift at another shop takes the place of an overlapping one at their own shop
  let shop = drafts ? shopRows : pub;
  if (pub.length > 1) {
    const o = await org(c), homeByPlace = new Map<string, string>();
    for (const g of o.groups) if (g.kind === "shop" && g.store_id && g.rota_mode === "shifts") homeByPlace.set(o.storeName.get(g.store_id) || "", g.id);
    const gone = L.coveredOver(pub, (id) => homeByPlace.get(o.byId.get(id)?.location || ""));
    if (gone.size) shop = shop.filter((x: any) => !gone.has(x.id));
  }
  return [...shop, ...await officePlan(c, from, to, ids, shop)];
}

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
async function rotaAccess(c: Ctx, gid: string): Promise<"edit" | "read" | "published"> {
  if (c.rank >= RANK.admin || (c.rank >= RANK.manager && c.group_ids.includes(gid))) return "edit";
  if (c.rank >= RANK.hr) return "read";
  if ((await scope(c)).member.has(gid)) return "published";
  throw new Http(403, "That rota isn't one of yours.");
}
async function mustEditRota(c: Ctx, gid: string) {
  if ((await rotaAccess(c, gid)) !== "edit") throw new Http(403, "You can look at this rota but not change it.");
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

async function rotaGet(c: Ctx, body: any) {
  const g = await groupOf(String(body.group_id || ""));
  const access = await rotaAccess(c, g.id);
  if (isOffice(g)) return officeRota(c, g, access, String(body.month || ""));
  const period = await periodFor(g.id, String(body.month || ""));
  if (access === "published" && period.status !== "published") {
    return { group: g, period, shifts: [], setup: null, holidays: [], sickness: [], requests: [], access, hidden: true };
  }
  const set = await settings(c);
  const [shifts, setup, off, requests] = await Promise.all([
    db.from("rota_shifts").select(SHIFT_COLS).eq("group_id", g.id).gte("shift_date", period.start_date).lte("shift_date", period.end_date).order("shift_date").limit(5000),
    db.from("rota_groups").select("setup").eq("id", g.id).single(),
    timeOff(period.start_date, period.end_date),
    access === "published" ? Promise.resolve([]) : pendingIn(period.start_date, period.end_date, c),
  ]);
  if (shifts.error) throw shifts.error;
  // this rota's people working at another shop in the period (published rotas only): their own rota shows it as cover
  const o = await org(c), memIds = o.members.get(g.id) || [], modes = await groupModes(c);
  const here = g.store_id ? o.storeName.get(g.store_id) || "" : "";
  const onRota = new Set<string>([...memIds, ...(shifts.data || []).map((x: any) => x.employee_id as string)]);
  const other = !onRota.size ? [] : (await pages(() => db.from("rota_shifts").select(SHIFT_COLS).in("employee_id", [...onRota]).neq("group_id", g.id)
    .gte("shift_date", period.start_date).lte("shift_date", period.end_date).order("shift_date").order("id")))
    .filter((x: any) => x.group_id && modes.get(x.group_id) === "shifts").map((x: any) => ({ ...x, note: null }));
  const out = new Set<string>((await onPublished(other)).map((x: any) => x.id as string));
  const elsewhere = other.filter((x: any) => out.has(x.id) && memIds.includes(x.employee_id));
  if (access === "published") {
    // Staff see who's on and who's on holiday on their own rota: no sickness, requests or kinds of leave.
    const mem = new Set(memIds);
    const st = setup.data?.setup ? { ...setup.data.setup } : null;
    if (st) delete st.requests;
    return {
      group: g, period, shifts: shifts.data || [], elsewhere, setup: st, sickness: [], requests: [], access,
      holidays: off.holidays.filter((h: any) => mem.has(h.employee_id)).map((h: any) => ({ ...h, type: leaveOf(set, h.type).allowance ? "holiday" : "day_off" })),
    };
  }
  // For whoever builds this rota: the people on it who are based at another shop (it's one of their extra places,
  // or they're covering) and where else they are already down in the period, other shops' drafts included, so the
  // days they're free can be seen. other_periods says which of those shops' rotas are made and which are out.
  const visiting = new Set([...onRota].filter((id) => { const e = o.byId.get(id); return !!e && e.location !== here; }));
  const around = other.filter((x: any) => visiting.has(x.employee_id)).map((x: any) => ({ ...x, draft: !out.has(x.id) }));
  let other_periods: any[] = [];
  if (visiting.size) {
    const { data, error } = await db.from("rota_group_periods").select("group_id,start_date,end_date,status").neq("group_id", g.id)
      .lte("start_date", period.end_date).gte("end_date", period.start_date).limit(500);
    if (error) throw error;
    other_periods = (data || []).filter((p: any) => modes.get(p.group_id) === "shifts");
  }
  // time off: only for the people on this rota
  const mine = (x: any) => onRota.has(x.employee_id);
  return {
    group: g, period, shifts: shifts.data || [], elsewhere, around, other_periods, setup: setup.data?.setup || null,
    holidays: off.holidays.filter(mine), sickness: off.sickness.filter(mine), requests, access,
  };
}

// An office team's month: everyone's days (set hours with changes), their set hours, the team's hours and
// time off. Always visible to the team: there's nothing to publish.
async function officeRota(c: Ctx, g: any, access: string, month: string) {
  const ms = monthStart(month), nms = monthStart(nextMonth(month));
  const period = { id: null, group_id: g.id, start_date: firstMondayOnOrAfter(ms), end_date: addDays(firstMondayOnOrAfter(nms), -1), status: "set", published_at: null, published_by: null, saved_at: null };
  const mem = (await org(c)).members.get(g.id) || [];
  const set = await settings(c);
  const [plan, work, ch, setup, off, requests] = await Promise.all([
    planned(c, period.start_date, period.end_date, mem),
    mem.length ? db.from("staff_work_settings").select("employee_id,usual_days,hours").in("employee_id", mem) : Promise.resolve({ data: [], error: null }),
    mem.length ? pages(() => db.from("rota_changes").select(CHANGE_COLS).in("employee_id", mem).gte("day", period.start_date).lte("day", period.end_date).order("id")) : Promise.resolve([]),
    db.from("rota_groups").select("setup").eq("id", g.id).single(),
    timeOff(period.start_date, period.end_date),
    access === "published" ? Promise.resolve([]) : pendingIn(period.start_date, period.end_date, c),
  ]);
  if ((work as any).error) throw (work as any).error;
  const team_day = { ...L.TEAM_DAY, ...((setup.data && setup.data.setup && setup.data.setup.day) || {}) };
  const out = { group: g, period, office: true, team_day, work: (work as any).data || [], access };
  if (access === "published") {
    // Staff see who's in and who's on holiday on their own team: no sickness, requests, notes or kinds of leave.
    const ids = new Set(mem);
    return {
      ...out, shifts: plan.map((x: any) => ({ ...x, note: null })), changes: (ch as any[]).map((x: any) => ({ ...x, note: null })), sickness: [], requests: [],
      holidays: off.holidays.filter((h: any) => ids.has(h.employee_id)).map((h: any) => ({ ...h, type: leaveOf(set, h.type).allowance ? "holiday" : "day_off" })),
    };
  }
  return { ...out, shifts: plan, changes: ch, ...off, requests };
}

// Someone's set hours (office teams). null: back to not set; {}: no set hours. Their usual days follow.
async function hoursSave(c: Ctx, body: any) {
  const id = String(body.employee_id || "");
  await personExists(id);
  await mustManage(c, id);
  let week: L.Week | null;
  try { week = L.cleanWeek(body.hours); } catch { throw new Http(400, "Check the hours: each day needs a start, a later finish and a break that leaves some time to work."); }
  const row: Record<string, unknown> = { employee_id: id, hours: week, updated_at: new Date().toISOString(), updated_by: c.actor };
  if (week && Object.keys(week).length) row.usual_days = Object.keys(week).map(Number).sort();
  const { error } = await db.from("staff_work_settings").upsert(row);
  if (error) throw error;
  await audit(c.actor, "set hours", "staff_work_settings", id, ["hours"]);
  const { data } = await db.from("staff_work_settings").select("employee_id,days_per_week,usual_days,hours").eq("employee_id", id).maybeSingle();
  return { work: data };
}

// Give everyone on an office team whose hours aren't set yet the team's hours, on their usual days.
async function hoursFill(c: Ctx, body: any) {
  const g = await groupOf(String(body.group_id || ""));
  if (!isOffice(g)) throw new Http(400, "Shops don't have set hours.");
  await mustEditRota(c, g.id);
  const mem = (await org(c)).members.get(g.id) || [];
  if (!mem.length) return { filled: 0 };
  const [{ data: work, error }, { data: st }] = await Promise.all([
    db.from("staff_work_settings").select("employee_id,usual_days,hours").in("employee_id", mem),
    db.from("rota_groups").select("setup").eq("id", g.id).single(),
  ]);
  if (error) throw error;
  const day = { ...L.TEAM_DAY, ...((st && st.setup && st.setup.day) || {}) };
  const now = new Date().toISOString();
  const rows = mem.filter((id) => { const w = (work || []).find((x: any) => x.employee_id === id); return !w || w.hours == null; }).map((id) => {
    const w = (work || []).find((x: any) => x.employee_id === id), hours = L.teamWeek(day, w && w.usual_days);
    return { employee_id: id, hours, usual_days: Object.keys(hours).map(Number).sort(), updated_at: now, updated_by: c.actor };
  });
  if (rows.length) {
    const { error: e2 } = await db.from("staff_work_settings").upsert(rows);
    if (e2) throw e2;
    await audit(c.actor, "set hours from the team", "rota_groups", g.id, [`${rows.length} people`]);
  }
  return { filled: rows.length };
}

// Change one day on an office team's rota: other hours, off, or back to their set hours (clear).
async function rotaChange(c: Ctx, body: any) {
  const g = await groupOf(String(body.group_id || ""));
  if (!isOffice(g)) throw new Http(400, "A shop's rota is changed in the Builder or Planner.");
  await mustEditRota(c, g.id);
  const id = String(body.employee_id || ""), day = String(body.day || "");
  if (!UUID.test(id) || !DATE.test(day)) throw new Http(400, "Pick a day.");
  if (!((await org(c)).members.get(g.id) || []).includes(id)) throw new Http(400, "They're not on this team.");
  let what = "back to their usual hours";
  if (body.clear) {
    const { error } = await db.from("rota_changes").delete().eq("employee_id", id).eq("day", day);
    if (error) throw error;
  } else {
    let start_time: string | null = null, end_time: string | null = null, break_minutes: number | null = null;
    if (!body.off) {
      start_time = time(body.start_time); end_time = time(body.end_time);
      if (end_time <= start_time) throw new Http(400, "The day must finish after it starts.");
      const b = body.break_minutes === "" || body.break_minutes == null ? 0 : Number(body.break_minutes);
      if (!Number.isInteger(b) || b < 0 || b > 240) throw new Http(400, "Break must be 0 to 240 minutes.");
      if (L.hm2min(end_time) - L.hm2min(start_time) - b <= 0) throw new Http(400, "That break is longer than the day.");
      break_minutes = b;
      what = `${start_time} to ${end_time}`;
    } else what = "off";
    const note = body.note ? String(body.note).trim().slice(0, 200) || null : null;
    const { error } = await db.from("rota_changes").upsert({ employee_id: id, day, group_id: g.id, start_time, end_time, break_minutes, note, updated_at: new Date().toISOString(), updated_by: c.actor }, { onConflict: "employee_id,day" });
    if (error) throw error;
  }
  await audit(c.actor, "rota day changed", "rota_changes", id, [day, what]);
  if (id !== c.employee_id) await notify([id], { kind: "rota", title: `Your ${niceDay(day)}: ${what}`.slice(0, 120), body: `Changed on the ${g.name} rota.`, link: `rota?group=${g.id}&month=${day.slice(0, 7)}` });
  return { ok: true };
}

// Save the whole period: replaces this rota's shifts between the dates (and the old dates if they moved).
async function rotaSave(c: Ctx, body: any) {
  const g = await groupOf(String(body.group_id || ""));
  if (isOffice(g)) throw new Http(400, "This team works set hours: change a day on its rota instead.");
  await mustEditRota(c, g.id);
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
      note: x.note ? String(x.note).trim().slice(0, 200) : null, updated_by: c.actor,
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
  if (body.setup !== undefined) await setupSave(c, { group_id: g.id, setup: body.setup }, true);
  await audit(c.actor, "rota saved", "rota_groups", g.id, [`${rows.length} shifts`, `${start_date} to ${end_date}`]);
  return { period: res.data, saved: rows.length };
}

async function setupSave(c: Ctx, body: any, quiet = false) {
  const g = await groupOf(String(body.group_id || ""));
  await mustEditRota(c, g.id);
  const setup = body.setup ?? null;
  if (setup !== null && (typeof setup !== "object" || JSON.stringify(setup).length > 200000)) throw new Http(400, "That setup is too big.");
  const { error } = await db.from("rota_groups").update({ setup, updated_at: new Date().toISOString() }).eq("id", g.id);
  if (error) throw error;
  if (!quiet) await audit(c.actor, "rota setup", "rota_groups", g.id, ["setup"]);
  return { ok: true };
}

async function rotaPublish(c: Ctx, body: any) {
  const id = String(body.period_id || "");
  if (!UUID.test(id)) throw new Http(400, "Save the rota before publishing it.");
  const { data: per } = await db.from("rota_group_periods").select(PERIOD_COLS).eq("id", id).maybeSingle();
  if (!per) throw new Http(404, "That rota doesn't exist any more.");
  await mustEditRota(c, per.group_id);
  const pub = !!body.publish;
  const { data, error } = await db.from("rota_group_periods").update({
    status: pub ? "published" : "draft", published_at: pub ? new Date().toISOString() : null, published_by: pub ? c.actor : null,
  }).eq("id", id).select(PERIOD_COLS).single();
  if (error) throw error;
  await audit(c.actor, pub ? "rota published" : "rota unpublished", "rota_group_periods", id, ["status"]);
  if (pub && per.status !== "published") {
    // Tell everyone on it (who has a login) when their first shift is.
    const g = await groupOf(per.group_id);
    const ids = (await org(c)).members.get(g.id) || [];
    const { data: sh } = await db.from("rota_shifts").select("employee_id,shift_date,start_time").eq("group_id", g.id)
      .gte("shift_date", data.start_date).lte("shift_date", data.end_date).order("shift_date").order("start_time").limit(3000);
    const firstOf = new Map<string, any>();
    for (const x of sh || []) if (!firstOf.has(x.employee_id)) firstOf.set(x.employee_id, x);
    const month = MONTHS[Number(data.start_date.slice(5, 7)) - 1 + (Number(data.start_date.slice(8)) > 20 ? 1 : 0)] || "";
    for (const pid of ids) {
      const f = firstOf.get(pid);
      await notify([pid], {
        kind: "rota", title: `${g.name}: the ${month ? month + " " : ""}rota is out`.slice(0, 120),
        body: f ? `Your first shift is ${niceDay(f.shift_date)} at ${String(f.start_time).slice(0, 5)}.` : g.rota_mode === "none" ? "" : "You're not on it this time.",
        link: `rota?group=${g.id}&month=${data.start_date.slice(0, 7)}`,
      });
    }
  }
  return { period: data };
}
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December", "January"];
const DAY3 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function niceDay(s: string) { const d = new Date(s + "T00:00:00Z"); return `${DAY3[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)}`; }
function niceRange(a: string, b: string) { return a === b ? niceDay(a) : `${niceDay(a)} to ${niceDay(b)}`; }

/* ---------- holidays and sickness (phase 3) ----------
 * People ask from My page (requested) and a manager approves or declines; managers and HR can also
 * enter time off directly (approved). Sickness keeps dates only (no medical details). Allowances are days a year. */
const HOL_COLS = "id,employee_id,start_date,end_date,days,status,type,leave_key";
const SICK_COLS = "id,employee_id,start_date,end_date,fit_note,rtw_done";
const REQ_COLS = HOL_COLS + ",note,requested_at,decided_at,decided_by,decision_note,source";
// Kinds of time off come from Admin (the preset is the eight from the managers' manual). A kind that's been
// hidden can't be chosen for new time off, but bookings that already use it keep it.
async function kindFor(c: Ctx, v: unknown, was: string | null = null) {
  const key = String(v || "holiday"), t = (await settings(c)).leave.find((x) => x.key === key);
  if (!t) throw new Http(400, "Unknown kind of time off.");
  if (!t.on && key !== was) throw new Http(400, `${t.label} isn't offered any more. Choose another kind.`);
  return key;
}
const ME_COLS = "id,full_name,preferred_name,pronouns,job_title,location,additional_locations,line_manager_ids,photo_path,work_email,start_date,working_pattern,active," +
  "personal_mobile,personal_email,emergency_contact_name,emergency_contact_relationship,emergency_contact_number";

function todayIso() { return L.london(Date.now()).date; }
function weekdays(a: string, b: string) { return L.weekdays(a, b); }
// Holiday days used in a year: each booking's days, split by how many of its weekdays fall in the year.
// Only the kinds that come out of the allowance count (just Holiday, unless Admin says otherwise).
function usedInYear(list: any[], year: number, set: Settings) {
  return Math.round(daysIn(list.filter((h) => leaveOf(set, L.kindOf(h)).allowance), `${year}-01-01`, `${year}-12-31`) * 10) / 10;
}
// Days of bookings that fall between two dates (split by weekdays, like the allowance).
function daysIn(list: any[], a: string, b: string) {
  return list.reduce((sum, h) => {
    const from = h.start_date < a ? a : h.start_date, to = h.end_date > b ? b : h.end_date;
    if (from > to) return sum;
    const all = weekdays(h.start_date, h.end_date);
    return sum + (all ? Number(h.days || 0) * weekdays(from, to) / all : Number(h.days || 0));
  }, 0);
}

async function pendingCount(c: Ctx) {
  if (c.rank < RANK.manager) return 0;
  const { data } = await db.from("holiday_bookings").select("employee_id").eq("status", "requested").limit(2000);
  let n = 0;
  for (const r of data || []) if ((await leaveAbove(c, r.employee_id)) === "direct") n++;
  return n;
}

// Holiday requests waiting for a decision (the ones this person can decide), with what a manager needs:
// the person's allowance and days already approved that year, and how many days they're already on a rota.
async function pendingIn(from: string | null, to: string | null, c: Ctx) {
  let q = db.from("holiday_bookings").select(REQ_COLS).eq("status", "requested").order("start_date").limit(500);
  if (from) q = q.gte("end_date", from);
  if (to) q = q.lte("start_date", to);
  const { data, error } = await q;
  if (error) throw error;
  const list: any[] = [], set = await settings(c);
  for (const r of kinds(data)) { const v = await leaveAbove(c, r.employee_id); if (v) list.push({ ...r, mine: v === "direct" }); }
  if (!list.length) return [];
  const ids = [...new Set(list.map((r: any) => r.employee_id))];
  const years = [...new Set(list.map((r: any) => Number(r.start_date.slice(0, 4))))];
  const lo = list.reduce((m: string, r: any) => (r.start_date < m ? r.start_date : m), list[0].start_date);
  const hi = list.reduce((m: string, r: any) => (r.end_date > m ? r.end_date : m), list[0].end_date);
  const [al, ap, sh, ov] = await Promise.all([
    db.from("holiday_allowances").select("employee_id,year,days").in("employee_id", ids).in("year", years),
    pages(() => db.from("holiday_bookings").select(HOL_COLS).eq("status", "approved").in("employee_id", ids)
      .lte("start_date", `${Math.max(...years)}-12-31`).gte("end_date", `${Math.min(...years)}-01-01`).order("id")),
    planned(c, lo, hi, ids, true),
    // everyone else off (or asking) on those dates, for the cover checks
    pages(() => db.from("holiday_bookings").select("id,employee_id,start_date,end_date,status,type,leave_key,requested_at")
      .in("status", ["approved", "requested"]).lte("start_date", hi).gte("end_date", lo).order("id")).then(kinds),
  ]);
  if (al.error) throw al.error;
  // other people's requests only count (and show) when they're in this person's line too
  const seeAsk = new Set<string>();
  for (const x of ov) if (x.status === "requested" && !seeAsk.has(x.employee_id) && await leaveAbove(c, x.employee_id)) seeAsk.add(x.employee_id);
  return list.map((r: any) => {
    const y = Number(r.start_date.slice(0, 4));
    const a = (al.data || []).find((x: any) => x.employee_id === r.employee_id && x.year === y);
    const onRota = new Set(sh.filter((x: any) => x.employee_id === r.employee_id && x.shift_date >= r.start_date && x.shift_date <= r.end_date).map((x: any) => x.shift_date));
    return {
      ...r, allowance: a && a.days != null ? Number(a.days) : null,
      used: usedInYear(ap.filter((x: any) => x.employee_id === r.employee_id), y, set), shift_days: onRota.size,
      others: ov.filter((x: any) => x.id !== r.id && x.employee_id !== r.employee_id && x.start_date <= r.end_date && x.end_date >= r.start_date && (x.status !== "requested" || seeAsk.has(x.employee_id))),
    };
  });
}

// Approved holidays and sickness that touch the dates, for showing on rotas.
async function timeOff(from: string, to: string) {
  const [h, s] = await Promise.all([
    pages(() => db.from("holiday_bookings").select(HOL_COLS).eq("status", "approved").lte("start_date", to).gte("end_date", from).order("start_date").order("id")).then(kinds),
    pages(() => db.from("sickness_records").select(SICK_COLS).lte("start_date", to).or(`end_date.is.null,end_date.gte.${from}`).order("start_date").order("id")),
  ]);
  return { holidays: h, sickness: s };
}

async function holidaysGet(c: Ctx, body: any) {
  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 2024 || year > 2100) throw new Http(400, "Bad year.");
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const since = new Date(Date.now() - 45 * 864e5).toISOString();
  const [off, allow, recent, pending, sc] = await Promise.all([
    timeOff(from, to),
    db.from("holiday_allowances").select("employee_id,days,updated_by").eq("year", year),
    db.from("holiday_bookings").select(REQ_COLS).in("status", ["approved", "declined"]).not("requested_at", "is", null)
      .gte("decided_at", since).order("decided_at", { ascending: false }).limit(80),
    pendingIn(addDays(todayIso(), -60), null, c),
    scope(c),
  ]);
  if (allow.error) throw allow.error;
  if (recent.error) throw recent.error;
  const mine = (x: any) => sc.all || sc.people.has(x.employee_id);
  return {
    year, holidays: off.holidays.filter(mine), sickness: off.sickness.filter(mine), allowances: (allow.data || []).filter(mine),
    pending, recent: kinds(recent.data).filter(mine),
  };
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

async function holidaySave(c: Ctx, body: any) {
  const employee_id = String(body.employee_id || "");
  await personExists(employee_id);
  await mustManage(c, employee_id);
  const { start_date, end_date } = dateRange(body);
  const days = Number(body.days);
  if (!(days >= 0 && days <= 366) || Math.round(days * 2) !== days * 2) throw new Http(400, "Days must be a whole or half number.");
  const note = body.note === undefined ? undefined : String(body.note || "").trim().slice(0, 300) || null;
  const id = body.id ? String(body.id) : null;
  if (id && !UUID.test(id)) throw new Http(400, "Bad holiday.");
  let wasKind: string | null = null;
  if (id) {
    const { data: was } = await db.from("holiday_bookings").select("employee_id,type,leave_key").eq("id", id).maybeSingle();
    if (!was) throw new Http(404, "That holiday doesn't exist any more.");
    await mustManage(c, was.employee_id);
    wasKind = L.kindOf(was);
  }
  const kind = await kindFor(c, body.type, wasKind);
  let clash = db.from("holiday_bookings").select("id").eq("employee_id", employee_id).eq("status", "approved")
    .lte("start_date", end_date).gte("end_date", start_date).limit(1);
  if (id) clash = clash.neq("id", id);
  const { data: cl } = await clash;
  if (cl && cl.length) throw new Http(409, "They already have holiday booked on some of those days.");
  const row: Record<string, unknown> = { employee_id, start_date, end_date, days, ...L.storeKind(kind), status: "approved", decided_by: c.actor, decided_at: new Date().toISOString() };
  if (note !== undefined) row.note = note;
  const res = id
    ? await db.from("holiday_bookings").update(row).eq("id", id).select(HOL_COLS).single()
    : await db.from("holiday_bookings").insert({ ...row, created_by: c.actor }).select(HOL_COLS).single();
  if (res.error) throw res.error;
  await audit(c.actor, id ? "holiday changed" : "holiday added", "holiday_bookings", res.data.id, ["start_date", "end_date", "days", "type"]);
  return { holiday: kinds([res.data])[0] };
}

// Withdraw your own request, or (managers) cancel booked time off for someone in your team.
async function holidayCancel(c: Ctx, body: any) {
  const id = String(body.id || "");
  if (!UUID.test(id)) throw new Http(400, "Bad holiday.");
  const { data: h } = await db.from("holiday_bookings").select("employee_id,status").eq("id", id).maybeSingle();
  if (!h) throw new Http(404, "That holiday doesn't exist any more.");
  const own = h.employee_id === c.employee_id && h.status === "requested";
  if (!own) await mustManage(c, h.employee_id);
  const { error } = await db.from("holiday_bookings").update({ status: "cancelled", decided_by: c.actor, decided_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
  await audit(c.actor, own ? "request withdrawn" : "holiday cancelled", "holiday_bookings", id, ["status"]);
  return { ok: true };
}

async function sickSave(c: Ctx, body: any) {
  const employee_id = String(body.employee_id || "");
  await personExists(employee_id);
  await mustManage(c, employee_id);
  const { start_date, end_date } = dateRange(body, true);
  const id = body.id ? String(body.id) : null;
  if (id && !UUID.test(id)) throw new Http(400, "Bad record.");
  if (id) {
    const { data: was } = await db.from("sickness_records").select("employee_id").eq("id", id).maybeSingle();
    if (!was) throw new Http(404, "That record doesn't exist any more.");
    await mustManage(c, was.employee_id);
  }
  const row: Record<string, unknown> = { employee_id, start_date, end_date, fit_note: !!body.fit_note };
  if (body.rtw_done !== undefined) row.rtw_done = !!body.rtw_done;
  const res = id
    ? await db.from("sickness_records").update(row).eq("id", id).select(SICK_COLS).single()
    : await db.from("sickness_records").insert({ ...row, created_by: c.actor }).select(SICK_COLS).single();
  if (res.error) throw res.error;
  await audit(c.actor, id ? "sickness changed" : "sickness added", "sickness_records", res.data.id, ["start_date", "end_date", "fit_note", "rtw_done"]);
  return { sickness: res.data };
}

async function sickDelete(c: Ctx, body: any) {
  const id = String(body.id || "");
  if (!UUID.test(id)) throw new Http(400, "Bad record.");
  const { data: was } = await db.from("sickness_records").select("employee_id").eq("id", id).maybeSingle();
  if (!was) throw new Http(404, "That record doesn't exist any more.");
  await mustManage(c, was.employee_id);
  const { error } = await db.from("sickness_records").delete().eq("id", id);
  if (error) throw error;
  await audit(c.actor, "sickness removed", "sickness_records", id, null);
  return { ok: true };
}

async function allowanceSave(c: Ctx, body: any) {
  const employee_id = String(body.employee_id || "");
  await personExists(employee_id);
  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 2024 || year > 2100) throw new Http(400, "Bad year.");
  const days = body.days === "" || body.days == null ? null : Number(body.days);
  if (days != null && !(days >= 0 && days <= 60 && Math.round(days * 2) === days * 2)) throw new Http(400, "Allowance must be 0 to 60 days, in halves.");
  const { error } = await db.from("holiday_allowances").upsert({ employee_id, year, days, basis: "days", updated_by: c.actor, updated_at: new Date().toISOString() }, { onConflict: "employee_id,year" });
  if (error) throw error;
  await audit(c.actor, "allowance set", "holiday_allowances", employee_id, [String(year)]);
  return { ok: true };
}

/* ---------- My page ----------
 * What one person sees about themselves: details, holiday allowance, used and waiting, sick days,
 * and their days on rotas that have been published (drafts stay hidden). Managers and HR open the same
 * summary for people in their team. */
async function meGet(c: Ctx, body: any) {
  const id = String(body.employee_id || c.employee_id || "");
  if (!UUID.test(id)) throw new Http(400, "Choose a person.");
  if (!(await canSee(c, id))) throw new Http(403, "That's someone else's page.");
  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 2024 || year > 2100) throw new Http(400, "Bad year.");
  const from = String(body.from || ""), to = String(body.to || "");
  if (!DATE.test(from) || !DATE.test(to) || to < from || (Date.parse(to) - Date.parse(from)) / 864e5 > 62) throw new Http(400, "Bad dates.");
  const { data: e, error } = await db.from("employees").select(ME_COLS).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!e) throw new Http(404, "That person isn't in the directory.");
  const lo = `${year}-01-01` < from ? `${year}-01-01` : from, hi = `${year}-12-31` > to ? `${year}-12-31` : to;
  // Others on the same rotas: dates only for "others off then"; names of the ones on holiday soon.
  const o = await org(c), t = todayIso();
  const peers = [...new Set(o.groups.filter((g) => (o.members.get(g.id) || []).includes(id)).flatMap((g) => o.members.get(g.id) || []))].filter((x) => x !== id).slice(0, 120);
  const peersOff = peers.length
    ? await db.from("holiday_bookings").select("employee_id,start_date,end_date,status,type,leave_key").in("employee_id", peers).in("status", ["approved", "requested"])
      .gte("end_date", t).lte("start_date", addDays(t, 400)).order("start_date").limit(500)
    : { data: [], error: null };
  if (peersOff.error) throw peersOff.error;
  kinds(peersOff.data);
  const set = await settings(c);
  const [hol, sick, al, visible, pubs, offs] = await Promise.all([
    db.from("holiday_bookings").select(REQ_COLS).eq("employee_id", id).neq("status", "cancelled").lte("start_date", hi).gte("end_date", lo).order("start_date").limit(500),
    db.from("sickness_records").select(SICK_COLS).eq("employee_id", id).lte("start_date", hi).or(`end_date.is.null,end_date.gte.${lo}`).order("start_date").limit(500),
    db.from("holiday_allowances").select("days").eq("employee_id", id).eq("year", year).maybeSingle(),
    planned(c, from, to, [id]),
    db.from("rota_group_periods").select("group_id,start_date,end_date").eq("status", "published").lte("start_date", to).gte("end_date", from).limit(500),
    db.from("rota_changes").select("day").eq("employee_id", id).is("start_time", null).gte("day", from).lte("day", to).limit(100),
  ]);
  for (const r of [hol, sick, al, pubs, offs]) if (r.error) throw r.error;
  const published = pubs.data || [];
  const self = id === c.employee_id || c.rank >= RANK.hr;
  const [emp] = await signPhotos([self ? e : pick(e, TEAM_FULL.filter((k) => k !== "seniority" && k !== "skills"))]);
  const soon = addDays(t, 56);
  return {
    employee: emp, year, allowance: al.data && al.data.days != null ? Number(al.data.days) : null,
    holidays: kinds(hol.data), sickness: sick.data || [], shifts: visible, published,
    // days an office team's rota marks them off (a changed day, not time off)
    off_days: (offs.data || []).map((x: any) => x.day),
    peers_off: (peersOff.data || []).map((x: any) => ({ start_date: x.start_date, end_date: x.end_date, status: x.status, type: x.type })),
    team_off: (peersOff.data || []).filter((x: any) => x.status === "approved" && x.start_date <= soon)
      .map((x: any) => ({ employee_id: x.employee_id, start_date: x.start_date, end_date: x.end_date, holiday: leaveOf(set, x.type).allowance })),
  };
}

// A holiday request: waits for a manager in Time off and on the rota, and they're told.
async function holidayRequest(c: Ctx, body: any) {
  const employee_id: string = String(body.employee_id || c.employee_id || "");
  await personExists(employee_id);
  if (employee_id !== c.employee_id && c.via === "account") throw new Http(403, "You can only ask for your own time off.");
  const { start_date, end_date } = dateRange(body);
  if (start_date < todayIso()) throw new Http(400, "Holiday requests start from today onwards.");
  const kind = await kindFor(c, body.type), kt = leaveOf(await settings(c), kind);
  const days = Number(body.days);
  if (!(days > 0 && days <= 366) || Math.round(days * 2) !== days * 2) throw new Http(400, "Ask for at least half a day, in whole or half days.");
  const note = String(body.note || "").trim().slice(0, 300) || null;
  const { data: cl } = await db.from("holiday_bookings").select("id").eq("employee_id", employee_id).in("status", ["approved", "requested"])
    .lte("start_date", end_date).gte("end_date", start_date).limit(1);
  if (cl && cl.length) throw new Http(409, "There's already holiday booked or asked for on some of those days.");
  const preview = c.via !== "account" && employee_id !== (await adminSelf());
  const { data, error } = await db.from("holiday_bookings").insert({
    employee_id, start_date, end_date, days, note, ...L.storeKind(kind), status: "requested", requested_at: new Date().toISOString(),
    created_by: preview ? `${ADMIN_LABEL} (preview)` : c.actor,
  }).select(REQ_COLS).single();
  if (error) throw error;
  await audit(c.actor, "holiday requested", "holiday_bookings", data.id, ["start_date", "end_date", "days"]);
  if (!preview) {
    const who = (await org(c)).byId.get(employee_id);
    await notify(await managersOf(c, employee_id), {
      kind: "request", title: `${who ? displayName(who) : "Someone"} asked for time off`,
      body: `${niceRange(start_date, end_date as string)} · ${days} ${days === 1 ? "day" : "days"}${kind === "holiday" ? "" : " · " + kt.label.toLowerCase()}`, link: "holiday",
    });
  }
  return { holiday: kinds([data])[0] };
}

async function holidayDecide(c: Ctx, body: any) {
  const id = String(body.id || "");
  if (!UUID.test(id)) throw new Http(400, "Bad request.");
  const approve = !!body.approve;
  const note = String(body.note || "").trim().slice(0, 300) || null;
  const { data: h } = await db.from("holiday_bookings").select(HOL_COLS).eq("id", id).maybeSingle();
  if (!h) throw new Http(404, "That request doesn't exist any more.");
  if (!(await leaveAbove(c, h.employee_id))) throw new Http(403, h.employee_id === c.employee_id ? "Someone else needs to do this for you." : "Only the managers above them can decide this.");
  if (h.status !== "requested") throw new Http(409, "That request has already been dealt with.");
  if (approve) {
    const { data: cl } = await db.from("holiday_bookings").select("id").eq("employee_id", h.employee_id).eq("status", "approved").neq("id", id)
      .lte("start_date", h.end_date).gte("end_date", h.start_date).limit(1);
    if (cl && cl.length) throw new Http(409, "They already have holiday booked on some of those days.");
  }
  const { data, error } = await db.from("holiday_bookings").update({
    status: approve ? "approved" : "declined", decided_by: c.actor, decided_at: new Date().toISOString(), decision_note: note,
  }).eq("id", id).eq("status", "requested").select(REQ_COLS).maybeSingle();
  if (error) throw error;
  if (!data) throw new Http(409, "That request has already been dealt with.");
  kinds([data]);
  await audit(c.actor, approve ? "holiday approved" : "holiday declined", "holiday_bookings", id, ["status"]);
  if (c.via !== "view_as") await notify([h.employee_id], {
    kind: "holiday", title: approve ? "Time off approved" : "Time off not approved",
    body: `${niceRange(h.start_date, h.end_date)}${!approve && note ? ` · “${note}”` : ""}`, link: "me",
  });
  return { holiday: data };
}


/* ---------- v2: people (edit the shared directory), teams, policy, calendar ----------
 * The employees table is shared with the current directory, so edits here show there too, and every
 * change is logged in employee_changes the same way. People are never deleted: a leaver is active=false. */
const GRID_COLS = LIST_COLS + ",personal_mobile,personal_email," +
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
// What people can change about themselves. Everything else is HR's.
const SELF_FIELDS = ["preferred_name", "pronouns", "personal_mobile", "personal_email", "emergency_contact_name", "emergency_contact_relationship", "emergency_contact_number"];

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

async function saveFields(c: Ctx, id: string, fields: Record<string, unknown>) {
  const { data: before, error: e0 } = await db.from("employees").select("*").eq("id", id).maybeSingle();
  if (e0) throw e0;
  if (!before) throw new Http(404, "That person isn't in the directory.");
  const changed = Object.keys(fields).filter((k) => JSON.stringify(fields[k] ?? null) !== JSON.stringify((before as any)[k] ?? null));
  if (!changed.length) return;
  const patch: Record<string, unknown> = { updated_by: c.actor, updated_at: new Date().toISOString() };
  for (const k of changed) patch[k] = fields[k];
  const { error } = await db.from("employees").update(patch).eq("id", id);
  if (error) throw error;
  const action = changed.length === 1 && changed[0] === "active" ? (fields.active ? "restored" : "marked as leaver") : "edit";
  await db.from("employee_changes").insert({ employee_id: id, changed_by: c.actor, action, fields: changed });
}

/* ---------- form updates ----------
 * The Zite new-starter form never overwrites an HR field on an existing profile (a database trigger holds it
 * back: supabase/migrations/20261216_form_protected_fields.sql). Each held-back answer is a suggestion here,
 * and every new starter the form adds gets one "check" item. Admin and HR accept or keep each one. */
const FORM_FIELDS = ["full_name", "job_title", "function", "sub_function", "seniority", "location", "additional_locations",
  "line_manager_ids", "start_date", "employment_type", "working_pattern", "work_email", "probation_end_date",
  "last_role_change_date", "role_status", "active"];   // = public.employee_protected_fields()
const FORM_COLS = "id,employee_id,field,form_value,record_value,source,status,created_at";

async function formCount(c: Ctx) {
  if (c.rank < RANK.hr) return 0;
  const { count } = await db.from("employee_form_suggestions").select("id", { count: "exact", head: true }).eq("status", "pending");
  return count || 0;
}

async function formList() {
  const { data, error } = await db.from("employee_form_suggestions").select(FORM_COLS).eq("status", "pending").order("created_at").limit(500);
  if (error) throw error;
  const ids = [...new Set((data || []).map((x: any) => x.employee_id))];
  const { data: emps, error: e2 } = ids.length ? await db.from("employees").select(LIST_COLS).in("id", ids) : { data: [], error: null };
  if (e2) throw e2;
  return { items: data || [], employees: emps || [], fields: FORM_FIELDS };
}

// choice: "accept" (the form's answer goes on the record), "keep" (the record stays), "checked" (a new starter looked at).
async function formDecide(c: Ctx, body: any) {
  const id = String(body.id || ""), choice = String(body.choice || "");
  if (!UUID.test(id)) throw new Http(400, "Bad item.");
  if (!["accept", "keep", "checked"].includes(choice)) throw new Http(400, "Pick accept or keep.");
  const { data: x, error } = await db.from("employee_form_suggestions").select(FORM_COLS).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!x) throw new Http(404, "That form update has gone.");
  if (x.status !== "pending") throw new Http(409, "Someone has already dealt with that one.");
  const starter = x.field === "new_starter";
  if (starter !== (choice === "checked")) throw new Http(400, starter ? "Mark a new starter as checked." : "Pick accept or keep.");
  if (choice === "accept") {
    if (!FORM_FIELDS.includes(x.field)) throw new Http(400, "That field can't be changed from here.");
    const [{ data: stores }, { data: was }] = await Promise.all([
      db.from("staff_stores").select("name"),
      db.from("employees").select("location,additional_locations").eq("id", x.employee_id).maybeSingle(),
    ]);
    if (!was) throw new Http(404, "That person isn't in the directory.");
    const names = [...(stores || []).map((s: any) => s.name), was.location, ...(was.additional_locations || [])].filter(Boolean);
    let fields: Record<string, unknown>;
    if (x.field === "line_manager_ids") {
      const ids = Array.isArray(x.form_value) ? x.form_value.map(String).filter((v: string) => UUID.test(v) && v !== x.employee_id) : [];
      fields = { line_manager_ids: ids };
    } else fields = cleanEmployee({ [x.field]: x.form_value }, names);
    if (!(x.field in fields)) throw new Http(400, "That field can't be changed from here.");
    await saveFields(c, x.employee_id, fields);
  }
  const status = choice === "accept" ? "accepted" : choice === "keep" ? "kept" : "checked";
  const { error: e2 } = await db.from("employee_form_suggestions").update({ status, decided_at: new Date().toISOString(), decided_by: c.actor })
    .eq("id", id).eq("status", "pending");
  if (e2) throw e2;
  await audit(c.actor, `form update ${status}`, "employees", x.employee_id, [x.field]);
  return formList();
}

async function empSave(c: Ctx, body: any) {
  // Open places, plus wherever they already are (a leaver can be at a place that's since been archived).
  const id = body.id ? String(body.id) : "";
  const [{ data: stores }, { data: was }] = await Promise.all([
    db.from("staff_stores").select("name").eq("active", true),
    UUID.test(id) ? db.from("employees").select("location,additional_locations").eq("id", id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const names = [...(stores || []).map((x: any) => x.name), ...(was ? [was.location, ...(was.additional_locations || [])].filter(Boolean) : [])];
  const fields = cleanEmployee(body.employee, names);
  if (id) {
    if (!UUID.test(id)) throw new Http(400, "Bad person.");
    if ((fields.line_manager_ids as string[] | undefined)?.includes(id)) throw new Http(400, "Someone can't be their own line manager.");
    if ("full_name" in fields && !fields.full_name) throw new Http(400, "Full name is required.");
    await saveFields(c, id, fields);
    return getOne(c, id);
  }
  if (!fields.full_name) throw new Http(400, "Full name is required.");
  const { data, error } = await db.from("employees").insert({ active: true, ...fields, updated_by: c.actor }).select("id").single();
  if (error) throw error;
  await db.from("employee_changes").insert({ employee_id: data.id, changed_by: c.actor, action: "added", fields: Object.keys(fields) });
  return getOne(c, data.id);
}

// People change their own preferred name, pronouns, contact details and emergency contact.
async function selfSave(c: Ctx, body: any) {
  const id = mustSelf(c);
  const src = body.employee && typeof body.employee === "object" ? body.employee : {};
  const only: Record<string, unknown> = {};
  for (const k of selfFields(await settings(c))) if (k in src) only[k] = src[k];
  const fields = cleanEmployee(only, []);
  await saveFields(c, id, fields);
  return getOne(c, id);
}

async function photoUrl(id: string, body: any) {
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

async function photoSet(c: Ctx, id: string, body: any) {
  const path = body.path ? String(body.path) : null;
  if (!UUID.test(id)) throw new Http(400, "Bad person.");
  const { data: emp } = await db.from("employees").select("photo_path").eq("id", id).maybeSingle();
  if (!emp) throw new Http(404, "That person isn't in the directory.");
  if (path && (!path.startsWith(`${id}/`) || path.includes(".."))) throw new Http(400, "Bad photo.");
  if (path) {
    const name = path.slice(id.length + 1);
    const { data: files } = await db.storage.from(BUCKET).list(id, { search: name });
    if (!(files || []).some((f: any) => f.name === name)) throw new Http(400, "The photo didn't upload. Try again.");
  }
  const { error } = await db.from("employees").update({ photo_path: path, updated_by: c.actor, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
  if (emp.photo_path && emp.photo_path !== path) await db.storage.from(BUCKET).remove([emp.photo_path]);
  await db.from("employee_changes").insert({ employee_id: id, changed_by: c.actor, action: path ? "photo" : "photo removed", fields: ["photo_path"] });
  return getOne(c, id);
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
async function groupIdList(v: unknown) {
  const ids = [...new Set((Array.isArray(v) ? v : []).map(String))].slice(0, 30);
  if (ids.some((x) => !UUID.test(x))) throw new Http(400, "Bad rota.");
  if (ids.length) {
    const { data } = await db.from("rota_groups").select("id").in("id", ids);
    if ((data || []).length !== ids.length) throw new Http(400, "Some of those rotas don't exist.");
  }
  return ids;
}
// Every rota, archived too, with a "days" team's usual day (from its setup) for the Admin form.
async function groupsAll() {
  const { data, error } = await db.from("rota_groups").select(GROUP_COLS + ",setup").order("sort");
  if (error) throw error;
  return { groups: (data || []).map(({ setup, ...g }: any) => ({ ...g, day: (setup && setup.day) || null })) };
}
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
async function groupSave(c: Ctx, body: any) {
  const id = body.id ? String(body.id) : null;
  const name = String(body.name || "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (!name) throw new Http(400, "Give it a name.");
  const mode = String(body.rota_mode || "");
  if (!["shifts", "days", "none"].includes(mode)) throw new Http(400, "Choose what kind of rota it has.");
  // "days" and "none" are both office teams now (set hours); the page sends "none" for a new one
  const { data: same } = await db.from("rota_groups").select("id").ilike("name", name.replace(/[%_\\]/g, (ch) => "\\" + ch)).eq("active", true);
  if ((same || []).some((x: any) => x.id !== id)) throw new Http(409, "There's already a rota with that name.");
  const now = new Date().toISOString();
  // where a team works from (clock-in falls back to it), and a "days" team's usual day
  let store_id: string | null | undefined;
  if (body.store_id !== undefined) {
    store_id = body.store_id ? String(body.store_id) : null;
    if (store_id) {
      if (!UUID.test(store_id)) throw new Http(400, "Bad place.");
      const { data: st } = await db.from("staff_stores").select("id,active").eq("id", store_id).maybeSingle();
      if (!st || st.active === false) throw new Http(400, "Choose a place that's open.");
    }
  }
  let day: { start: string; end: string; brk: number } | null = null;
  if (body.day && mode !== "shifts") {
    const start = String(body.day.start || ""), end = String(body.day.end || ""), brk = Number(body.day.brk);
    if (!HM.test(start) || !HM.test(end) || end <= start) throw new Http(400, "The team's hours need a start and a later finish, like 09:00 to 17:30.");
    if (!Number.isInteger(brk) || brk < 0 || brk > 180) throw new Http(400, "The break is 0 to 180 minutes.");
    day = { start, end, brk };
  }
  if (id) {
    const g = await groupOf(id);
    const patch: Record<string, unknown> = { name, rota_mode: mode, updated_at: now };
    if (g.kind === "team") {
      patch.member_ids = await uuidList(body.member_ids);
      if (store_id !== undefined) patch.store_id = store_id;
    } else { patch.include_ids = await uuidList(body.include_ids, 50); patch.exclude_ids = await uuidList(body.exclude_ids, 50); }
    if (day) {
      const { data: cur } = await db.from("rota_groups").select("setup").eq("id", id).single();
      patch.setup = { ...((cur && cur.setup) || {}), day };
    }
    if (body.active !== undefined) {
      if (g.kind === "shop" && !body.active) throw new Http(400, "Shops can't be archived here.");
      patch.active = !!body.active;
    }
    const { error } = await db.from("rota_groups").update(patch).eq("id", id);
    if (error) throw error;
    await audit(c.actor, "rota group saved", "rota_groups", id, Object.keys(patch).filter((k) => k !== "updated_at"));
  } else {
    const { data: last } = await db.from("rota_groups").select("sort").order("sort", { ascending: false }).limit(1);
    const { data, error } = await db.from("rota_groups").insert({
      name, kind: "team", store_id: store_id || null, rota_mode: mode, member_ids: await uuidList(body.member_ids), sort: ((last && last[0] && last[0].sort) || 0) + 10,
      ...(day ? { setup: { day } } : {}),
    }).select("id").single();
    if (error) throw error;
    await audit(c.actor, "team added", "rota_groups", data.id, ["name", "member_ids"]);
  }
  return groupsAll();
}

async function policySave(c: Ctx, body: any) {
  const p = body.policy || {}, cur = await policyGet(c), out: Record<string, unknown> = { ...cur };
  const numIn = (k: string, lo: number, hi: number, half = false) => {
    if (p[k] === undefined) return;
    const v = Number(p[k]);
    if (!(v >= lo && v <= hi) || (half ? Math.round(v * 2) !== v * 2 : !Number.isInteger(v))) throw new Http(400, `Check ${k.replace(/_/g, " ")}.`);
    out[k] = v;
  };
  numIn("ft_days", 0, 60, true); numIn("ft_days_per_week", 1, 7, true); numIn("deadline_day", 1, 28);
  numIn("max_off_store", 1, 20); numIn("max_off_retail", 0, 50); numIn("decide_within_days", 1, 60);
  numIn("rota_built_day", 1, 28); numIn("rota_publish_day", 1, 28);
  if (Number(out.rota_publish_day) < Number(out.rota_built_day)) throw new Http(400, "Rotas are published on or after the day they're built.");
  for (const k of ["blackout_from", "blackout_to"]) if (p[k] !== undefined) {
    const v = String(p[k] || "");
    const m = /^(\d{2})-(\d{2})$/.exec(v);
    if (v && (!m || +m[1] < 1 || +m[1] > 12 || +m[2] < 1 || +m[2] > 31)) throw new Http(400, "Blackout dates should be like 12-20 (month-day).");
    out[k] = v;
  }
  if (!out.blackout_from !== !out.blackout_to) throw new Http(400, "Give both blackout dates, or neither.");
  if (p.office_bank_holidays !== undefined) out.office_bank_holidays = !!p.office_bank_holidays;
  for (const [k, max] of [["blackout_name", 40], ["escalate_to", 60]] as [keyof typeof POLICY_DEFAULTS, number][]) if (p[k] !== undefined) {
    const v = String(p[k] || "").trim().replace(/\s+/g, " ");
    if (v.length > max) throw new Http(400, `Keep ${k === "blackout_name" ? "the blackout's name" : "who decides"} to ${max} characters.`);
    (out as any)[k] = v || POLICY_DEFAULTS[k];
  }
  const { error } = await db.from("staff_settings").upsert({ key: "holiday_policy", value: out, updated_at: new Date().toISOString(), updated_by: c.actor });
  if (error) throw error;
  await audit(c.actor, "policy saved", "staff_settings", null, Object.keys(p));
  return { policy: out };
}

async function workSave(c: Ctx, body: any) {
  const employee_id = String(body.employee_id || "");
  await personExists(employee_id);
  const dpw = body.days_per_week === "" || body.days_per_week == null ? null : Number(body.days_per_week);
  if (dpw != null && !(dpw > 0 && dpw <= 7 && Math.round(dpw * 2) === dpw * 2)) throw new Http(400, "Days a week must be 0.5 to 7, in halves.");
  let usual: number[] | null = null;
  if (Array.isArray(body.usual_days)) {
    usual = [...new Set(body.usual_days.map(Number))].sort() as number[];
    if (usual.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new Http(400, "Bad days.");
  }
  const { error } = await db.from("staff_work_settings").upsert({ employee_id, days_per_week: dpw, usual_days: usual, updated_at: new Date().toISOString(), updated_by: c.actor });
  if (error) throw error;
  await audit(c.actor, "work pattern", "staff_work_settings", employee_id, ["days_per_week", "usual_days"]);
  const { data } = await db.from("staff_work_settings").select("employee_id,days_per_week,usual_days,hours");
  return { work: data || [] };
}

// Fills in missing allowances for a year from the policy: full time gets ft_days; part time gets
// ft_days x days a week / ft_days_per_week, rounded up to a half day. Allowances already set are left alone.
async function allowancesApply(c: Ctx, body: any) {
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
  const dpw = new Map<string, number | null>((work.data || []).map((w: any) => [w.employee_id, w.days_per_week == null ? null : Number(w.days_per_week)]));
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
  await audit(c.actor, "allowances filled", "holiday_allowances", null, [String(year), `${rows.length} people`]);
  return { filled: rows.length, skipped };
}

/* Bank holidays: GOV.UK publishes them about two years ahead. The app fetches them by itself when next year's
 * are missing (at most once a day) and an admin can check now. A day an admin removes never comes back, and a
 * day an admin adds or renames is never changed. */
const GOV_BH = "https://www.gov.uk/bank-holidays.json";
// Work that carries on after the reply has gone.
function later(p: Promise<unknown>) {
  const rt = (globalThis as any).EdgeRuntime;
  if (rt && typeof rt.waitUntil === "function") rt.waitUntil(p);
}
async function saveSetting(c: Ctx | null, key: string, value: unknown) {
  const { error } = await db.from("staff_settings").upsert({ key, value, updated_at: new Date().toISOString(), updated_by: c ? c.actor : "automatic" });
  if (error) throw error;
}
async function bankRefresh(c: Ctx | null, set: Settings, auto = false) {
  const b = set.bank;
  if (auto && b.checked_at && Date.now() - Date.parse(b.checked_at) < 864e5) return { added: 0, updated: 0 };
  await saveSetting(c, "bank_holidays", { ...b, checked_at: new Date().toISOString() });   // first, so two pages don't both fetch
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
  let json: any;
  try {
    const r = await fetch(GOV_BH, { signal: ctl.signal, headers: { accept: "application/json" } });
    if (!r.ok) throw new Error(String(r.status));
    json = await r.json();
  } catch {
    throw new Http(502, "Couldn't reach GOV.UK just now. Try again later.");
  } finally { clearTimeout(t); }
  const events: any[] = json && json[b.region] && Array.isArray(json[b.region].events) ? json[b.region].events : [];
  const { data: have, error: he } = await db.from("staff_bank_holidays").select("date,name,region");
  if (he) throw he;
  const mine = new Map((have || []).map((x: any) => [x.date, x]));
  const removed = new Set(b.removed || []);
  const rows = events.filter((e) => /^\d{4}-\d{2}-\d{2}$/.test(String(e.date)) && e.title && !removed.has(e.date))
    .map((e) => ({ date: String(e.date), name: String(e.title).trim().slice(0, 80), region: b.region }))
    .filter((e) => { const h: any = mine.get(e.date); return !h || (h.region === b.region && h.name !== e.name); });
  if (rows.length) {
    const { error } = await db.from("staff_bank_holidays").upsert(rows);
    if (error) throw error;
    await audit(c ? c.actor : "automatic", "bank holidays from GOV.UK", "staff_bank_holidays", null, rows.map((r) => r.date).slice(0, 40));
  }
  return { added: rows.filter((r) => !mine.has(r.date)).length, updated: rows.filter((r) => mine.has(r.date)).length };
}
async function bankHolidays(c: Ctx, body: any) {
  const set = await settings(c), bank = set.bank;
  let result: unknown = null;
  if (body.add) {
    const date = String(body.date || ""), name = String(body.name || "").trim().slice(0, 80);
    if (!DATE.test(date) || !name) throw new Http(400, "Give the date and its name.");
    const { error } = await db.from("staff_bank_holidays").upsert({ date, name, region: "manual" });
    if (error) throw error;
    if ((bank.removed || []).includes(date)) await saveSetting(c, "bank_holidays", { ...bank, removed: bank.removed.filter((d) => d !== date) });
    await audit(c.actor, "bank holiday added", "staff_bank_holidays", null, [date]);
  } else if (body.remove) {
    const date = String(body.date || "");
    if (!DATE.test(date)) throw new Http(400, "Bad date.");
    const { error } = await db.from("staff_bank_holidays").delete().eq("date", date);
    if (error) throw error;
    if (!(bank.removed || []).includes(date)) await saveSetting(c, "bank_holidays", { ...bank, removed: [...(bank.removed || []), date].sort().slice(-60) });
    await audit(c.actor, "bank holiday removed", "staff_bank_holidays", null, [date]);
  } else if (body.refresh) {
    result = await bankRefresh(c, set);
  }
  const { data, error } = await db.from("staff_bank_holidays").select("date,name").order("date");
  if (error) throw error;
  return { bank_holidays: data || [], result };
}

/* ---------- settings: Admin saves one area at a time; each is checked, then kept over its preset ---------- */
function phraseList(v: unknown, what: string) {
  const arr = Array.isArray(v) ? v : String(v || "").split(/[\n,]/);
  const out: string[] = [];
  for (const x of arr) {
    const t = String(x || "").trim().replace(/\s+/g, " ");
    if (!t) continue;
    if (t.length > 60 || !/^[\p{L}\p{N} &'’\/.-]+$/u.test(t)) throw new Http(400, `“${t.slice(0, 30)}” (${what}): use letters, numbers, spaces and & ' / . - only.`);
    if (!out.some((y) => y.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  if (out.length > 40) throw new Http(400, `Keep ${what} to 40.`);
  return out;
}
function cleanRoles(v: any): L.Roles {
  const out = {
    shop_titles: phraseList(v.shop_titles, "job titles on shop rotas"),
    not_shop_words: phraseList(v.not_shop_words, "words that keep a title off"),
    manager_words: phraseList(v.manager_words, "manager words"),
    retail_functions: phraseList(v.retail_functions, "shop functions"),
  };
  if (!out.shop_titles.length) throw new Http(400, "Give at least one job title for shop rotas.");
  return out;
}
async function cleanLeave(v: any, set: Settings) {
  const list = Array.isArray(v.types) ? v.types : null;
  if (!list || list.length > 40) throw new Http(400, "Send the kinds of time off.");
  const out: L.LeaveType[] = [], seen: string[] = [];
  for (const t of list) {
    const label = String(t.label || "").trim().replace(/\s+/g, " "), short = String(t.short || "").trim();
    if (!label || label.length > 40) throw new Http(400, "Each kind needs a name of up to 40 characters.");
    if (!/^[\p{L}\p{N}]{1,3}$/u.test(short)) throw new Http(400, `Give ${label} a short code of 1 to 3 letters or numbers.`);
    const key = t.key ? String(t.key) : L.leaveKeyFor(label, [...seen, ...set.leave.map((x) => x.key)]);
    if (!L.BASE_LEAVE.includes(key) && !L.LEAVE_KEY.test(key)) throw new Http(400, "Bad kind of time off.");
    if (seen.includes(key)) throw new Http(400, "A kind is listed twice.");
    seen.push(key);
    out.push({ key, label, short, base: L.BASE_LEAVE.includes(key), allowance: key === "holiday" || !!t.allowance, paid: t.paid !== false, on: key === "holiday" || t.on !== false });
  }
  if (out.filter((x) => !x.base).length > 20) throw new Http(400, "Keep added kinds to 20.");
  if (L.BASE_LEAVE.some((k) => !seen.includes(k))) throw new Http(400, "The built-in kinds can be hidden, not removed.");
  const lower = (xs: string[]) => new Set(xs.map((x) => x.toLowerCase())).size === xs.length;
  if (!lower(out.map((x) => x.label))) throw new Http(400, "Two kinds have the same name.");
  if (!lower(out.map((x) => x.short))) throw new Http(400, "Two kinds have the same short code. Each needs its own for the calendar.");
  for (const t of set.leave.filter((x) => !x.base && !seen.includes(x.key))) {
    const { count } = await db.from("holiday_bookings").select("id", { count: "exact", head: true }).eq("leave_key", t.key);
    if (count) throw new Http(409, `${count} ${count === 1 ? "booking uses" : "bookings use"} ${t.label}. Hide it instead of removing it.`);
  }
  return { types: out };
}
function cleanClock(v: any) {
  const int = (k: string, lo: number, hi: number, msg: string) => {
    const n = Number(v[k]);
    if (!Number.isInteger(n) || n < lo || n > hi) throw new Http(400, msg);
    return n;
  };
  return {
    grace_min: int("grace_min", 0, 60, "Minutes before someone counts as late: 0 to 60."),
    missed_out_hours: int("missed_out_hours", 6, 24, "Hours before a clock-in counts as a missed clock-out: 6 to 24."),
    default_radius_m: int("default_radius_m", 25, 2000, "The clock-in radius for new places: 25 to 2000 metres."),
  };
}
function cleanProfile(v: any) {
  const on = (Array.isArray(v.self_edit) ? v.self_edit : []).map(String);
  return { skills: phraseList(v.skills, "skills"), self_edit: SELF_ALL.filter((k) => on.includes(k)) };
}
// One place's colour at a time: { id, colour: "#rrggbb" }, or colour "" to go back to the default.
async function cleanColours(v: any, set: Settings) {
  const id = String(v.id || ""), colour = String(v.colour || "").trim().toLowerCase();
  if (!UUID.test(id)) throw new Http(400, "Bad place.");
  const { data } = await db.from("staff_stores").select("id").eq("id", id).maybeSingle();
  if (!data) throw new Http(404, "That place doesn't exist.");
  if (colour && !/^#[0-9a-f]{6}$/.test(colour)) throw new Http(400, "Pick a colour.");
  const places = { ...set.colours.places };
  if (colour) places[id] = colour; else delete places[id];
  return { places };
}
async function settingsSave(c: Ctx, body: any) {
  const key = String(body.key || ""), v = body.value;
  if (!v || typeof v !== "object") throw new Http(400, "Nothing to save.");
  const set = await settings(c);
  const value = key === "roles" ? cleanRoles(v)
    : key === "leave_types" ? await cleanLeave(v, set)
    : key === "clock" ? cleanClock(v)
    : key === "profile" ? cleanProfile(v)
    : key === "bank_holidays" ? { ...set.bank, auto: !!v.auto }
    : key === "colours" ? await cleanColours(v, set)
    : null;
  if (!value) throw new Http(400, "Unknown setting.");
  await saveSetting(c, key, value);
  await audit(c.actor, "settings saved", "staff_settings", null, [key]);
  c._set = undefined; c._org = undefined; c._scope = undefined;
  return { settings: pageSettings(await settings(c)) };
}

// What people can change about themselves (Admin > Profiles; the preset is all of these).
function selfFields(set: Settings) {
  const on = set.profile.self_edit || [];
  return SELF_FIELDS.filter((k) => on.includes(k.startsWith("emergency_contact") ? "emergency_contact" : k));
}
async function selfMay(c: Ctx, what: string) {
  if (!((await settings(c)).profile.self_edit || []).includes(what)) throw new Http(403, "Ask your manager or HR to change that.");
}

// Everyone's days between two dates (at most 9 weeks): every rota's shifts, rota statuses,
// approved time off, sickness and requests waiting. Feeds the company-wide calendar. Managers see their team.
async function calendarGet(c: Ctx, body: any) {
  const from = String(body.from || ""), to = String(body.to || "");
  if (!DATE.test(from) || !DATE.test(to) || to < from || (Date.parse(to) - Date.parse(from)) / 864e5 > 62) throw new Http(400, "Bad dates.");
  const [shifts, periods, off, reqs, sc, modes] = await Promise.all([
    planned(c, from, to, null, true),
    db.from("rota_group_periods").select(PERIOD_COLS).lte("start_date", to).gte("end_date", from).limit(500),
    timeOff(from, to),
    pages(() => db.from("holiday_bookings").select(REQ_COLS).eq("status", "requested").lte("start_date", to).gte("end_date", from).order("start_date").order("id")).then(kinds),
    scope(c),
    groupModes(c),
  ]);
  if (periods.error) throw periods.error;
  const ppl = (x: any) => sc.all || sc.people.has(x.employee_id);
  const asks: any[] = [];
  for (const r of reqs) if (r.employee_id === c.employee_id || await leaveAbove(c, r.employee_id)) asks.push(r);
  return {
    from, to, shifts: shifts.filter((x: any) => sc.all || sc.manage.has(x.group_id) || sc.people.has(x.employee_id) || (x.office && sc.member.has(x.group_id))),
    periods: (periods.data || []).filter((p: any) => modes.get(p.group_id) === "shifts" && (sc.all || sc.manage.has(p.group_id) || sc.member.has(p.group_id))),
    holidays: off.holidays.filter(ppl), sickness: off.sickness.filter(ppl), requests: asks,
  };
}

// Where each rota is for a month: its period (draft or published) and how many shifts it has.
async function rotaBoard(c: Ctx, body: any) {
  const month = String(body.month || "");
  const ms = monthStart(month), nms = monthStart(nextMonth(month));
  const sc = await scope(c);
  const { data: periods, error } = await db.from("rota_group_periods").select(PERIOD_COLS)
    .gte("start_date", addDays(ms, -10)).lt("start_date", addDays(nms, -10)).order("start_date");
  if (error) throw error;
  const modes = await groupModes(c);
  const list = (periods || []).filter((p: any) => modes.get(p.group_id) === "shifts" && (sc.all || sc.manage.has(p.group_id) || sc.member.has(p.group_id)));
  const counts: Record<string, number> = {};
  if (list.length) {
    const lo = list.reduce((m: string, p: any) => (p.start_date < m ? p.start_date : m), list[0].start_date);
    const hi = list.reduce((m: string, p: any) => (p.end_date > m ? p.end_date : m), list[0].end_date);
    const rows = await pages(() => db.from("rota_shifts").select("group_id,shift_date").gte("shift_date", lo).lte("shift_date", hi).order("id"));
    for (const p of list) counts[p.group_id] = rows.filter((r: any) => r.group_id === p.group_id && r.shift_date >= p.start_date && r.shift_date <= p.end_date).length;
  }
  return { month, periods: list, counts, default_period: { start_date: firstMondayOnOrAfter(ms), end_date: addDays(firstMondayOnOrAfter(nms), -1) } };
}

async function personRota(c: Ctx, body: any) {
  const id = String(body.employee_id || ""), from = String(body.from || ""), to = String(body.to || "");
  if (!UUID.test(id) || !DATE.test(from) || !DATE.test(to)) throw new Http(400, "Bad request.");
  if (!(await canSee(c, id))) throw new Http(403, "That's someone else's rota.");
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > 100) throw new Http(400, "Bad dates.");
  return { shifts: await planned(c, from, to, [id], true) };
}


/* ---------- clock in and out (phase 5) ----------
 * Clocking in or out from a phone records the time, which shop it was for and how far away the phone
 * said it was (we keep the distance, never where the person was). Away from the shop or with no signal is
 * allowed: it's flagged for the manager with the person's note. Saved-on-the-phone clock-ins (no signal)
 * send later with the time they happened. Late = more than 5 minutes after the shift on the rota. */
const CLOCK_COLS = "id,employee_id,store_id,kind,device_at,received_at,accuracy_m,distance_m,inside_fence,offline,source,note,checked_by,checked_at,corrected_by,reason,voided,shift_id";
const hm = (iso: string | null) => (iso ? L.london(iso).hm : null);

function placeOf(stores: any[], store_id: string | null | undefined, location: string | null | undefined) {
  const s = (store_id && stores.find((x) => x.id === store_id)) || (location && stores.find((x) => x.name === location)) || null;
  return s ? { id: s.id, name: s.name, lat: s.lat, lng: s.lng, radius_m: s.radius_m, kind: s.kind } : null;
}
function offOn(date: string, hol: any[], sick: any[]) {
  if (sick.some((s) => s.start_date <= date && (s.end_date || "9999-12-31") >= date)) return "sick";
  const h = hol.find((x) => x.start_date <= date && x.end_date >= date);
  return h ? (h.type || "holiday") : null;
}
const evOut = (e: any) => e && ({
  id: e.id, kind: e.kind, at: e.device_at, hm: hm(e.device_at), away_m: e.inside_fence === false ? e.distance_m : null, inside: e.inside_fence,
  located: e.accuracy_m != null, offline: e.offline, note: e.note, source: e.source, checked: !!e.checked_by, reason: e.reason,
  sent_late: e.offline && e.received_at ? Math.round((Date.parse(e.received_at) - Date.parse(e.device_at)) / 60000) : 0,
});
const dayOut = (d: L.Day) => ({
  date: d.date, rota_min: d.rota_min, worked_min: d.worked_min, late_min: d.late_min, first_in: hm(d.first_in), last_out: hm(d.last_out),
  open: d.open, off: d.off, flags: d.flags, shifts: d.shifts.map((s) => ({ start: String(s.start_time).slice(0, 5), end: String(s.end_time).slice(0, 5), brk: s.break_minutes || 0, group_id: s.group_id })),
  pairs: d.pairs.map((p) => ({ in: evOut(p.in), out: evOut(p.out) })),
});

async function clockStatus(c: Ctx) {
  const id = mustSelf(c), ck = (await settings(c)).clock;
  const nowIso = new Date().toISOString(), today = L.london(nowIso).date, mon = L.mondayOf(today), sun = L.addDays(mon, 6);
  const [sh, evs, emp, stores, hol, sick] = await Promise.all([
    planned(c, mon, sun, [id]),
    db.from("clock_events").select(CLOCK_COLS).eq("employee_id", id).gte("device_at", new Date(Date.parse(mon + "T00:00:00Z") - 2 * 864e5).toISOString()).order("device_at").limit(500),
    db.from("employees").select("location").eq("id", id).maybeSingle(),
    db.from("staff_stores").select("id,name,lat,lng,radius_m,kind"),
    db.from("holiday_bookings").select("start_date,end_date,type,leave_key").eq("employee_id", id).eq("status", "approved").lte("start_date", sun).gte("end_date", mon),
    db.from("sickness_records").select("start_date,end_date").eq("employee_id", id).lte("start_date", sun).or(`end_date.is.null,end_date.gte.${mon}`),
  ]);
  for (const r of [evs, stores]) if (r.error) throw r.error;
  const published = sh.slice().sort((a: any, b: any) => (a.shift_date + a.start_time).localeCompare(b.shift_date + b.start_time));
  const days = L.pairsByDay(evs.data || [], ck.missed_out_hours);
  const week: any[] = [], hols = kinds(hol.data);
  for (let d = mon; d <= sun; d = L.addDays(d, 1)) {
    week.push(dayOut(L.dayOf(d, published.filter((s: any) => s.shift_date === d), days.get(d) || [], offOn(d, hols, sick.data || []), nowIso, ck.grace_min, ck.missed_out_hours)));
  }
  const all = (evs.data || []).filter((e: any) => !e.voided);
  const last = all[all.length - 1];
  const open = last && last.kind === "in" && Date.now() - Date.parse(last.device_at) <= ck.missed_out_hours * 3600e3 ? last : null;
  const todays = published.filter((s: any) => s.shift_date === today);
  return {
    now: nowIso, today, shifts: todays.map((s: any) => ({ start: String(s.start_time).slice(0, 5), end: String(s.end_time).slice(0, 5), brk: s.break_minutes || 0, group_id: s.group_id })),
    place: placeOf(stores.data || [], todays[0]?.store_id, emp.data?.location), open: evOut(open), week,
    rota_week_min: week.reduce((t, d) => t + d.rota_min, 0), worked_week_min: week.reduce((t, d) => t + d.worked_min, 0),
  };
}

async function clock(c: Ctx, body: any) {
  const id = mustSelf(c), ck = (await settings(c)).clock;
  const kind = body.kind === "in" ? "in" : body.kind === "out" ? "out" : null;
  if (!kind) throw new Http(400, "Clock in or out?");
  const client_id = body.client_id ? String(body.client_id) : null;
  if (client_id && !/^[A-Za-z0-9-]{8,64}$/.test(client_id)) throw new Http(400, "Bad clock-in.");
  if (client_id) {
    const { data: dup } = await db.from("clock_events").select(CLOCK_COLS).eq("client_id", client_id).maybeSingle();
    if (dup) {
      if (dup.employee_id !== id) throw new Http(409, "That clock-in belongs to someone else.");
      return { event: evOut(dup), status: await clockStatus(c) };       // already sent: nothing more to do
    }
  }
  const now = Date.now(), offline = !!body.offline;
  let at = now;
  if (offline) {
    const t = Date.parse(String(body.device_at || ""));
    if (!Number.isFinite(t) || t > now + 120000) throw new Http(400, "Your phone's clock looks wrong. Check its time and try again.");
    if (t < now - 72 * 3600e3) throw new Http(400, "That clock-in is more than three days old. Ask your manager to add it.");
    at = Math.min(t, now);
  }
  const { data: prev } = await db.from("clock_events").select("kind,device_at").eq("employee_id", id).eq("voided", false)
    .order("device_at", { ascending: false }).limit(1);
  const p = prev && prev[0];
  // A phone's clock can be a little behind ours: a saved clock-in or out that lands just before the last
  // one sent goes just after it instead.
  if (offline && p && Date.parse(p.device_at) >= at && Date.parse(p.device_at) - at < 15 * 60000) at = Date.parse(p.device_at) + 1000;
  if (p && Date.parse(p.device_at) > at) throw new Http(409, "There's a later clock-in or out already. Ask your manager to fix the times.");
  const atIso = new Date(at).toISOString();
  const isOpen = !!p && p.kind === "in" && at - Date.parse(p.device_at) <= ck.missed_out_hours * 3600e3;
  if (kind === "in" && isOpen) throw new Http(409, `You're already clocked in, since ${hm(p.device_at)}.`);
  if (kind === "out" && !isOpen) throw new Http(409, "You're not clocked in, so there's nothing to clock out of.");
  const num = (v: unknown) => (v === "" || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  const lat = num(body.lat), lng = num(body.lng), acc = num(body.accuracy);
  const located = lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const date = L.london(atIso).date;
  const [sh, { data: emp }, { data: stores }] = await Promise.all([
    planned(c, date, date, [id]),
    db.from("employees").select("location").eq("id", id).maybeSingle(),
    db.from("staff_stores").select("id,name,lat,lng,radius_m,kind"),
  ]);
  const shift: any = sh.sort((a: any, b: any) => String(a.start_time).localeCompare(String(b.start_time)))[0];
  const place = placeOf(stores || [], shift?.store_id, emp?.location);
  let distance: number | null = null, inside: boolean | null = null;
  if (located && place && place.lat != null && place.lng != null) {
    distance = L.metres(lat!, lng!, place.lat, place.lng);
    inside = L.inside(distance, place.radius_m, acc);
  }
  const note = String(body.note || "").trim().slice(0, 300) || null;
  const { data, error } = await db.from("clock_events").insert({
    employee_id: id, store_id: place?.id ?? null, kind, device_at: atIso, accuracy_m: located ? Math.min(100000, Math.round(acc ?? 0)) : null,
    distance_m: distance, inside_fence: inside, offline, source: "phone", note, client_id, shift_id: shift && !shift.office ? shift.id : null,
  }).select(CLOCK_COLS).single();
  if (error) {
    if ((error as any).code === "23505" && client_id) return { event: null, status: await clockStatus(c) };
    throw error;
  }
  return { event: evOut(data), status: await clockStatus(c) };
}

// A manager says a flagged clock-in is fine (away from the shop, or no location).
async function clockCheck(c: Ctx, body: any) {
  const id = String(body.id || "");
  if (!UUID.test(id)) throw new Http(400, "Bad clock-in.");
  const { data: e } = await db.from("clock_events").select("employee_id").eq("id", id).maybeSingle();
  if (!e) throw new Http(404, "That clock-in doesn't exist.");
  await mustManage(c, e.employee_id);
  const { error } = await db.from("clock_events").update({ checked_by: c.actor, checked_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
  await audit(c.actor, "clock-in checked", "clock_events", id, ["checked_by"]);
  return { ok: true };
}

// Today (HR and admin: every shop and the stock team) or My team (a manager's rotas): who's in, late,
// not in yet, away or off, and what needs a look, including yesterday's missed clock-outs.
async function teamToday(c: Ctx) {
  const o = await org(c), sc = await scope(c), ck = (await settings(c)).clock;
  const nowIso = new Date().toISOString(), now = Date.parse(nowIso), today = L.london(nowIso).date, yday = L.addDays(today, -1);
  const groups = o.groups.filter((g) => sc.all || sc.manage.has(g.id));
  const ids = new Set<string>();
  groups.forEach((g) => (o.members.get(g.id) || []).forEach((x) => ids.add(x)));
  // a manager who looks after people but no rotas: their team as one list
  const extra = !sc.all ? [...sc.people].filter((x) => x !== c.employee_id && !ids.has(x) && L.live(o.byId.get(x))) : [];
  extra.forEach((x) => ids.add(x));
  const list = [...ids];
  const [shifts, evs, hol, sick] = list.length ? await Promise.all([
    planned(c, yday, today, list),
    pages(() => db.from("clock_events").select(CLOCK_COLS).in("employee_id", list).gte("device_at", new Date(Date.parse(yday + "T00:00:00Z") - 864e5).toISOString()).order("device_at")),
    pages(() => db.from("holiday_bookings").select("employee_id,start_date,end_date,type,leave_key").in("employee_id", list).eq("status", "approved").lte("start_date", today).gte("end_date", yday).order("id")).then(kinds),
    pages(() => db.from("sickness_records").select("employee_id,start_date,end_date").in("employee_id", list).lte("start_date", today).or(`end_date.is.null,end_date.gte.${yday}`).order("id")),
  ]) : [[], [], [], []];
  const by = (arr: any[], id: string) => arr.filter((x) => x.employee_id === id);
  const needs: any[] = [], rows = new Map<string, any>();
  for (const id of list) {
    const pd = L.pairsByDay(by(evs, id), ck.missed_out_hours);
    const myHol = by(hol, id), mySick = by(sick, id), mine = by(shifts, id);
    const d = L.dayOf(today, mine.filter((s) => s.shift_date === today), pd.get(today) || [], offOn(today, myHol, mySick), nowIso, ck.grace_min, ck.missed_out_hours);
    const y = L.dayOf(yday, mine.filter((s) => s.shift_date === yday), pd.get(yday) || [], offOn(yday, myHol, mySick), nowIso, ck.grace_min, ck.missed_out_hours);
    const sh = d.shifts[0], startAt = sh ? Date.parse(L.londonToUtc(today, String(sh.start_time).slice(0, 5))) : null;
    let state = "none";
    if (d.off) state = d.off === "sick" ? "sick" : "off";
    else if (d.open) state = d.late_min ? "late" : "in";
    else if (d.pairs.length) state = "done";
    else if (sh && startAt! + ck.grace_min * 60000 < now) state = "not_in";
    else if (sh) state = "due";
    const ev1 = d.pairs.find((p) => p.in)?.in || null;
    rows.set(id, {
      employee_id: id, state, shift: sh ? { start: String(sh.start_time).slice(0, 5), end: String(sh.end_time).slice(0, 5), group_id: sh.group_id, store_id: sh.store_id } : null,
      first_in: hm(d.first_in), last_out: hm(d.last_out), late_min: d.late_min, off: d.off,
      away_m: ev1 && ev1.inside_fence === false ? ev1.distance_m : null, note: ev1 ? ev1.note : null, offline: !!(ev1 && ev1.offline),
      // how far from the shop they clocked in, in or out of the radius (null: no location shared)
      dist_m: ev1 && ev1.distance_m != null ? ev1.distance_m : null, noloc: !!(ev1 && ev1.inside_fence == null),
    });
    if (state === "not_in") needs.push({ kind: "not_in", employee_id: id, start: String(sh!.start_time).slice(0, 5), mins: Math.round((now - startAt!) / 60000) });
    if (d.late_min && state !== "not_in") needs.push({ kind: "late", employee_id: id, late_min: d.late_min, at: hm(d.first_in) });
    for (const f of d.flags) if (f.kind === "away" || f.kind === "noloc") {
      const e = d.pairs.flatMap((p) => [p.in, p.out]).find((x) => x && x.id === f.ev)!;
      needs.push({ kind: f.kind, employee_id: id, ev: f.ev, at: hm(e.device_at), what: e.kind, away_m: e.distance_m, note: e.note });
    }
    for (const f of y.flags) if (f.kind === "no_out") {
      const e = y.pairs.find((p) => p.in && p.in.id === f.ev)!.in!;
      needs.push({ kind: "no_out", employee_id: id, ev: f.ev, date: yday, at: hm(e.device_at), end: y.shifts.length ? String(y.shifts[y.shifts.length - 1].end_time).slice(0, 5) : null });
    }
  }
  const order: Record<string, number> = { not_in: 0, away: 1, noloc: 2, no_out: 3, late: 4 };
  needs.sort((a, b) => order[a.kind] - order[b.kind]);
  const out = groups.map((g) => ({
    id: g.id, name: g.name, kind: g.kind, store_id: g.store_id,
    people: (o.members.get(g.id) || []).map((x) => rows.get(x)).filter((r) => r && r.state !== "none" || (r && r.shift)),
  }));
  if (extra.length) out.push({ id: "team", name: "Your team", kind: "team", store_id: null, people: extra.map((x) => rows.get(x)) });
  const all = [...rows.values()];
  return {
    now: nowIso, today, groups: out, needs,
    counts: {
      in: all.filter((r) => r.state === "in" || r.state === "late").length, late: all.filter((r) => r.late_min > 0).length,
      not_in: all.filter((r) => r.state === "not_in").length, away: needs.filter((n) => n.kind === "away" || n.kind === "noloc").length,
      off: all.filter((r) => r.state === "off" || r.state === "sick").length, due: all.filter((r) => r.state === "due").length,
      on_today: all.filter((r) => r.shift).length,
    },
  };
}

/* ---------- weekly timesheets ----------
 * One rota, one week (Monday to Sunday): each person's hours on the rota and worked each day (from their
 * clock-ins, minus the rota's break), lateness, time off, and a short list of things to check first.
 * The manager fixes anything missing, then signs the week off; payroll adds up signed weeks. */
async function mustRunTimesheet(c: Ctx, gid: string) {
  if (c.rank >= RANK.hr) return;
  if (c.rank >= RANK.manager && (await scope(c)).manage.has(gid)) return;
  throw new Http(403, "That timesheet isn't one of yours.");
}
function weekStartOf(v: unknown) {
  const ws = String(v || "");
  if (!DATE.test(ws) || L.dow(ws) !== 1) throw new Http(400, "Pick a week (they start on a Monday).");
  return ws;
}

async function weekRows(c: Ctx, g: any, ws: string) {
  const we = L.addDays(ws, 6), o = await org(c), nowIso = new Date().toISOString(), ck = (await settings(c)).clock;
  const { data: gsh } = isOffice(g) ? { data: [] } : await db.from("rota_shifts").select("employee_id,group_id,shift_date").eq("group_id", g.id).gte("shift_date", ws).lte("shift_date", we).limit(3000);
  // A shop's timesheet: the people based there, plus anyone on its published rota that week. Someone who can
  // also work here (an extra place) but is based at another shop is on that shop's timesheet unless they worked here.
  let mem: string[] = o.members.get(g.id) || [];
  if (!isOffice(g)) {
    const shopNames = new Set(o.groups.filter((x: any) => x.kind === "shop" && x.store_id).map((x: any) => o.storeName.get(x.store_id)));
    const here = o.storeName.get(g.store_id);
    mem = mem.filter((id) => { const loc = o.byId.get(id)?.location; return loc === here || !shopNames.has(loc); });
  }
  const ids = [...new Set([...mem, ...(await onPublished(gsh || [])).map((x: any) => x.employee_id)])];
  if (!ids.length) return [];
  const [shifts, evs, hol, sick, tsw] = await Promise.all([
    planned(c, ws, we, ids),
    pages(() => db.from("clock_events").select(CLOCK_COLS).in("employee_id", ids)
      .gte("device_at", new Date(Date.parse(ws + "T00:00:00Z") - 864e5).toISOString()).lt("device_at", new Date(Date.parse(we + "T00:00:00Z") + 2 * 864e5).toISOString()).order("device_at")),
    pages(() => db.from("holiday_bookings").select("employee_id,start_date,end_date,type,leave_key").in("employee_id", ids).eq("status", "approved").lte("start_date", we).gte("end_date", ws).order("id")).then(kinds),
    pages(() => db.from("sickness_records").select("employee_id,start_date,end_date").in("employee_id", ids).lte("start_date", we).or(`end_date.is.null,end_date.gte.${ws}`).order("id")),
    db.from("timesheet_weeks").select("employee_id,status,signed_by,signed_at,group_id,hours,rota_hours").in("employee_id", ids).eq("week_start", ws),
  ]);
  const by = (arr: any[], id: string) => arr.filter((x) => x.employee_id === id);
  return await Promise.all(ids.map(async (id) => {
    const pd = L.pairsByDay(by(evs, id), ck.missed_out_hours), mine = by(shifts, id), h = by(hol, id), s = by(sick, id);
    const days: L.Day[] = [];
    for (let d = ws; d <= we; d = L.addDays(d, 1)) days.push(L.dayOf(d, mine.filter((x) => x.shift_date === d), pd.get(d) || [], offOn(d, h, s), nowIso, ck.grace_min, ck.missed_out_hours));
    const t = (tsw.data || []).find((x: any) => x.employee_id === id);
    return {
      employee_id: id, days, rota_min: days.reduce((a, d) => a + d.rota_min, 0), worked_min: days.reduce((a, d) => a + d.worked_min, 0),
      late_days: days.filter((d) => d.late_min > 0).length, status: t ? t.status : "open", signed_by: t ? t.signed_by : null, signed_at: t ? t.signed_at : null,
      manageable: await canManage(c, id),
    };
  }));
}

async function tsGet(c: Ctx, body: any) {
  const g = await groupOf(String(body.group_id || ""));
  await mustRunTimesheet(c, g.id);
  const ws = weekStartOf(body.week_start);
  const rows = await weekRows(c, g, ws);
  const checks: any[] = [];
  for (const r of rows) for (const d of r.days) for (const f of d.flags) {
    const e = f.ev ? d.pairs.flatMap((p) => [p.in, p.out]).find((x) => x && x.id === f.ev) : null;
    checks.push({
      kind: f.kind, employee_id: r.employee_id, date: d.date, ev: f.ev || null, at: e ? hm(e.device_at) : null, away_m: e ? e.distance_m : null, note: e ? e.note : null,
      shift: d.shifts.length ? { start: String(d.shifts[0].start_time).slice(0, 5), end: String(d.shifts[d.shifts.length - 1].end_time).slice(0, 5) } : null,
      manageable: r.manageable,
    });
  }
  return {
    group: g, week_start: ws, week_end: L.addDays(ws, 6), checks,
    rows: rows.map((r) => ({ ...r, days: r.days.map(dayOut) })),
  };
}

// Fix someone's hours: add a missing clock-in or out (a time on that day), or cross one out. Always with a reason.
async function tsFix(c: Ctx, body: any) {
  const employee_id = String(body.employee_id || "");
  await personExists(employee_id);
  await mustManage(c, employee_id);
  const reason = String(body.reason || "").trim().slice(0, 200);
  if (!reason) throw new Http(400, "Say why, for example “forgot to clock out”.");
  let date = "";
  if (body.void_id) {
    const vid = String(body.void_id);
    if (!UUID.test(vid)) throw new Http(400, "Bad clock-in.");
    const { data: e } = await db.from("clock_events").select("employee_id,device_at").eq("id", vid).maybeSingle();
    if (!e || e.employee_id !== employee_id) throw new Http(404, "That clock-in doesn't exist.");
    const { error } = await db.from("clock_events").update({ voided: true, corrected_by: c.actor, reason }).eq("id", vid);
    if (error) throw error;
    date = L.london(e.device_at).date;
    await audit(c.actor, "clock-in crossed out", "clock_events", vid, ["voided"]);
  }
  if (body.kind) {
    const kind = body.kind === "out" ? "out" : body.kind === "in" ? "in" : null;
    if (!kind) throw new Http(400, "In or out?");
    date = String(body.date || "");
    if (!DATE.test(date)) throw new Http(400, "Pick the day.");
    const t = time(body.time);
    const at = L.londonToUtc(date, t);
    if (Date.parse(at) > Date.now() + 60000) throw new Http(400, "That time hasn't happened yet.");
    const { data, error } = await db.from("clock_events").insert({
      employee_id, kind, device_at: at, source: "manager", corrected_by: c.actor, reason, offline: false,
    }).select("id").single();
    if (error) throw error;
    await audit(c.actor, kind === "in" ? "clock-in added" : "clock-out added", "clock_events", data.id, [date]);
  }
  if (!date) throw new Http(400, "Nothing to change.");
  // A signed week that changes goes back to open, to be signed again.
  await db.from("timesheet_weeks").update({ status: "open" }).eq("employee_id", employee_id).eq("week_start", L.mondayOf(date)).eq("status", "signed_off");
  return { ok: true };
}

async function tsSign(c: Ctx, body: any) {
  const g = await groupOf(String(body.group_id || ""));
  await mustRunTimesheet(c, g.id);
  const ws = weekStartOf(body.week_start);
  if (ws > L.mondayOf(todayIso())) throw new Http(400, "That week hasn't happened yet.");
  const want = Array.isArray(body.employee_ids) ? new Set(body.employee_ids.map(String)) : null;
  const rows = (await weekRows(c, g, ws)).filter((r) => r.manageable && (!want || want.has(r.employee_id)));
  const nowIso = new Date().toISOString();
  const up = rows.map((r) => ({
    employee_id: r.employee_id, week_start: ws, status: "signed_off", signed_by: c.actor, signed_at: nowIso, group_id: g.id,
    hours: Object.fromEntries(r.days.map((d) => [d.date, Math.round(d.worked_min / 60 * 100) / 100])),
    rota_hours: Math.round(r.rota_min / 60 * 100) / 100,
  }));
  if (up.length) {
    const { error } = await db.from("timesheet_weeks").upsert(up, { onConflict: "employee_id,week_start" });
    if (error) throw error;
  }
  await audit(c.actor, "timesheet signed", "rota_groups", g.id, [ws, `${up.length} people`]);
  return await tsGet(c, { group_id: g.id, week_start: ws });
}

async function tsReopen(c: Ctx, body: any) {
  const employee_id = String(body.employee_id || "");
  await mustManage(c, employee_id);
  const ws = weekStartOf(body.week_start);
  const { error } = await db.from("timesheet_weeks").update({ status: "open" }).eq("employee_id", employee_id).eq("week_start", ws);
  if (error) throw error;
  await audit(c.actor, "timesheet reopened", "timesheet_weeks", employee_id, [ws]);
  return { ok: true };
}

/* ---------- monthly payroll (hours only) ----------
 * For a calendar month: each person's hours on the rota and worked (signed weeks use the hours signed
 * off; weeks not signed yet use the clock-ins and are flagged), holiday, sick and unpaid days, and late
 * days. Weeks that cross the month are split by day. No pay, rates or bank details: that stays out. */
async function payrollGet(c: Ctx, body: any) {
  const month = String(body.month || "");
  const ms = monthStart(month), me = addDays(monthStart(nextMonth(month)), -1);
  const o = await org(c), nowIso = new Date().toISOString(), today = L.london(nowIso).date;
  const set = await settings(c), ck = set.clock;
  const wsFirst = L.mondayOf(ms);
  const [shifts, evs, hol, sick, tsw, work] = await Promise.all([
    planned(c, ms, me),
    pages(() => db.from("clock_events").select(CLOCK_COLS).eq("voided", false)
      .gte("device_at", new Date(Date.parse(ms + "T00:00:00Z") - 864e5).toISOString()).lt("device_at", new Date(Date.parse(me + "T00:00:00Z") + 2 * 864e5).toISOString()).order("device_at")),
    pages(() => db.from("holiday_bookings").select("employee_id,start_date,end_date,type,leave_key,days").eq("status", "approved").lte("start_date", me).gte("end_date", ms).order("id")).then(kinds),
    pages(() => db.from("sickness_records").select("employee_id,start_date,end_date").lte("start_date", me).or(`end_date.is.null,end_date.gte.${ms}`).order("id")),
    pages(() => db.from("timesheet_weeks").select("employee_id,week_start,status,hours,signed_by").gte("week_start", wsFirst).lte("week_start", me).order("week_start")),
    db.from("staff_work_settings").select("employee_id,days_per_week"),
  ]);
  const by = (arr: any[], id: string) => arr.filter((x) => x.employee_id === id);
  const ids = new Set<string>(o.emps.filter(L.live).map((e: any) => e.id));
  for (const x of [...shifts, ...evs]) ids.add(x.employee_id);
  const dpw = new Map((work.data || []).map((w: any) => [w.employee_id, w.days_per_week]));
  const teamOf = (id: string) => o.groups.find((g) => (o.members.get(g.id) || []).includes(id));
  const rows: any[] = [];
  for (const id of ids) {
    const e = o.byId.get(id) || {}, pd = L.pairsByDay(by(evs, id), ck.missed_out_hours), mine = by(shifts, id), h = by(hol, id), s = by(sick, id), signed = by(tsw, id);
    let rota = 0, worked = 0, late = 0;
    const unsigned = new Set<string>(), byWeek: Record<string, number> = {};
    for (let d = ms; d <= me; d = L.addDays(d, 1)) {
      const day = L.dayOf(d, mine.filter((x) => x.shift_date === d), pd.get(d) || [], offOn(d, h, s), nowIso, ck.grace_min, ck.missed_out_hours);
      rota += day.rota_min;
      const wk = L.mondayOf(d), w = signed.find((x) => x.week_start === wk && x.status === "signed_off");
      const m = w && w.hours && w.hours[d] != null ? Number(w.hours[d]) * 60 : day.worked_min;
      // a week can only be signed once it's over, so the week we're in isn't "waiting" yet
      if (!(w && w.hours && w.hours[d] != null) && (day.rota_min || day.worked_min) && L.addDays(wk, 6) < today) unsigned.add(wk);
      worked += m;
      byWeek[wk] = (byWeek[wk] || 0) + m;
      if (day.late_min) late++;
    }
    const sickDays = s.reduce((n, x) => {
      const end = x.end_date || (today < me ? today : me), a = x.start_date < ms ? ms : x.start_date, b = end > me ? me : end;
      return n + (a > b ? 0 : L.weekdays(a, b));
    }, 0);
    const g = teamOf(id);
    if (!rota && !worked && !L.live(e) && !h.length && !s.length) continue;
    rows.push({
      employee_id: id, team: g ? g.name : "", group_id: g ? g.id : null, pattern: e.working_pattern || "", days_per_week: dpw.get(id) ?? null,
      rota_h: Math.round(rota / 60 * 100) / 100, worked_h: Math.round(worked / 60 * 100) / 100,
      holiday_days: Math.round(daysIn(h.filter((x) => leaveOf(set, x.type).allowance), ms, me) * 10) / 10,
      unpaid_days: Math.round(daysIn(h.filter((x) => !leaveOf(set, x.type).allowance && !leaveOf(set, x.type).paid), ms, me) * 10) / 10,
      other_days: Math.round(daysIn(h.filter((x) => !leaveOf(set, x.type).allowance && leaveOf(set, x.type).paid), ms, me) * 10) / 10,
      sick_days: sickDays, late_days: late, unsigned_weeks: [...unsigned].sort(),
      by_week: Object.fromEntries(Object.entries(byWeek).map(([k, v]) => [k, Math.round(v / 60 * 100) / 100])),
    });
  }
  // Which rotas have every week signed
  const weeks: string[] = [];
  for (let w = wsFirst; w <= me; w = L.addDays(w, 7)) weeks.push(w);
  const ready = o.groups.map((g) => {
    const mem = new Set(o.members.get(g.id) || []);
    const waiting = weeks.filter((w) => rows.some((r) => (mem.has(r.employee_id) || r.group_id === g.id) && r.unsigned_weeks.includes(w)));
    return { id: g.id, name: g.name, weeks: weeks.filter((w) => L.addDays(w, 6) < today).length, waiting };
  });
  // office teams where nobody has set hours yet: their hours only come from clocking in
  const hasHours = new Set(shifts.filter((x: any) => x.office).map((x: any) => x.employee_id));
  return { month, from: ms, to: me, rows, ready, office: o.groups.filter((g) => isOffice(g) && !(o.members.get(g.id) || []).some((id) => hasHours.has(id))).map((g) => g.name) };
}

/* ---------- notifications (in the app) ---------- */
async function notify(ids: string[], n: { kind: string; title: string; body?: string; link?: string }) {
  const want = [...new Set(ids)].filter(Boolean);
  if (!want.length) return;
  const { data } = await db.from("staff_accounts").select("employee_id").in("employee_id", want).eq("status", "active");
  const rows = (data || []).map((a: any) => ({ employee_id: a.employee_id, kind: n.kind, title: n.title.slice(0, 120), body: n.body ? n.body.slice(0, 300) : null, link: n.link || null }));
  if (rows.length) await db.from("staff_notifications").insert(rows);
}
// Whoever should hear about someone's request: managers with a login who look after a rota they're on,
// or who are their line manager.
async function managersOf(c: Ctx, employee_id: string) {
  const o = await org(c), e = o.byId.get(employee_id);
  const lm = new Set<string>((e?.line_manager_ids || []).filter((m: string) => o.byId.has(m)));
  const { data } = await db.from("staff_accounts").select("employee_id,level").eq("status", "active").in("level", ["manager", "hr", "admin"]);
  const acc = (data || []).filter((a: any) => a.employee_id && a.employee_id !== employee_id);
  const direct = acc.filter((a: any) => lm.has(a.employee_id));
  return (direct.length ? direct : acc.filter((a: any) => a.level !== "manager")).map((a: any) => a.employee_id);
}
async function notesList(c: Ctx) {
  if (!c.employee_id) return { notes: [], unread: 0 };
  const { data, error } = await db.from("staff_notifications").select("id,kind,title,body,link,created_at,read_at").eq("employee_id", c.employee_id)
    .order("created_at", { ascending: false }).limit(40);
  if (error) throw error;
  return { notes: data || [], unread: (data || []).filter((n: any) => !n.read_at).length };
}
async function notesRead(c: Ctx) {
  const id = mustSelf(c);
  await db.from("staff_notifications").update({ read_at: new Date().toISOString() }).eq("employee_id", id).is("read_at", null);
  return { ok: true };
}

/* ---------- logins and access (Admin) ----------
 * The admin invites someone: that makes a one-time link (7 days) they open to set a password. Nothing is
 * emailed: the admin sends the link. Levels: staff (themselves), manager (their rotas and reports), HR
 * (everyone, edits profiles), admin (everything). Only the admin passcode can make someone an admin,
 * change an admin's login, or switch on pay. */
const ACCOUNT_COLS = "id,employee_id,email,level,group_ids,pay_access,status,invite_kind,invite_expires_at,last_sign_in_at,created_at,created_by";
async function accessList(c: Ctx) {
  const [emps, accts] = await Promise.all([
    pages(() => db.from("employees").select("id,full_name,preferred_name,job_title,location,work_email,personal_email,active,role_status,photo_path").order("full_name").order("id")),
    db.from("staff_accounts").select(ACCOUNT_COLS),
  ]);
  if (accts.error) throw accts.error;
  const has = new Set((accts.data || []).map((a: any) => a.employee_id));
  const people = emps.filter((e: any) => L.live(e) || has.has(e.id));
  return { people: await signPhotos(people), accounts: accts.data || [], you: { via: c.via, account_id: c.account_id } };
}
async function accountOf(id: string) {
  if (!UUID.test(id)) throw new Http(400, "Bad login.");
  const { data } = await db.from("staff_accounts").select(ACCOUNT_COLS + ",password_hash").eq("id", id).maybeSingle();
  if (!data) throw new Http(404, "That login doesn't exist.");
  return data;
}
async function emailFree(email: string, employee_id: string) {
  const { data } = await db.from("staff_accounts").select("employee_id").eq("email", email);
  if ((data || []).some((a: any) => a.employee_id !== employee_id)) throw new Http(409, "Someone else already signs in with that email.");
}
function levelIn(v: unknown) {
  const l = String(v || "staff") as Level;
  if (!LEVELS.includes(l)) throw new Http(400, "Unknown access level.");
  return l;
}

async function accessInvite(c: Ctx, body: any) {
  const employee_id = String(body.employee_id || "");
  if (!UUID.test(employee_id)) throw new Http(400, "Choose a person.");
  const { data: e } = await db.from("employees").select("id,full_name,active,role_status").eq("id", employee_id).maybeSingle();
  if (!e || !L.live(e)) throw new Http(400, "Only current staff can have a login.");
  const email = String(body.email || "").trim().toLowerCase();
  if (!L.validEmail(email)) throw new Http(400, "Check the email address.");
  const level = levelIn(body.level);
  if (level === "admin" && c.via !== "passcode") throw new Http(403, "Only the admin passcode can make someone an admin.");
  const group_ids = await groupIdList(body.group_ids);
  const { data: was } = await db.from("staff_accounts").select("id,status,level,password_hash").eq("employee_id", employee_id).maybeSingle();
  if (was && was.password_hash && was.status === "active") throw new Http(409, "They’ve already set a password. Send a reset link instead.");
  if (was && was.level === "admin" && c.via !== "passcode") throw new Http(403, "Only the admin passcode can change an admin's login.");
  await emailFree(email, employee_id);
  const code = randomCode(), expires = new Date(Date.now() + INVITE_DAYS * 864e5).toISOString(), nowIso = new Date().toISOString();
  const row = { email, level, group_ids, pay_access: false, status: "invited", invite_hash: await sha256(code), invite_kind: "invite", invite_expires_at: expires, updated_at: nowIso };
  const res = was
    ? await db.from("staff_accounts").update(row).eq("id", was.id).select(ACCOUNT_COLS).single()
    : await db.from("staff_accounts").insert({ ...row, employee_id, created_by: c.actor }).select(ACCOUNT_COLS).single();
  if (res.error) throw res.error;
  await audit(c.actor, was ? "login invited again" : "login invited", "staff_accounts", res.data.id, ["email", "level", "group_ids"]);
  return { account: res.data, code, expires_at: expires };
}

async function accessSave(c: Ctx, body: any) {
  const a = await accountOf(String(body.account_id || ""));
  if (c.account_id && c.account_id === a.id) throw new Http(400, "You can't change your own login here.");
  const passcode = c.via === "passcode";
  if (a.level === "admin" && !passcode) throw new Http(403, "Only the admin passcode can change an admin's login.");
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (body.level !== undefined) {
    const l = levelIn(body.level);
    if (l === "admin" && !passcode) throw new Http(403, "Only the admin passcode can make someone an admin.");
    patch.level = l;
    if (l !== "admin") patch.pay_access = false;
  }
  if (body.group_ids !== undefined) patch.group_ids = await groupIdList(body.group_ids);
  if (body.pay_access !== undefined) {
    if (!passcode) throw new Http(403, "Only the admin passcode can switch on pay.");
    if (body.pay_access && (patch.level ?? a.level) !== "admin") throw new Http(400, "Only admins can be given pay.");
    patch.pay_access = !!body.pay_access;
  }
  if (body.email !== undefined) {
    const email = String(body.email || "").trim().toLowerCase();
    if (!L.validEmail(email)) throw new Http(400, "Check the email address.");
    await emailFree(email, a.employee_id);
    patch.email = email;
  }
  if (body.off !== undefined) {
    patch.status = body.off ? "off" : a.password_hash ? "active" : "invited";
    if (body.off) { patch.invite_hash = null; patch.invite_kind = null; patch.invite_expires_at = null; }
  }
  const { data, error } = await db.from("staff_accounts").update(patch).eq("id", a.id).select(ACCOUNT_COLS).single();
  if (error) throw error;
  if (body.off) await db.from("staff_account_sessions").delete().eq("account_id", a.id);   // signed out everywhere
  await audit(c.actor, body.off ? "login turned off" : body.off === false ? "login turned on" : "login changed", "staff_accounts", a.id, Object.keys(patch).filter((k) => k !== "updated_at"));
  return { account: data };
}

async function accessReset(c: Ctx, body: any) {
  const a = await accountOf(String(body.account_id || ""));
  if (a.level === "admin" && c.via !== "passcode") throw new Http(403, "Only the admin passcode can reset an admin's password.");
  if (a.status === "off") throw new Http(400, "Turn their login back on first.");
  if (!a.password_hash) throw new Http(400, "They haven't set a password yet. Send the invite link again instead.");
  const code = randomCode(), expires = new Date(Date.now() + INVITE_DAYS * 864e5).toISOString();
  const { error } = await db.from("staff_accounts").update({ invite_hash: await sha256(code), invite_kind: "reset", invite_expires_at: expires, updated_at: new Date().toISOString() }).eq("id", a.id);
  if (error) throw error;
  await audit(c.actor, "password reset link", "staff_accounts", a.id, null);
  return { code, expires_at: expires };
}

/* ---------- signing in with a staff login ---------- */
async function guardAccount(ip: string | null, who: string | null) {
  const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const count = (col: string, v: string) => db.from("staff_account_attempts").select("id", { count: "exact", head: true }).eq("ok", false).eq(col, v).gte("at", since);
  const [a, b] = await Promise.all([who ? count("who", who) : Promise.resolve({ count: 0 }), ip ? count("ip", ip) : Promise.resolve({ count: 0 })]);
  if (((a as any).count || 0) >= MAX_FAILS || ((b as any).count || 0) >= MAX_IP_FAILS) throw new Http(429, "Too many wrong tries. Wait 15 minutes and try again.");
}
async function attempt(ip: string | null, who: string | null, ok: boolean) {
  await db.from("staff_account_attempts").insert({ ip, who, ok });
}
async function accountSession(account_id: string, keep: boolean) {
  const token = randomCode();
  const expires = new Date(Date.now() + (keep ? KEEP_DAYS * 864e5 : SHORT_HOURS * 3600e3)).toISOString();
  const { error } = await db.from("staff_account_sessions").insert({ token_hash: await sha256(token), account_id, expires_at: expires });
  if (error) throw error;
  const nowIso = new Date().toISOString();
  await db.from("staff_account_sessions").delete().lt("expires_at", nowIso);
  await db.from("staff_account_attempts").delete().lt("at", new Date(Date.now() - 2 * 864e5).toISOString());
  await db.from("staff_accounts").update({ last_sign_in_at: nowIso }).eq("id", account_id);
  return { token, expires_at: expires };
}

async function signin(req: Request, body: any) {
  const email = String(body.email || "").trim().toLowerCase().slice(0, 200), pass = String(body.password || "").slice(0, 200);
  const ip = ipOf(req), who = await sha256("email:" + email);
  await guardAccount(ip, who);
  const { data: a } = email && L.validEmail(email)
    ? await db.from("staff_accounts").select("id,employee_id,password_hash,status").eq("email", email).maybeSingle()
    : { data: null };
  const ok = !!a && !!a.password_hash && await checkPasscode(pass, a.password_hash);
  if (!a || !a.password_hash) await pbkdf2(pass || "-", new Uint8Array(16), PW_ITERATIONS);   // the same wait either way
  await attempt(ip, who, ok);
  if (!ok) throw new Http(400, "That email and password don’t match.");
  if (a!.status !== "active") throw new Http(403, "Your login is turned off. Ask your manager.");
  const { data: e } = await db.from("employees").select("active").eq("id", a!.employee_id).maybeSingle();
  if (!e || e.active === false) throw new Http(403, "Your login is turned off. Ask your manager.");
  return await accountSession(a!.id, !!body.keep);
}

async function inviteFind(req: Request, code: string) {
  const ip = ipOf(req);
  await guardAccount(ip, null);
  if (!/^[A-Za-z0-9_-]{30,60}$/.test(code)) { await attempt(ip, "link", false); throw new Http(400, "That link doesn't work. Ask for a new one."); }
  const { data: a } = await db.from("staff_accounts").select("id,employee_id,email,status,invite_kind,invite_expires_at,password_hash").eq("invite_hash", await sha256(code)).maybeSingle();
  if (!a || a.status === "off") { await attempt(ip, "link", false); throw new Http(400, "That link doesn't work. Ask for a new one."); }
  if (!a.invite_expires_at || Date.parse(a.invite_expires_at) < Date.now()) throw new Http(400, "That link has run out (they last 7 days). Ask for a new one.");
  const { data: e } = await db.from("employees").select("full_name,preferred_name,active").eq("id", a.employee_id).maybeSingle();
  if (!e || e.active === false) throw new Http(400, "That link doesn't work. Ask for a new one.");
  return { a, e };
}
async function inviteGet(req: Request, body: any) {
  const { a, e } = await inviteFind(req, String(body.code || ""));
  return { name: firstWord(e) ? String(e.preferred_name || e.full_name).trim().split(/\s+/)[0] : "", email: a.email, kind: a.invite_kind || "invite" };
}
async function inviteAccept(req: Request, body: any) {
  const { a } = await inviteFind(req, String(body.code || ""));
  const pass = String(body.password || "");
  const bad = L.passwordProblem(pass, a.email);
  if (bad) throw new Http(400, bad);
  const { error } = await db.from("staff_accounts").update({
    password_hash: await hashPasscode(pass, PW_ITERATIONS), status: "active", invite_hash: null, invite_kind: null, invite_expires_at: null, updated_at: new Date().toISOString(),
  }).eq("id", a.id).eq("invite_hash", await sha256(String(body.code || "")));
  if (error) throw error;
  await db.from("staff_account_sessions").delete().eq("account_id", a.id);   // a reset signs out everywhere else
  await audit("(their own link)", a.invite_kind === "reset" ? "password reset" : "password set", "staff_accounts", a.id, null);
  return await accountSession(a.id, !!body.keep);
}

/* ---------- which actions need what ---------- */
type H = (c: Ctx, body: any) => Promise<unknown>;
const S = RANK.staff, M = RANK.manager, HR = RANK.hr, A = RANK.admin;
const ACTIONS: Record<string, [number | "passcode", H]> = {
  bootstrap: [S, (c) => bootstrap(c)],
  get: [S, (c, b) => getOne(c, String(b.id || ""))],
  me_get: [S, meGet],
  holiday_request: [S, holidayRequest],
  holiday_cancel: [S, holidayCancel],
  rota_get: [S, rotaGet],
  person_rota: [S, personRota],
  self_save: [S, selfSave],
  self_photo_url: [S, async (c, b) => { await selfMay(c, "photo"); return photoUrl(mustSelf(c), b); }],
  self_photo_set: [S, async (c, b) => { await selfMay(c, "photo"); return photoSet(c, mustSelf(c), b); }],
  clock_status: [S, (c) => clockStatus(c)],
  clock: [S, clock],
  notes_list: [S, (c) => notesList(c)],
  notes_read: [S, (c) => notesRead(c)],
  lock: [S, async (c) => {
    await db.from(c.via === "account" ? "staff_account_sessions" : "staff_sessions").delete().eq("token_hash", c.tokenHash);
    return { ok: true };
  }],
  calendar_get: [M, calendarGet],
  rota_board: [M, rotaBoard],
  holidays_get: [M, holidaysGet],
  holiday_decide: [M, holidayDecide],
  holiday_save: [M, holidaySave],
  sick_save: [M, sickSave],
  sick_delete: [M, sickDelete],
  rota_save: [M, rotaSave],
  rota_change: [M, rotaChange],
  hours_fill: [M, hoursFill],
  hours_save: [M, hoursSave],
  setup_save: [M, (c, b) => setupSave(c, b)],
  rota_publish: [M, rotaPublish],
  team_today: [M, (c) => teamToday(c)],
  clock_check: [M, clockCheck],
  ts_get: [M, tsGet],
  ts_fix: [M, tsFix],
  ts_sign: [M, tsSign],
  ts_reopen: [M, tsReopen],
  people_grid: [HR, () => peopleGrid()],
  emp_save: [HR, empSave],
  form_list: [HR, () => formList()],
  form_decide: [HR, formDecide],
  emp_photo_url: [HR, (_c, b) => photoUrl(String(b.id || ""), b)],
  emp_photo_set: [HR, (c, b) => photoSet(c, String(b.id || ""), b)],
  allowance_save: [HR, allowanceSave],
  work_save: [HR, workSave],
  payroll_get: [HR, payrollGet],
  groups_all: [HR, () => groupsAll()],
  store_save: [A, saveStore],
  store_archive: [A, storeArchive],
  store_order: [A, storeOrder],
  settings_save: [A, settingsSave],
  policy_save: [A, policySave],
  bank_holidays: [A, bankHolidays],
  group_save: [A, groupSave],
  allowances_apply: [A, allowancesApply],
  access_list: [A, (c) => accessList(c)],
  access_invite: [A, accessInvite],
  access_save: [A, accessSave],
  access_reset: [A, accessReset],
  change_passcode: ["passcode", changePasscode],
};
// While the passcode is looking as someone else, only reading (and a preview request) is allowed.
const VIEW_OK = new Set(["bootstrap", "get", "me_get", "rota_get", "person_rota", "calendar_get", "rota_board", "holidays_get",
  "team_today", "ts_get", "clock_status", "notes_list", "payroll_get", "people_grid", "groups_all", "form_list", "holiday_request", "lock"]);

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
    else if (action === "signin") out = await signin(req, body);
    else if (action === "invite_get") out = await inviteGet(req, body);
    else if (action === "invite_accept") out = await inviteAccept(req, body);
    else {
      const entry = ACTIONS[action];
      if (!entry) throw new Http(400, "Unknown action.");
      const c = await auth(req, body);
      const [need, fn] = entry;
      if (need === "passcode" ? c.via !== "passcode" : c.rank < need) throw new Http(403, "You don't have access to that.");
      if (c.via === "view_as" && !VIEW_OK.has(action)) throw new Http(403, "You're looking as someone else. Switch back to change things.");
      out = await fn(c, body);
    }
    return new Response(JSON.stringify(out), { headers });
  } catch (e) {
    const status = e instanceof Http ? e.status : 500;
    const msg = e instanceof Http ? e.message : "Something went wrong. Try again.";
    if (!(e instanceof Http)) console.error("staff-app error", (e as any)?.message || e); // no personal data logged
    return new Response(JSON.stringify({ error: msg }), { status, headers });
  }
});
