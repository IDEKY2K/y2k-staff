import { createRequire } from 'module'; const require = createRequire(import.meta.url);
const { chromium } = require('playwright'); import fs from 'fs';
const T = JSON.parse(fs.readFileSync('/tmp/y2k-tokens.json','utf8'));
const API = 'https://xotyvlaeuyujoqrtdxiy.supabase.co/functions/v1/staff-app-v2';
// Add cover, end to end, on the made-up company (tests/api/serve.ts on 8787, the app's files on 8123).
fs.mkdirSync('/tmp/shots-k', { recursive: true });
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const b = await chromium.launch();
async function open(who, hash, phone) {
  const ctx = await b.newContext(phone ? { viewport:{width:390,height:844}, isMobile:true, hasTouch:true } : { viewport:{width:1360,height:900} });
  await ctx.route(API, async r => { const x = await r.fetch({ url:'http://127.0.0.1:8787/' }); await r.fulfill({ response:x }); });
  await ctx.addInitScript(([t]) => { localStorage.setItem('staff.token', t); localStorage.setItem('staff.rota.overview', 'month'); }, [T[who]]);
  const pg = await ctx.newPage(); pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message)); pg.on('dialog', d => d.accept());
  await pg.goto('http://localhost:8123/index.html' + hash); await pg.waitForLoadState('networkidle'); await pg.waitForTimeout(500);
  return pg;
}
const NH = T.groups['Notting Hill'], BLW = T.groups['Brick Lane Womens'];
// 1. the Notting Hill manager adds cover from Brick Lane Womens
let pg = await open('Cam', '#rota?group=' + NH);
const before = await pg.locator('table.ov tbody tr').count();
ok(await pg.locator('[data-act="cover"]').count() === 1, 'manager has Add cover');
await pg.click('[data-act="cover"]');
const day = await pg.inputValue('dialog input[name=day]');
await pg.selectOption('dialog select[name=who]', T.ids.Mia);
await pg.fill('dialog input[name=a]', '11:00'); await pg.fill('dialog input[name=b]', '19:30'); await pg.fill('dialog input[name=brk]', '30');
await pg.click('dialog button[type=submit]'); await pg.waitForTimeout(1200);
ok(await pg.locator('tr.also').count() === 1, 'divider shows after adding cover');
const row = pg.locator('table.ov tbody tr', { hasText: 'Cover · based at Brick Lane Womens' });
ok(await pg.locator('tr.also ~ tr', { hasText: 'Mia' }).count() === 1, 'Mia is under the divider');
ok(await pg.locator('td[data-cover]').count() === 1, 'her shift can be tapped');
await pg.screenshot({ path: '/tmp/shots-k/cover-nh.jpg', type: 'jpeg', quality: 60, fullPage: true });
// 2. saving from the rota editor keeps it (the editor only lists the shop's own people)
const kept = await pg.evaluate(async (mia) => {
  const s0 = window.Y2K.rotaHost.context();
  const own = s0.shifts.filter(x => x.employee_id !== mia).map(x => ({ employee_id: x.employee_id, shift_date: x.shift_date, start_time: String(x.start_time).slice(0,5), end_time: String(x.end_time).slice(0,5), break_minutes: x.break_minutes, note: x.note }));
  const r = await window.Y2K.rotaHost.save({ start_date: s0.period.start_date, end_date: s0.period.end_date, shifts: own });
  return { saved: r.saved, own: own.length, had: s0.shifts.length };
}, T.ids.Mia);
ok(kept.saved === kept.own + 1 && kept.had === kept.own + 1, 'editor save keeps the cover shift: ' + JSON.stringify(kept));
ok(pg.errs.length === 0, 'no page errors (NH): ' + pg.errs.join(';'));
// 3. her own shop's rota says Cover for NH with the hours
let p2 = await open('passcode', '#rota?group=' + BLW);
await p2.waitForTimeout(800);
const cv = p2.locator('td.away.cover');
ok(await cv.count() >= 1, 'home rota shows a cover cell');
const title = await cv.first().getAttribute('title');
ok(/Cover for Notting Hill: 11:00.19:30/.test(title || ''), 'home rota: ' + title);
await p2.screenshot({ path: '/tmp/shots-k/cover-blw.jpg', type: 'jpeg', quality: 60, fullPage: true });
ok(p2.errs.length === 0, 'no page errors (BLW): ' + p2.errs.join(';'));
// 4. Mia sees it herself: API only (staff can't open another shop's rota)
// 5. change then remove
await pg.reload(); await pg.waitForLoadState('networkidle'); await pg.waitForTimeout(600);
await pg.click('td[data-cover]'); await pg.fill('dialog input[name=b]', '18:00'); await pg.click('dialog button[type=submit]'); await pg.waitForTimeout(1200);
ok(/18:00/.test(await pg.locator('td[data-cover]').first().getAttribute('title') || await pg.locator('td[data-cover]').first().innerText()), 'changed the hours');
await pg.click('td[data-cover]'); await pg.click('dialog [data-x=remove]'); await pg.waitForTimeout(1200);
ok(await pg.locator('tr.also').count() === 0 && await pg.locator('td[data-cover]').count() === 0, 'removed: no divider left');
ok(await pg.locator('table.ov tbody tr').count() === before, 'rota back to how it was');
// 6. staff don't get the button
let p3 = await open('Dani', '#rota?group=' + NH);
ok(await p3.locator('[data-act="cover"]').count() === 0, 'staff have no Add cover');
console.log(pass + ' passed, ' + fail + ' failed'); await b.close(); if (fail) process.exit(1);
