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


const pad = (n) => String(n).padStart(2, '0');
const isoD = (d) => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
const addD = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return isoD(d); };
const now = new Date();
const month = now.getFullYear() + '-' + pad(now.getMonth() + 1);
const mStart = month + '-01';
const mEnd = isoD(new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 0)));
const store = (n) => stores.find((s) => s.name === n).id;

// Made-up shifts for Notting Hill this month: one person works 7 days in a row so a warning shows.
function seedShifts() {
  const out = []; let n = 0;
  const nh = people.filter((p) => p.location === 'Notting Hill' && p.active && p.full_name);
  for (let d = mStart; d <= mEnd; d = addD(d, 1)) {
    const dow = new Date(d + 'T00:00:00Z').getUTCDay();
    nh.forEach((p, i) => {
      const works = i === 0 ? d <= addD(mStart, 6) || (dow + i) % 3 !== 0 : (dow + i) % 3 !== 0;
      if (works) out.push({ id: id(5000 + n++), store_id: store('Notting Hill'), employee_id: p.id, shift_date: d, start_time: i % 2 ? '11:00:00' : '09:30:00', end_time: i % 2 ? '19:30:00' : '18:00:00', break_minutes: 30, note: null });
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
  let shifts = seedShifts(), periods = [], n = 0;
  page.on('pageerror', (e) => errors.push(name + ': ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(name + ': ' + m.text()); });
  page.on('dialog', (d) => d.dismiss());
  await page.route('**/functions/v1/staff-app', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, body: 'ok' });
    const b = JSON.parse(route.request().postData() || '{}');
    const ok = (j) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(j) });
    if (b.action === 'status') return ok({ lock_set: mode !== 'setup' });
    if (b.action === 'unlock' || b.action === 'setup') return ok({ token: 'test-token', expires_at: '2030-01-01T00:00:00Z' });
    if (b.action === 'bootstrap') return ok({ employees: people, stores });
    if (b.action === 'get') return ok({ employee: { ...people.find((p) => p.id === b.id), employment_type: 'Permanent', working_pattern: 'Full-time', personal_mobile: '07000 000000', emergency_contact_name: 'Sam Example', emergency_contact_relationship: 'Sibling', skills: ['First Aid'] } });
    if (b.action === 'store_save' || b.action === 'rules_save') return ok({ stores });
    if (b.action === 'rota_get') {
      const ms = b.month + '-01', me = isoD(new Date(Date.UTC(+b.month.slice(0, 4), +b.month.slice(5, 7), 0)));
      const p = periods.find((x) => x.store_id === b.store_id && x.start_date >= addD(ms, -7) && x.start_date <= addD(me, -7)) || { id: null, store_id: b.store_id, start_date: ms, end_date: me, status: 'draft' };
      const sh = shifts.filter((x) => x.store_id === b.store_id && x.shift_date >= addD(p.start_date, -7) && x.shift_date <= addD(p.end_date, 7));
      return ok({ period: p, shifts: sh, elsewhere: [] });
    }
    if (b.action === 'period_save') {
      let p = periods.find((x) => x.id === b.id);
      if (!p) { p = { id: id(8000 + n++), store_id: b.store_id, status: 'draft' }; periods.push(p); }
      Object.assign(p, { start_date: b.start_date, end_date: b.end_date }); if (b.publish != null) p.status = b.publish ? 'published' : 'draft';
      return ok({ period: p });
    }
    if (b.action === 'shift_save') { const sh = { ...b, id: b.id || id(7000 + n++), start_time: b.start_time + ':00', end_time: b.end_time + ':00' }; delete sh.action; shifts = shifts.filter((x) => x.id !== sh.id).concat([sh]); return ok({ shift: sh }); }
    if (b.action === 'shift_delete') { shifts = shifts.filter((x) => x.id !== b.id); return ok({ ok: true }); }
    if (b.action === 'rota_import') {
      if (b.replace_from) shifts = shifts.filter((x) => !(x.store_id === b.store_id && x.shift_date >= b.replace_from && x.shift_date <= b.replace_to));
      b.shifts.forEach((x) => shifts.push({ ...x, id: id(6000 + n++), store_id: b.store_id, start_time: x.start_time + ':00', end_time: x.end_time + ':00' }));
      if (b.set_period) { let p = periods.find((x) => x.store_id === b.store_id && Math.abs(new Date(x.start_date) - new Date(b.set_period.start_date)) <= 14 * 864e5); if (!p) { p = { id: id(8000 + n++), store_id: b.store_id, status: 'draft' }; periods.push(p); } Object.assign(p, b.set_period); }
      return ok({ saved: b.shifts.length });
    }
    if (b.action === 'person_rota') return ok({ shifts: shifts.filter((x) => x.employee_id === b.employee_id && x.shift_date >= b.from && x.shift_date <= b.to).sort((a, c) => a.shift_date < c.shift_date ? -1 : 1) });
    return ok({ ok: true });
  });
  await page.goto(base + '/');
  await steps(page);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: false });
  await browser.close();
  return errors;
}

