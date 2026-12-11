// Screenshots of the staff app on mocked API data. Run: node tests/shots.mjs <served-url> <out-dir>
// No real data is used: every person below is made up.
import { chromium } from 'playwright';
import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
const XLSX = require(new URL('../vendor/xlsx.full.min.js', import.meta.url).pathname);

const base = process.argv[2] || 'http://localhost:8123';
const out = process.argv[3] || '/tmp/shots';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stores = ['Cricklewood', 'Brick Lane Mens', 'Brick Lane Womens', 'Brighton', 'Leeds', 'London Fields', 'Mssy', 'Notting Hill']
  .map((name, i) => ({ id: id(900 + i), name, kind: i === 0 ? 'head_office' : name === 'London Fields' ? 'wholesale' : 'store', lat: i === 0 ? 51.556 : null, lng: i === 0 ? -0.214 : null, radius_m: 150, sort: i + 1, active: true, warn_max_days: 5, warn_weekend_off: true, warn_max_week_hours: null, warn_min_rest_hours: 11 }));
const people = [
  ['Alex Morgan', 'Operations Manager', 'Cricklewood', []],
  ['Bea Turner', 'People & Culture Manager', 'Cricklewood', [1]],
  ['Cam Patel', 'Store Manager', 'Notting Hill', [1]],
  ['Dani Okoro', 'Sales Assistant', 'Notting Hill', [3]],
  ['Eli Shaw', 'Supervisor', 'Brighton', [1]],
  ['Fern Ali', 'Stock Coordinator', 'Leeds', [1]],
  ['Gus Reed', 'Sales Assistant', 'Brick Lane Mens', [3]],
].map(([full_name, job_title, location, mgr], i) => ({
  id: id(i + 1), employee_id: 'Y2K-' + String(i + 1).padStart(3, '0'), full_name, preferred_name: null, job_title, location,
  additional_locations: [], line_manager_ids: mgr.map(id), role_status: 'Filled', active: true, old_profile: false, photo_url: null,
  work_email: full_name.split(' ')[0].toLowerCase() + '@example.com', start_date: '2025-03-0' + (i + 1),
}));
for (const [n, loc] of [['Ivy Grant', 'Notting Hill'], ['Jo Lane', 'Notting Hill'], ['Kit Moss', 'Notting Hill'], ['Lou Hart', 'Mssy'], ['Jo Burns', 'Mssy']]) {
  const i = people.length + 1;
  people.push({ id: id(i), employee_id: 'Y2K-' + String(i).padStart(3, '0'), full_name: n, preferred_name: null, job_title: 'Sales Assistant', location: loc, additional_locations: [], line_manager_ids: [id(3)], role_status: 'Filled', active: true, old_profile: false, photo_url: null, work_email: null, start_date: '2025-06-01' });
}
// Optional: a local, uncommitted people list and rota file to try an upload against (never committed).
if (process.env.PEOPLE_JSON) { people.length = 0; people.push(...JSON.parse(fs.readFileSync(process.env.PEOPLE_JSON, 'utf8'))); }
people.push({ id: id(50), employee_id: 'Y2K-050', full_name: null, job_title: 'Store Manager', location: 'Brighton', line_manager_ids: [id(1)], role_status: 'Hiring', active: true });
people.push({ id: id(51), employee_id: 'Y2K-051', full_name: 'Hal Price', job_title: 'Sales Assistant', location: 'Leeds', line_manager_ids: [id(6)], role_status: 'Filled', active: false });
// a few more made-up details, so the grid and profile have something in them
people.forEach((p, i) => {
  if (!p.full_name) return;
  p.working_pattern = p.working_pattern || (i % 3 === 0 ? 'Part-time' : 'Full-time');
  p.employment_type = p.employment_type || 'Permanent';
  p.function = p.function || (/Store|Sales|Supervisor/.test(p.job_title) ? 'Retail' : 'Head Office');
  p.pronouns = p.pronouns || (i % 4 === 1 ? 'they/them' : null);
  p.birthday_day = (i * 7) % 28 + 1; p.birthday_month = (i % 12) + 1;
});


const pad = (n) => String(n).padStart(2, '0');
const isoD = (d) => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
const addD = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return isoD(d); };
const now = new Date();
const month = now.getFullYear() + '-' + pad(now.getMonth() + 1);
const mStart = month + '-01';
const mEnd = isoD(new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 0)));
const store = (n) => stores.find((s) => s.name === n).id;

// Rotas: one per shop, plus made-up teams.
people.push({ id: id(60), employee_id: 'Y2K-060', full_name: 'Mo Khan', preferred_name: null, job_title: 'Social Media Coordinator', location: 'Cricklewood', additional_locations: ['Notting Hill'], line_manager_ids: [id(1)], role_status: 'Filled', active: true });
const groups = stores.filter((x) => x.kind === 'store').map((x, i) => ({ id: id(950 + i), name: x.name, kind: 'shop', store_id: x.id, member_ids: [], include_ids: [], exclude_ids: [], active: true, sort: i, rota_mode: 'shifts' }))
  .concat([{ id: id(990), name: 'Stock team', kind: 'team', store_id: store('Cricklewood'), member_ids: [id(1), id(2)], include_ids: [], exclude_ids: [], active: true, sort: 101, rota_mode: 'days' },
    { id: id(991), name: 'Marketing', kind: 'team', store_id: store('Cricklewood'), member_ids: [id(60), id(2)], include_ids: [], exclude_ids: [], active: true, sort: 102, rota_mode: 'none' }]);
