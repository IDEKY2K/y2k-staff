// Screenshots of the staff app on mocked API data. Run: node tests/shots.mjs <served-url> <out-dir>
// No real data is used: every person below is made up.
import { chromium } from 'playwright';

const base = process.argv[2] || 'http://localhost:8123';
const out = process.argv[3] || '/tmp/shots';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stores = ['Cricklewood', 'Brick Lane Mens', 'Brick Lane Womens', 'Brighton', 'Leeds', 'London Fields', 'Mssy', 'Notting Hill']
  .map((name, i) => ({ id: id(900 + i), name, lat: i === 0 ? 51.556 : null, lng: i === 0 ? -0.214 : null, radius_m: 150, sort: i + 1, active: true }));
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
people.push({ id: id(50), employee_id: 'Y2K-050', full_name: null, job_title: 'Store Manager', location: 'Brighton', line_manager_ids: [id(1)], role_status: 'Hiring', active: true });
people.push({ id: id(51), employee_id: 'Y2K-051', full_name: 'Hal Price', job_title: 'Sales Assistant', location: 'Leeds', line_manager_ids: [id(6)], role_status: 'Filled', active: false });

async function run(mode, viewport, name, steps) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/functions/v1/staff-app', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, body: 'ok' });
    const b = JSON.parse(route.request().postData() || '{}');
    const ok = (j) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(j) });
    if (b.action === 'status') return ok({ lock_set: mode !== 'setup' });
    if (b.action === 'unlock' || b.action === 'setup') return ok({ token: 'test-token', expires_at: '2030-01-01T00:00:00Z' });
    if (b.action === 'bootstrap') return ok({ employees: people, stores });
    if (b.action === 'get') return ok({ employee: { ...people.find((p) => p.id === b.id), employment_type: 'Permanent', working_pattern: 'Full-time', personal_mobile: '07000 000000', emergency_contact_name: 'Sam Example', emergency_contact_relationship: 'Sibling', skills: ['First Aid'] } });
    if (b.action === 'store_save') return ok({ stores });
    return ok({ ok: true });
  });
  await page.goto(base + '/');
  await steps(page);
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: false });
  await browser.close();
  return errors;
}

const all = [];
all.push(...await run('setup', { width: 1280, height: 800 }, '1-setup', async (p) => {
  await p.fill('#dir-pass', 'old-pass'); await p.fill('#pass', 'Short1!'); await p.fill('#pass2', 'Short1!');
}));
all.push(...await run('unlock', { width: 1280, height: 800 }, '2-people', async (p) => {
  await p.fill('#pass', 'Correct-Horse-9-Battery'); await p.click('#gate-btn'); await p.waitForSelector('.row');
}));
all.push(...await run('unlock', { width: 1280, height: 800 }, '3-profile', async (p) => {
  await p.fill('#pass', 'Correct-Horse-9-Battery'); await p.click('#gate-btn'); await p.waitForSelector('.row');
  await p.click('text=Cam Patel'); await p.waitForSelector('.head');
}));
all.push(...await run('unlock', { width: 1280, height: 800 }, '4-admin', async (p) => {
  await p.fill('#pass', 'Correct-Horse-9-Battery'); await p.click('#gate-btn'); await p.waitForSelector('.row');
  await p.click('[data-tab="admin"]'); await p.waitForSelector('#stores tr');
}));
all.push(...await run('unlock', { width: 1280, height: 800 }, '5-rota-soon', async (p) => {
  await p.fill('#pass', 'Correct-Horse-9-Battery'); await p.click('#gate-btn'); await p.waitForSelector('.row');
  await p.click('[data-tab="rota"]');
}));
all.push(...await run('unlock', { width: 390, height: 844 }, '6-phone-people', async (p) => {
  await p.fill('#pass', 'Correct-Horse-9-Battery'); await p.click('#gate-btn'); await p.waitForSelector('.row');
}));
all.push(...await run('unlock', { width: 390, height: 844 }, '7-phone-profile', async (p) => {
  await p.fill('#pass', 'Correct-Horse-9-Battery'); await p.click('#gate-btn'); await p.waitForSelector('.row');
  await p.click('text=Dani Okoro'); await p.waitForSelector('.head');
}));
console.log(all.length ? 'ERRORS:\n' + all.join('\n') : 'no page errors');