const unlock = async (p) => { await p.fill('#pass', 'Correct-Horse-9-Battery'); await p.click('#gate-btn'); await p.waitForSelector('.row'); };
const toRota = async (p, storeName = 'Notting Hill') => {
  await unlock(p); await p.click('[data-tab="rota"]'); await p.waitForSelector('#r-store');
  await p.selectOption('#r-store', { label: storeName }); await p.waitForSelector('table.rota, #rota-body p');
};
const upload = async (p, buf, fname) => {
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('[data-act="upload"]')]);
  await fc.setFiles({ name: fname, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: buf });
};
const desk = { width: 1280, height: 800 }, phone = { width: 390, height: 844 };

const all = [];
all.push(...await run('setup', desk, '1-setup', async (p) => {
  await p.fill('#dir-pass', 'old-pass'); await p.fill('#pass', 'Short1!'); await p.fill('#pass2', 'Short1!');
}));
all.push(...await run('unlock', desk, '2-people', unlock));
all.push(...await run('unlock', desk, '3-profile', async (p) => { await unlock(p); await p.click('text=Cam Patel'); await p.waitForSelector('#p-rota table, #p-rota p'); }));
all.push(...await run('unlock', desk, '4-admin', async (p) => { await unlock(p); await p.click('[data-tab="admin"]'); await p.waitForSelector('#stores tr'); }));
all.push(...await run('unlock', desk, '5-rota-manager', (p) => toRota(p)));
all.push(...await run('unlock', desk, '5b-rota-cell', async (p) => { await toRota(p); await p.click('td.cell:not(.on) button'); await p.waitForSelector('dialog[open]'); await p.fill('dialog input[name="shift"]', '10-6'); }));
all.push(...await run('unlock', desk, '5c-rota-staff', async (p) => { await toRota(p); await p.click('[data-act="publish"]'); await p.waitForTimeout(150); await p.click('[data-mode="staff"]'); }));
all.push(...await run('unlock', desk, '5d-upload-tab', async (p) => { await toRota(p); await upload(p, process.env.UPLOAD_FILE ? fs.readFileSync(process.env.UPLOAD_FILE) : sampleWorkbook(), 'Master rota.xlsx'); await p.waitForSelector('dialog[open]'); }));
all.push(...await run('unlock', desk, '5e-upload-preview', async (p) => {
  await toRota(p, process.env.UPLOAD_STORE || 'Notting Hill');
  await upload(p, process.env.UPLOAD_FILE ? fs.readFileSync(process.env.UPLOAD_FILE) : sampleWorkbook(), 'Master rota.xlsx');
  await p.waitForSelector('dialog[open]');
  if (process.env.UPLOAD_TAB) await p.selectOption('dialog select[name="t"]', process.env.UPLOAD_TAB);
  await p.click('dialog [type=submit]'); await p.waitForSelector('dialog[open] .namemap');
  if (process.env.DUMP) console.log(await p.evaluate(() => document.querySelector('dialog[open]').innerText));
}));
all.push(...await run('unlock', desk, '5f-uploaded', async (p) => {
  await toRota(p, process.env.UPLOAD_STORE || 'Notting Hill');
  await upload(p, process.env.UPLOAD_FILE ? fs.readFileSync(process.env.UPLOAD_FILE) : sampleWorkbook(), 'Master rota.xlsx');
  await p.waitForSelector('dialog[open]');
  if (process.env.UPLOAD_TAB) await p.selectOption('dialog select[name="t"]', process.env.UPLOAD_TAB);
  await p.click('dialog [type=submit]'); await p.waitForSelector('dialog[open] .namemap');
  await p.click('dialog [type=submit]'); await p.waitForSelector('dialog[open]', { state: 'detached' }); await p.waitForSelector('table.rota');
  if (process.env.DUMP) console.log(await p.evaluate(() => document.querySelector('#rota-tools').innerText + '\n' + document.querySelector('table.rota').innerText.slice(0, 3000)));
}));
all.push(...await run('unlock', phone, '6-phone-people', unlock));
all.push(...await run('unlock', phone, '7-phone-profile', async (p) => { await unlock(p); await p.click('text=Dani Okoro'); await p.waitForSelector('#p-rota table, #p-rota p'); }));
all.push(...await run('unlock', phone, '8-phone-rota', (p) => toRota(p)));
console.log(all.length ? 'ERRORS:\n' + all.join('\n') : 'no page errors');