const archived = [{ id: id(992), name: 'Pop-up shop team', kind: 'team', store_id: null, member_ids: [id(7)], include_ids: [], exclude_ids: [], active: false, sort: 103, rota_mode: 'none' }];
// Optional local, uncommitted groups list to go with PEOPLE_JSON.
if (process.env.GROUPS_JSON) { const keep = groups.filter((g) => g.kind === 'shop'); groups.length = 0; groups.push(...keep, ...JSON.parse(fs.readFileSync(process.env.GROUPS_JSON, 'utf8'))); }
const gid = (n) => groups.find((g) => g.name === n).id;
const firstMonday = (s) => { let d = s; while (new Date(d + 'T00:00:00Z').getUTCDay() !== 1) d = addD(d, 1); return d; };
const nextMonthStart = (m) => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01-01` : `${y}-${pad(mo + 1)}-01`; };

// Made-up shifts for Notting Hill this period.
function seedShifts() {
  const out = []; let n = 0;
  const start = firstMonday(mStart), end = addD(firstMonday(nextMonthStart(month)), -1);
  const nh = people.filter((p) => p.location === 'Notting Hill' && p.active && p.full_name);
  for (let d = start; d <= end; d = addD(d, 1)) {
    const dow = new Date(d + 'T00:00:00Z').getUTCDay();
    nh.forEach((p, i) => {
      if ((dow + i) % 3 !== 0) out.push({ id: id(5000 + n++), group_id: gid('Notting Hill'), store_id: store('Notting Hill'), employee_id: p.id, shift_date: d, start_time: i % 2 ? '11:00:00' : '09:45:00', end_time: i % 2 ? '19:30:00' : '18:15:00', break_minutes: 30, note: null });
    });
  }
  return out;
}

// A made-up workbook laid out like the store master rota: week blocks stacked down the sheet,
// a day row and a date row per block, store labels between groups, H for holiday, other store codes.
function sampleWorkbook() {
  const rows = [];
  let mon = mStart; while (new Date(mon + 'T00:00:00Z').getUTCDay() !== 1) mon = addD(mon, 1);
  for (let w = 0; w < 4; w++) {
    const wk = addD(mon, w * 7);
    rows.push(['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
    rows.push([''].concat([0, 1, 2, 3, 4, 5, 6].map((k) => new Date(addD(wk, k) + 'T00:00:00Z'))));
    rows.push(['Cam', '9:30-18:00', 'OFF', '10:00-19:30', 'H', '9:30-18:00', '11:00-19:30', 'OFF']);
    rows.push(['Dani', 'OFF', '9-5:30', 'MSSY', '10:00-18:30??', 'OFF', '12:00-17:00', '10:00-19:30']);
    rows.push(['Ivy', '12:30-21:30 (1 hr break)', 'OFF', 'OFF', '11:00-19:30', '11:00-19:30', 'OFF', '*13:00 - 18:00']);
    rows.push(['Jo', '11:00-19:30', '11:00-19:30', 'OFF', 'OFF', '9:00-17:30', '9:00-17:30', 'OFF']);
    rows.push(['seasonal sa', 'OFF', 'OFF', 'OFF', 'OFF', '11:00-19:30', 'OFF', 'OFF']);
    rows.push(['NH', 'weekly report + admin', 'delivery + stock count', 'delivery', 'delivery', 'delivery', 'delivery', 'delivery']);
    rows.push(['Lou', 'MSSY', 'OFF', '13:00 - 18:00', 'MSSY', 'OFF', 'OFF', 'OFF']);
    rows.push(['MSSY']);
    rows.push([]);
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['old tab']]), 'TEMPLATE');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows, { cellDates: true }), now.toLocaleString('en-GB', { month: 'long' }).toUpperCase() + ' LDN');
  return Buffer.from(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
}

async function run(mode, viewport, name, steps) {
  if (process.env.ONLY && !process.env.ONLY.split(',').includes(name)) return [];
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport });
  const errors = [];
  let shifts = seedShifts(), periods = [], setups = {}, n = 0;
  const yr = Number(month.slice(0, 4));
  const ago = (days) => new Date(Date.now() - days * 864e5).toISOString();
  let hols = [{ id: id(7001), employee_id: id(4), start_date: month + '-15', end_date: month + '-17', days: 3, status: 'approved', type: 'holiday' },
    { id: id(7002), employee_id: id(1), start_date: month + '-22', end_date: month + '-23', days: 2, status: 'approved', type: 'holiday' },
    { id: id(7005), employee_id: id(60), start_date: month + '-03', end_date: month + '-03', days: 1, status: 'approved', type: 'medical' },
    { id: id(7006), employee_id: id(9), start_date: month + '-04', end_date: month + '-04', days: 1, status: 'approved', type: 'day_off' },
    { id: id(7003), employee_id: id(8), start_date: month + '-16', end_date: month + '-18', days: 3, status: 'requested', type: 'holiday', note: 'Family wedding, flights booked', requested_at: ago(9) },
    { id: id(7004), employee_id: id(2), start_date: month + '-22', end_date: month + '-24', days: 3, status: 'requested', type: 'holiday', note: null, requested_at: ago(1) }];
  const recent = [{ id: id(7007), employee_id: id(10), start_date: month + '-19', end_date: month + '-20', days: 2, status: 'declined', type: 'holiday', requested_at: ago(20), decided_at: ago(18), decided_by: 'Admin', decision_note: 'Two people are already off at the shop that weekend.' },
    { id: id(7001), employee_id: id(4), start_date: month + '-15', end_date: month + '-17', days: 3, status: 'approved', type: 'holiday', requested_at: ago(30), decided_at: ago(28), decided_by: 'Admin', decision_note: null }];
  let sick = [{ id: id(7101), employee_id: id(8), start_date: month + '-09', end_date: month + '-09', fit_note: false, rtw_done: false },
    { id: id(7102), employee_id: id(5), start_date: addD(month + '-01', -40), end_date: addD(month + '-01', -31), fit_note: true, rtw_done: true }];
  const allow = [{ employee_id: id(4), days: 28, updated_by: 'Admin' }, { employee_id: id(1), days: 28, updated_by: 'Policy (full time)' }, { employee_id: id(8), days: 14, updated_by: 'Policy (2.5 days a week)' }];
  let work = [{ employee_id: id(60), days_per_week: 3, usual_days: [1, 2, 3] }, { employee_id: id(8), days_per_week: 2.5, usual_days: null }];
  let policy = { ft_days: 28, ft_days_per_week: 5, deadline_day: 10, blackout_from: '12-20', blackout_to: '01-07', max_off_store: 1, max_off_retail: 1, decide_within_days: 7, office_bank_holidays: false };
  let bankHols = [{ date: month + '-25', name: 'Christmas Day' }, { date: month + '-28', name: 'Boxing Day (substitute day)' }, { date: (yr + 1) + '-01-01', name: 'New Year’s Day' }];
  let grps = groups.map((g) => ({ ...g })).concat(archived.map((g) => ({ ...g })));
  const history = [{ changed_by: 'Admin', changed_at: ago(3), action: 'edit', fields: ['job_title', 'location'] }, { changed_by: 'HR', changed_at: ago(60), action: 'added', fields: ['full_name'] }];
  const appr = () => hols.filter((h) => h.status === 'approved');
  const enrich = (list) => list.map((r) => ({ ...r, allowance: (allow.find((a) => a.employee_id === r.employee_id) || {}).days ?? null,
    used: appr().filter((h) => h.employee_id === r.employee_id && (h.type || 'holiday') === 'holiday').reduce((t, h) => t + h.days, 0),
    shift_days: new Set(shifts.filter((x) => x.employee_id === r.employee_id && x.shift_date >= r.start_date && x.shift_date <= r.end_date).map((x) => x.shift_date)).size,
    others: hols.filter((x) => x.id !== r.id && x.employee_id !== r.employee_id && ['approved', 'requested'].includes(x.status) && x.start_date <= r.end_date && x.end_date >= r.start_date) }));
  const pend = (from, to) => enrich(hols.filter((h) => h.status === 'requested' && (!from || h.end_date >= from) && (!to || h.start_date <= to)));
  page.on('pageerror', (e) => errors.push(name + ': ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(name + ': ' + m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.route('**/functions/v1/staff-app', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, body: 'ok' });
    const b = JSON.parse(route.request().postData() || '{}');
    const ok = (j) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(j) });
    if (b.action === 'status') return ok({ lock_set: mode !== 'setup' });
    if (b.action === 'unlock' || b.action === 'setup') return ok({ token: 'test-token', expires_at: '2030-01-01T00:00:00Z' });
    if (b.action === 'bootstrap') return ok({ employees: people, stores, groups: grps.filter((g) => g.active !== false), me_id: id(4), policy, bank_holidays: bankHols, work, pending_count: hols.filter((h) => h.status === 'requested').length });
    const full = (p) => ({ ...p, personal_mobile: '07000 000000', emergency_contact_name: 'Sam Example', emergency_contact_relationship: 'Sibling', skills: ['First Aid'] });
    if (b.action === 'get') return ok({ employee: full(people.find((p) => p.id === b.id)), history, work: work.find((w) => w.employee_id === b.id) || null });
    if (b.action === 'people_grid') return ok({ employees: people.map(full) });
    if (b.action === 'emp_save') {
      if (process.env.DUMP) console.log('emp_save', JSON.stringify(b));
      let p = people.find((x) => x.id === b.id);
      if (!p) { p = { id: id(800 + n++), employee_id: 'Y2K-' + (100 + n), active: true, role_status: 'Filled', line_manager_ids: [] }; people.push(p); }
      Object.assign(p, b.employee);
      return ok({ employee: full(p), history: [{ changed_by: 'Admin', changed_at: new Date().toISOString(), action: b.id ? 'edit' : 'added', fields: Object.keys(b.employee) }].concat(history), work: work.find((w) => w.employee_id === p.id) || null });
    }
    if (b.action === 'work_save') { work = work.filter((w) => w.employee_id !== b.employee_id).concat([{ employee_id: b.employee_id, days_per_week: b.days_per_week, usual_days: b.usual_days }]); return ok({ work }); }
    if (b.action === 'groups_all') return ok({ groups: grps });
    if (b.action === 'group_save') {
      if (process.env.DUMP) console.log('group_save', JSON.stringify(b));
      let g = grps.find((x) => x.id === b.id);
      if (!g) { g = { id: id(980 + n++), kind: 'team', store_id: null, member_ids: [], include_ids: [], exclude_ids: [], active: true, sort: 200 }; grps.push(g); }
      Object.assign(g, { name: b.name, rota_mode: b.rota_mode }, b.member_ids ? { member_ids: b.member_ids } : {}, b.include_ids ? { include_ids: b.include_ids, exclude_ids: b.exclude_ids } : {}, b.active !== undefined ? { active: b.active } : {});
      return ok({ groups: grps });
    }
    if (b.action === 'policy_save') { policy = { ...policy, ...b.policy }; return ok({ policy }); }
    if (b.action === 'bank_holidays') {
      if (b.add) bankHols = bankHols.filter((x) => x.date !== b.date).concat([{ date: b.date, name: b.name }]).sort((x, y) => x.date < y.date ? -1 : 1);
      if (b.remove) bankHols = bankHols.filter((x) => x.date !== b.date);
      return ok({ bank_holidays: bankHols });
    }
    if (b.action === 'allowances_apply') return ok({ filled: 5, skipped: [id(9)] });
    if (b.action === 'calendar_get') {
      const inR = (h) => h.start_date <= b.to && (h.end_date || b.to) >= b.from;
      return ok({ from: b.from, to: b.to, shifts: shifts.filter((x) => x.shift_date >= b.from && x.shift_date <= b.to), periods: periods.concat([{ id: id(8999), group_id: gid('Notting Hill'), start_date: firstMonday(mStart), end_date: addD(firstMonday(nextMonthStart(month)), -1), status: 'draft' }]).filter(inR),
        holidays: appr().filter(inR), sickness: sick.filter(inR), requests: hols.filter((h) => h.status === 'requested' && inR(h)) });
    }
    if (b.action === 'rota_board') {
      const st = firstMonday(b.month + '-01'), en = addD(firstMonday(nextMonthStart(b.month)), -1);
      return ok({ month: b.month, periods: [{ id: id(8990), group_id: gid('Notting Hill'), start_date: st, end_date: en, status: 'draft' }, { id: id(8991), group_id: gid('Stock team'), start_date: st, end_date: en, status: 'published' }],
        counts: { [gid('Notting Hill')]: 64, [gid('Stock team')]: 40 }, default_period: { start_date: st, end_date: en } });
    }
    if (b.action === 'emp_photo_url') return ok({ path: b.id + '/x.jpg', signedUrl: 'https://xotyvlaeuyujoqrtdxiy.supabase.co/storage/v1/object/upload/sign/x' });
    if (b.action === 'store_save') { const st = stores.find((x) => x.id === b.id); Object.assign(st, { kind: b.kind, address: b.address, postcode: b.postcode, opening_hours: b.opening_hours }); return ok({ stores }); }
    if (b.action === 'rota_get') {
      const ms = b.month + '-01', nms = nextMonthStart(b.month);
      const p = periods.find((x) => x.group_id === b.group_id && x.start_date >= addD(ms, -10) && x.start_date < addD(nms, -10)) ||
        { id: b.group_id === gid('Notting Hill') && b.month === month ? id(8999) : null, group_id: b.group_id, start_date: firstMonday(ms), end_date: addD(firstMonday(nms), -1), status: 'draft' };
      return ok({ group: groups.find((g) => g.id === b.group_id), period: p, shifts: shifts.filter((x) => x.group_id === b.group_id && x.shift_date >= p.start_date && x.shift_date <= p.end_date), setup: setups[b.group_id] || null,
        holidays: appr().filter((h) => h.start_date <= p.end_date && h.end_date >= p.start_date), sickness: sick.filter((k) => k.start_date <= p.end_date && (!k.end_date || k.end_date >= p.start_date)),
        requests: pend(p.start_date, p.end_date) });
    }
    if (b.action === 'rota_save') {
      shifts = shifts.filter((x) => !(x.group_id === b.group_id && x.shift_date >= b.start_date && x.shift_date <= b.end_date));
      b.shifts.forEach((x) => shifts.push({ ...x, id: id(6000 + n++), group_id: b.group_id, start_time: x.start_time + ':00', end_time: x.end_time + ':00' }));
      let p = periods.find((x) => x.group_id === b.group_id && Math.abs(new Date(x.start_date) - new Date(b.start_date)) <= 14 * 864e5);
      if (!p) { p = { id: id(8000 + n++), group_id: b.group_id, status: 'draft' }; periods.push(p); }
      Object.assign(p, { start_date: b.start_date, end_date: b.end_date });
      if (b.setup) setups[b.group_id] = b.setup;
      if (process.env.SAVE_JSON) fs.writeFileSync(process.env.SAVE_JSON, JSON.stringify(b));
      if (process.env.DUMP) console.log('rota_save', b.shifts.length, 'shifts', b.start_date, b.end_date, JSON.stringify(b.shifts[0]), 'planner:', JSON.stringify(b.setup && b.setup.planner), 'tool:', b.setup && b.setup.tool);
      return ok({ period: p, saved: b.shifts.length });
    }
    if (b.action === 'setup_save') { setups[b.group_id] = b.setup; if (process.env.DUMP) console.log('setup_save tool:', b.setup && b.setup.tool, 'keys:', Object.keys(b.setup || {}).join(',')); return ok({ ok: true }); }
    if (b.action === 'rota_publish') { let p = periods.find((x) => x.id === b.period_id); if (!p) { p = { id: b.period_id, group_id: gid('Notting Hill'), start_date: firstMonday(mStart), end_date: addD(firstMonday(nextMonthStart(month)), -1) }; periods.push(p); } p.status = b.publish ? 'published' : 'draft'; return ok({ period: p }); }
    if (b.action === 'holidays_get') return ok({ year: b.year, holidays: appr().filter((h) => h.start_date.slice(0, 4) <= String(b.year) && h.end_date.slice(0, 4) >= String(b.year)), sickness: sick, allowances: allow, pending: pend(null, null), recent });
    if (b.action === 'me_get') {
      const nh = { group_id: gid('Notting Hill'), start_date: firstMonday(mStart), end_date: addD(firstMonday(nextMonthStart(month)), -1) };
      return ok({ employee: people.find((x) => x.id === b.employee_id), year: b.year, allowance: (allow.find((a) => a.employee_id === b.employee_id) || {}).days ?? null,
        holidays: hols.filter((h) => h.employee_id === b.employee_id && h.status !== 'cancelled'), sickness: sick.filter((k) => k.employee_id === b.employee_id),
        shifts: shifts.filter((x) => x.employee_id === b.employee_id && x.shift_date >= b.from && x.shift_date <= b.to), published: [nh].concat(periods.filter((x) => x.status === 'published')),
        peers_off: hols.filter((h) => (b.peer_ids || []).includes(h.employee_id) && ['approved', 'requested'].includes(h.status)).map((h) => ({ start_date: h.start_date, end_date: h.end_date, status: h.status, type: h.type })) });
    }
    if (b.action === 'holiday_request') {
      if (process.env.DUMP) console.log('holiday_request', JSON.stringify(b));
      const h = { id: id(7400 + n++), employee_id: b.employee_id, start_date: b.start_date, end_date: b.end_date, days: b.days, note: b.note || null, type: b.type || 'holiday', status: 'requested', requested_at: new Date().toISOString() };
      hols.push(h); return ok({ holiday: h });
    }
    if (b.action === 'holiday_decide') {
      if (process.env.DUMP) console.log('holiday_decide', JSON.stringify(b));
      const h = hols.find((x) => x.id === b.id); h.status = b.approve ? 'approved' : 'declined'; h.decision_note = b.note || null; return ok({ holiday: h });
    }
    if (b.action === 'holiday_save') {
      if (process.env.DUMP) console.log('holiday_save', JSON.stringify(b));
      const h = { id: b.id || id(7200 + n++), employee_id: b.employee_id, start_date: b.start_date, end_date: b.end_date, days: b.days, type: b.type || 'holiday', note: b.note || null, status: 'approved' };
      hols = hols.filter((x) => x.id !== h.id).concat([h]); return ok({ holiday: h });
    }
    if (b.action === 'holiday_cancel') { hols = hols.filter((x) => x.id !== b.id); return ok({ ok: true }); }
    if (b.action === 'sick_save') { const k = { id: b.id || id(7300 + n++), employee_id: b.employee_id, start_date: b.start_date, end_date: b.end_date, fit_note: b.fit_note, rtw_done: !!b.rtw_done }; sick = sick.filter((x) => x.id !== k.id).concat([k]); return ok({ sickness: k }); }
    if (b.action === 'sick_delete') { sick = sick.filter((x) => x.id !== b.id); return ok({ ok: true }); }
    if (b.action === 'allowance_save') { if (process.env.DUMP) console.log('allowance_save', JSON.stringify(b)); return ok({ ok: true }); }
    if (b.action === 'person_rota') return ok({ shifts: shifts.filter((x) => x.employee_id === b.employee_id && x.shift_date >= b.from && x.shift_date <= b.to).sort((a, c) => a.shift_date < c.shift_date ? -1 : 1) });
    return ok({ ok: true });
  });
  await page.goto(base + '/');
  try { await steps(page); } catch (e) { errors.push(name + ' (step failed): ' + e.message.split('\n')[0]); }
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: /^(5|10|2[0-5])/.test(name) && !/form|reason|edit|add|leave/.test(name) });
  await browser.close();
  return errors;
}

const unlock = async (p) => { await p.fill('#pass', 'Correct-Horse-9-Battery'); await p.click('#gate-btn'); await p.waitForSelector('#me-body .me-head, #me-body .empty-note'); };
const toPeople = async (p) => { await unlock(p); await p.click('[data-tab="people"]'); await p.waitForSelector('.row'); };
const B = (p) => p.frameLocator('iframe.builder');
const toRota = async (p, groupName = 'Notting Hill') => {
  await unlock(p); await p.click('[data-tab="rota"]'); await p.waitForSelector('#r-group');
  await p.selectOption('#r-group', gid(groupName));
  if (groupName === 'Stock team' || groupName === 'Marketing') await p.waitForSelector('table.days, .empty-note');
  else await B(p).locator('#results').waitFor();
  await p.waitForTimeout(300);
};
const edit = async (p) => { await p.click('[data-act="edit"]'); await p.waitForTimeout(200); if (await p.$('iframe.builder')) await B(p).locator('#results').waitFor(); await p.waitForTimeout(300); };
const toPlanner = async (p, groupName) => {
  await toRota(p, groupName); await edit(p); await p.click('[data-tool="planner"]');
  await B(p).locator('#grid table.rota').first().waitFor(); await p.waitForTimeout(300);
};
const upload = async (p, buf, fname) => {
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('[data-act="upload"]')]);
  await fc.setFiles({ name: fname, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: buf });
};
const desk = { width: 1280, height: 800 }, phone = { width: 390, height: 844 };
const file = () => process.env.UPLOAD_FILE ? fs.readFileSync(process.env.UPLOAD_FILE) : sampleWorkbook();

const all = [];
all.push(...await run('setup', desk, '1-setup', async (p) => {
  await p.fill('#dir-pass', 'old-pass'); await p.fill('#pass', 'Short1!'); await p.fill('#pass2', 'Short1!');
}));
all.push(...await run('unlock', desk, '2-people', toPeople));
all.push(...await run('unlock', desk, '3-profile', async (p) => { await toPeople(p); await p.click('text=Cam Patel'); await p.waitForSelector('#p-rota table, #p-rota p'); }));
all.push(...await run('unlock', desk, '4-admin', async (p) => { await unlock(p); await p.click('[data-tab="admin"]'); await p.waitForSelector('.alist li'); }));
all.push(...await run('unlock', desk, '5-rota-saved', (p) => toRota(p)));
all.push(...await run('unlock', desk, '5a-rota-edit', async (p) => { await toRota(p); await edit(p); }));
all.push(...await run('unlock', desk, '5b-stock-days', (p) => toRota(p, 'Stock team')));
all.push(...await run('unlock', desk, '5b2-stock-edit', async (p) => {
  await toRota(p, 'Stock team'); await p.click('[data-act="edit"]'); await p.waitForSelector('table.days.editing');
  const cells = p.locator('table.days.editing td button[data-k]');
  for (const i of [0, 1, 2, 3, 4, 7, 8, 9]) await cells.nth(i).click();
  await p.click('[data-act="save"]'); await p.waitForTimeout(400);
}));
all.push(...await run('unlock', desk, '5c-rota-built', async (p) => {
  await toRota(p); await edit(p); await B(p).locator('#setup summary').click(); await B(p).locator('#generate').click(); await p.waitForTimeout(500);
  await p.click('[data-act="save"]'); await p.waitForTimeout(400);
}));
all.push(...await run('unlock', desk, '5d-rota-typed', async (p) => {
  await toRota(p); await edit(p); const c = B(p).locator('td.cell:not([draggable])').first(); await c.dblclick(); await B(p).locator('.typein input').fill('10-6'); await B(p).locator('.typein input').press('Enter'); await p.waitForTimeout(300);
}));
all.push(...await run('unlock', desk, '5e-upload-preview', async (p) => {
  await toRota(p, process.env.UPLOAD_GROUP || 'Notting Hill'); await edit(p); await upload(p, file(), 'Master rota.xlsx'); await p.waitForSelector('dialog[open]');
  if (process.env.UPLOAD_TAB) await p.selectOption('dialog select[name="t"]', process.env.UPLOAD_TAB);
  await p.click('dialog [type=submit]'); await p.waitForSelector('dialog[open] .namemap');
  if (process.env.DUMP) console.log(await p.evaluate(() => document.querySelector('dialog[open]').innerText));
}));
all.push(...await run('unlock', desk, '5f-uploaded', async (p) => {
  await toRota(p, process.env.UPLOAD_GROUP || 'Notting Hill'); await edit(p); await upload(p, file(), 'Master rota.xlsx'); await p.waitForSelector('dialog[open]');
  if (process.env.UPLOAD_TAB) await p.selectOption('dialog select[name="t"]', process.env.UPLOAD_TAB);
  await p.click('dialog [type=submit]'); await p.waitForSelector('dialog[open] .namemap');
  await p.click('dialog [type=submit]'); await p.waitForTimeout(600);
  await p.click('[data-act="save"]'); await p.waitForTimeout(500);
}));
all.push(...await run('unlock', desk, '5g-rota-published', async (p) => { await toRota(p); await p.click('[data-act="publish"]'); await p.waitForTimeout(400); }));
all.push(...await run('unlock', desk, '5h-planner', (p) => toPlanner(p)));
all.push(...await run('unlock', desk, '5i-planner-typed', async (p) => {
  await toPlanner(p);
  const empty = B(p).locator('td.cell input[value=""]');
  await empty.nth(0).fill('9-5'); await empty.nth(3).fill('H'); await p.waitForTimeout(200);
  await p.click('[data-act="save"]'); await p.waitForTimeout(500);
  await p.click('[data-tool="builder"]'); await B(p).locator('#results').waitFor(); await p.waitForTimeout(300);
  await p.click('[data-tool="planner"]'); await B(p).locator('#grid table.rota').first().waitFor(); await p.waitForTimeout(300);
  const vals = await B(p).locator('td.cell input').evaluateAll((els) => els.map((e) => e.value).filter(Boolean));
  if (!vals.includes('H') || !vals.includes('09:00-17:00')) throw new Error('planner lost cells: ' + vals.join(' '));
  if (process.env.DUMP) console.log('planner cells after round trip:', vals.length, vals.slice(0, 6).join(' '));
}));
all.push(...await run('unlock', desk, '5j-planner-view', async (p) => {
  await toPlanner(p); await p.click('[data-act="done"]'); await B(p).locator('#grid table.rota').first().waitFor(); await p.waitForTimeout(400);
}));
const toCalendar = async (p) => { await unlock(p); await p.click('[data-tab="holiday"]'); await p.waitForSelector('#h-body .card, #h-body .empty-note'); await p.click('[data-view="calendar"]'); await p.waitForSelector('table.hol'); };
all.push(...await run('unlock', desk, '10-holiday', toCalendar));
all.push(...await run('unlock', desk, '10b-holiday-add', async (p) => {
  await toCalendar(p);
  await p.locator('table.hol td button[data-new]').nth(40).click(); await p.waitForSelector('dialog[open]');
  await p.locator('dialog input[name="b"]').fill(month + '-12'); await p.locator('dialog input[name="b"]').dispatchEvent('change');
  await p.click('dialog [type=submit]'); await p.waitForTimeout(500);
}));
all.push(...await run('unlock', phone, '6-phone-people', toPeople));
all.push(...await run('unlock', phone, '6b-phone-filters', async (p) => { await toPeople(p); await p.click('#pfbtn'); await p.waitForSelector('#ploc', { state: 'visible' }); await p.selectOption('#ploc', 'Notting Hill'); await p.waitForSelector('#pfcount:text("1")'); }));
all.push(...await run('unlock', phone, '7-phone-profile', async (p) => { await toPeople(p); await p.click('text=Dani Okoro'); await p.waitForSelector('#p-rota table, #p-rota p'); }));
all.push(...await run('unlock', phone, '8-phone-rota', (p) => toRota(p)));
all.push(...await run('unlock', phone, '11-phone-holiday', toCalendar));
all.push(...await run('unlock', desk, '9-name-opens-profile', async (p) => { await toRota(p); await B(p).locator('a.plink').first().click(); await p.waitForSelector('.head'); }));
// My page and holiday requests
all.push(...await run('unlock', desk, '12-my-page', async (p) => { await unlock(p); await p.waitForSelector('.me-days'); }));
all.push(...await run('unlock', desk, '12b-request-form', async (p) => {
  await unlock(p); await p.click('[data-x="ask"]'); await p.waitForSelector('dialog[open]');
  const later = addD(month + '-01', 40);
  await p.locator('dialog input[name="a"]').fill(later); await p.locator('dialog input[name="a"]').dispatchEvent('change');
  await p.locator('dialog input[name="b"]').fill(addD(later, 4)); await p.locator('dialog input[name="b"]').dispatchEvent('change');
  await p.locator('dialog textarea').fill('Trip home');
}));
all.push(...await run('unlock', desk, '12c-requested', async (p) => {
  await unlock(p); await p.click('[data-x="ask"]'); await p.waitForSelector('dialog[open]');
  const d = month + '-28';
  await p.locator('dialog input[name="a"]').fill(d); await p.locator('dialog input[name="a"]').dispatchEvent('change');
  await p.click('dialog [type=submit]'); await p.waitForSelector('.me-list .chip.warn'); await p.waitForTimeout(300);
}));
all.push(...await run('unlock', phone, '12d-phone-my-page', async (p) => { await unlock(p); await p.waitForSelector('.me-days'); }));
all.push(...await run('unlock', desk, '10c-holiday-requests', async (p) => { await unlock(p); await p.click('[data-tab="holiday"]'); await p.waitForSelector('.card.reqs .req'); }));
all.push(...await run('unlock', desk, '10d-holiday-approved', async (p) => {
  await unlock(p); await p.click('[data-tab="holiday"]'); await p.waitForSelector('.card.reqs .req');
  await p.locator('.card.reqs [data-decide$=":1"]').first().click(); await p.waitForTimeout(500);
  if (await p.locator('.card.reqs .req').count() !== 1) throw new Error('approved request still listed');
}));
all.push(...await run('unlock', desk, '5k-rota-request', async (p) => { await toRota(p); await p.waitForSelector('#rota-reqs .req'); }));
all.push(...await run('unlock', desk, '5l-rota-approve', async (p) => {
  await toRota(p); await p.click('#rota-reqs [data-decide$=":1"]'); await B(p).locator('#results').waitFor(); await p.waitForTimeout(500);
  if (await p.locator('#rota-reqs .req').count()) throw new Error('request still showing after approve');
}));
all.push(...await run('unlock', desk, '5m-stock-request', (p) => toRota(p, 'Stock team')));
// v2: people grid, org chart and profile editing
const toView = async (p, v, sel) => { await toPeople(p); await p.click('[data-view="' + v + '"]'); await p.waitForSelector(sel); await p.waitForTimeout(200); };
all.push(...await run('unlock', desk, '20-people-grid', (p) => toView(p, 'grid', 'table.dir')));
all.push(...await run('unlock', desk, '20b-grid-edit', async (p) => {
  await toView(p, 'grid', 'table.dir'); await p.locator('table.dir td.edit[data-key="job_title"]').nth(1).click(); await p.waitForSelector('table.dir td.edit input');
  await p.locator('table.dir td.edit input').fill('Senior Sales Assistant'); await p.keyboard.press('Enter'); await p.waitForTimeout(400);
  if (!(await p.locator('table.dir').innerText()).includes('Senior Sales Assistant')) throw new Error('grid edit not shown');
  await p.click('[data-x="cols"]'); await p.waitForSelector('.colmenu:not([hidden])');
}));
all.push(...await run('unlock', desk, '21-org-chart', (p) => toView(p, 'org', '.org')));
all.push(...await run('unlock', desk, '21b-org-expanded', async (p) => { await toView(p, 'org', '.org'); await p.click('[data-orgall="open"]'); await p.waitForTimeout(300); }));
all.push(...await run('unlock', phone, '21c-phone-org', (p) => toView(p, 'org', '.org')));
all.push(...await run('unlock', phone, '21e-phone-org-search', async (p) => { await toView(p, 'org', '.org'); await p.fill('#pq', 'Leeds'); await p.waitForSelector('.oc.hit'); await p.waitForTimeout(300); }));
all.push(...await run('unlock', phone, '21d-phone-org-open', async (p) => { await toView(p, 'org', '.org'); await p.click('[data-orgall="open"]'); await p.waitForTimeout(300); }));
all.push(...await run('unlock', desk, '22-profile-edit', async (p) => {
  await toPeople(p); await p.click('text=Cam Patel'); await p.waitForSelector('[data-p="edit"]'); await p.click('[data-p="edit"]'); await p.waitForSelector('.pform');
  await p.locator('.mgrs input').fill('Eli'); await p.waitForSelector('.mgr-list li[data-id]');
}));
all.push(...await run('unlock', desk, '22b-profile-saved', async (p) => {
  await toPeople(p); await p.click('text=Cam Patel'); await p.waitForSelector('[data-p="edit"]'); await p.click('[data-p="edit"]'); await p.waitForSelector('.pform');
  await p.fill('.pform input[name="preferred_name"]', 'Cammy'); await p.check('.pform input[name="ud"][value="1"]');
  await p.click('.pform [type=submit]'); await p.waitForSelector('[data-p="edit"]'); await p.waitForTimeout(300);
  if (!(await p.locator('#panel').innerText()).includes('Cammy')) throw new Error('profile save not shown');
}));
all.push(...await run('unlock', desk, '22c-add-person', async (p) => { await toPeople(p); await p.click('#padd'); await p.waitForSelector('.pform'); }));
// v2: company calendar and office teams
const toOverview = async (p) => { await unlock(p); await p.click('[data-tab="rota"]'); await p.waitForSelector('table.ov'); await p.waitForTimeout(300); };
all.push(...await run('unlock', desk, '23-rota-everyone-week', toOverview));
all.push(...await run('unlock', desk, '23b-rota-everyone-month', async (p) => { await toOverview(p); await p.click('[data-m="month"]'); await p.waitForSelector('.ov-wrap.month'); await p.waitForTimeout(300); }));
all.push(...await run('unlock', desk, '23c-rota-head-office', async (p) => { await toOverview(p); await p.selectOption('#r-group', 'office'); await p.waitForSelector('table.ov'); await p.waitForTimeout(300); }));
all.push(...await run('unlock', desk, '23d-marketing-time-off', (p) => toRota(p, 'Marketing')));
all.push(...await run('unlock', phone, '23e-phone-rota-everyone', toOverview));
// v2: time off views
const toTimeOff = async (p, v) => { await unlock(p); await p.click('[data-tab="holiday"]'); await p.waitForSelector('#h-body .card, #h-body .empty-note'); if (v) { await p.click('[data-view="' + v + '"]'); await p.waitForTimeout(300); } };
all.push(...await run('unlock', desk, '24-time-off-requests', (p) => toTimeOff(p)));
all.push(...await run('unlock', desk, '24b-decline-reason', async (p) => {
  await toTimeOff(p); await p.locator('.card.reqs [data-decide$=":0"]').first().click(); await p.waitForSelector('dialog[open] textarea');
  await p.fill('dialog[open] textarea', 'Someone else at the shop is already off then.');
}));
all.push(...await run('unlock', desk, '24c-balances', (p) => toTimeOff(p, 'balances')));
all.push(...await run('unlock', desk, '24d-sickness', (p) => toTimeOff(p, 'sickness')));
all.push(...await run('unlock', desk, '24e-person-time-off', async (p) => { await unlock(p); await p.evaluate(() => { location.hash = '#holiday?view=calendar&person=' + '00000000-0000-4000-8000-000000000004'; }); await p.waitForSelector('.person-card'); await p.waitForTimeout(300); }));
all.push(...await run('unlock', desk, '24f-add-other-leave', async (p) => { await toCalendar(p); await p.click('#h-add'); await p.waitForSelector('dialog[open]'); await p.selectOption('dialog select[name="type"]', 'medical').catch(() => {}); }));
// v2: admin
const toAdmin = async (p, sec, sel) => { await unlock(p); await p.click('[data-tab="admin"]'); await p.waitForSelector('.admin-nav'); if (sec) await p.click('[data-sec="' + sec + '"]'); await p.waitForSelector(sel || '.admin-body .card'); await p.waitForTimeout(200); };
all.push(...await run('unlock', desk, '25b-admin-team-form', async (p) => { await toAdmin(p, null, '.alist li'); await p.locator('[data-edit="' + gid('Marketing') + '"]').click(); await p.waitForSelector('dialog[open] .gform'); }));
all.push(...await run('unlock', desk, '25c-admin-shop-form', async (p) => { await toAdmin(p, null, '.alist li'); await p.locator('[data-edit="' + gid('Notting Hill') + '"]').click(); await p.waitForSelector('dialog[open] .gform'); }));
all.push(...await run('unlock', desk, '25d-admin-shops', (p) => toAdmin(p, 'shops', '.alist li')));
all.push(...await run('unlock', desk, '25e-admin-store-form', async (p) => { await toAdmin(p, 'shops', '.alist li'); await p.locator('[data-store]').nth(2).click(); await p.waitForSelector('dialog[open] .hours'); await p.fill('dialog input[name="o_mon"]', '11:00'); await p.fill('dialog input[name="c_mon"]', '19:00'); await p.click('dialog [data-x="copy"]'); }));
all.push(...await run('unlock', desk, '25f-admin-rules', (p) => toAdmin(p, 'rules', '#pol')));
all.push(...await run('unlock', desk, '25g-admin-bank', (p) => toAdmin(p, 'bank', '#bh-add')));
all.push(...await run('unlock', desk, '25h-admin-work', (p) => toAdmin(p, 'work', 'table.wp')));
all.push(...await run('unlock', phone, '25i-phone-admin', (p) => toAdmin(p, null, '.alist li')));
all.push(...await run('unlock', phone, '25j-phone-grid', (p) => toView(p, 'grid', 'table.dir')));
console.log(all.length ? 'ERRORS:\n' + all.join('\n') : 'no page errors');
