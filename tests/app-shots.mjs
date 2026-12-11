// Screenshots of every level on a computer and a phone, against the real function running locally on a
// made-up company (tests/api/serve.ts). No real data. Run, from the repo folder:
//   deno run ... tests/api/serve.ts &          (the function, on 127.0.0.1:8787)
//   python3 -m http.server 8123 &              (the app's files)
//   node tests/app-shots.mjs [out-dir] [only,these,names]
import { chromium } from 'playwright';
import fs from 'fs';

const out = process.argv[2] || '/tmp/app-shots';
const only = (process.argv[3] || process.env.ONLY || '').split(',').filter(Boolean);
const base = 'http://localhost:8123';
const API = 'https://xotyvlaeuyujoqrtdxiy.supabase.co/functions/v1/staff-app-v2';
const T = JSON.parse(fs.readFileSync(process.env.TOKENS_FILE || '/tmp/y2k-tokens.json', 'utf8'));
fs.mkdirSync(out, { recursive: true });

const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
const DESK = { viewport: { width: 1360, height: 900 }, deviceScaleFactor: 1 };
const NH = { latitude: 51.51505, longitude: -0.20495 };            // at the (made-up) Notting Hill pin
const AWAY = { latitude: 51.5150, longitude: -0.1850 };             // about 1.4 km away

const shots = [
  // name, who (token key or null), device, hash, options
  ['signin-phone', null, PHONE, ''],
  ['signin-desk', null, DESK, ''],
  ['invite-phone', null, PHONE, '#invite=invite-theo-local-code-0123456789abcdef'],
  ['admin-today', 'passcode', DESK, '#today'],
  ['admin-access', 'passcode', DESK, '#admin?sec=access'],
  ['admin-access-invite', 'passcode', DESK, '#admin?sec=access', { click: 'button.btn.small.primary[data-acc]' }],
  ['admin-payroll', 'passcode', DESK, '#payroll'],
  ['admin-pay', 'passcode', DESK, '#pay'],
  ['admin-timesheets', 'passcode', DESK, '#timesheets'],
  ['admin-people', 'passcode', DESK, '#people?view=cards'],
  ['admin-viewas-dani', 'passcode', PHONE, '#me', { viewAs: 'Dani' }],
  ['admin-shops', 'passcode', DESK, '#admin?sec=shops'],
  ['admin-shops-phone', 'passcode', PHONE, '#admin?sec=shops'],
  ['admin-shop-edit-phone', 'passcode', PHONE, '#admin?sec=shops', { click: '[data-store]' }],
  ['admin-teams', 'passcode', DESK, '#admin?sec=teams'],
  ['admin-roles', 'passcode', DESK, '#admin?sec=roles'],
  ['admin-roles-phone', 'passcode', PHONE, '#admin?sec=roles'],
  ['admin-rules', 'passcode', DESK, '#admin?sec=rules'],
  ['admin-leave', 'passcode', DESK, '#admin?sec=leave'],
  ['admin-leave-phone', 'passcode', PHONE, '#admin?sec=leave'],
  ['admin-bank', 'passcode', DESK, '#admin?sec=bank'],
  ['admin-clock', 'passcode', DESK, '#admin?sec=clock'],
  ['admin-profile-phone', 'passcode', PHONE, '#admin?sec=profile'],
  ['hr-today-phone', 'Bea', PHONE, '#today'],
  ['manager-team', 'Cam', PHONE, '#team'],
  ['manager-timesheets-phone', 'Cam', PHONE, '#timesheets'],
  ['manager-timesheets', 'Cam', DESK, '#timesheets'],
  ['manager-rota', 'Cam', DESK, '#rota'],
  ['manager-holiday', 'Cam', DESK, '#holiday'],
  ['staff-me', 'Dani', PHONE, '#me'],
  ['staff-clock-in', 'Dani', PHONE, '#clock', { geo: NH }],
  ['staff-clock-kit', 'Kit', PHONE, '#clock', { geo: NH }],
  ['staff-clock-away', 'Kit', PHONE, '#clock', { geo: AWAY }],
  ['staff-clock-offline', 'Kit', PHONE, '#clock', { geo: AWAY, offline: true }],
  ['staff-people', 'Dani', PHONE, '#people'],
  ['staff-rota', 'Dani', PHONE, '#rota'],
  ['staff-timeoff', 'Dani', PHONE, '#holiday'],
  ['staff-notes', 'Dani', PHONE, '#me', { click: '#bell' }],
  ['staff-details', 'Dani', PHONE, '#me?edit=1'],
  ['manager-more', 'Cam', PHONE, '#team', { click: '[data-more]' }],
  ['stock-me', 'Jules', PHONE, '#me'],
  ['stock-clock', 'Jules', PHONE, '#clock', { geo: { latitude: 51.5560, longitude: -0.2140 } }],
];

const browser = await chromium.launch();
const errors = [];
for (const [name, who, dev, hash, opt = {}] of shots) {
  if (only.length && !only.includes(name)) continue;
  const ctx = await browser.newContext({ ...dev, geolocation: opt.geo, permissions: opt.geo ? ['geolocation'] : [], timezoneId: 'Europe/London', locale: 'en-GB' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  await page.route(API, async (route) => {
    if (opt.offline && route.request().postDataJSON().action !== 'bootstrap') { await route.abort('internetdisconnected'); return; }
    const res = await route.fetch({ url: 'http://127.0.0.1:8787/' });
    await route.fulfill({ response: res });
  });
  const tok = who ? T[who] : '';
  const viewAs = opt.viewAs ? JSON.stringify({ id: T.ids[opt.viewAs], level: '' }) : '';
  await page.addInitScript(([t, v]) => {
    try { if (t) localStorage.setItem('staff.token', t); if (v) sessionStorage.setItem('staff.viewas', v); } catch (e) { /* */ }
  }, [tok, viewAs]);
  await page.goto(base + '/index.html' + hash);
  await page.waitForTimeout(1200);
  if (opt.click) { await page.click(opt.click).catch((e) => errors.push(`${name}: click ${e.message.split('\n')[0]}`)); await page.waitForTimeout(700); }
  if (opt.offline) {
    await page.click('#c-btn').catch((e) => errors.push(`${name}: clock ${e.message.split('\n')[0]}`));
    await page.waitForTimeout(700);
  }
  await page.screenshot({ path: `${out}/${name}.png`, fullPage: dev === DESK });
  if (dev === PHONE) await page.screenshot({ path: `${out}/${name}-full.png`, fullPage: true });
  await ctx.close();
}
await browser.close();
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no page errors');
