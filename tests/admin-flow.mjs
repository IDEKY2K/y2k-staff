// Drives Admin's settings screens the way an admin would, against the real function running locally on a
// made-up company (tests/api/serve.ts): add, reorder, rename, archive and restore a shop; job titles; kinds of
// time off; clock-in; profiles; holiday rules; bank holidays. No real data. Run, from the repo folder:
//   deno run ... tests/api/serve.ts &          (the function, on 127.0.0.1:8787; restart it for a clean run)
//   python3 -m http.server 8123 &              (the app's files)
//   node tests/admin-flow.mjs [out-dir]
import { chromium } from 'playwright';
import fs from 'fs';

const out = process.argv[2] || '/tmp/admin-flow';
const base = 'http://localhost:8123';
const API = 'https://xotyvlaeuyujoqrtdxiy.supabase.co/functions/v1/staff-app-v2';
const T = JSON.parse(fs.readFileSync(process.env.TOKENS_FILE || '/tmp/y2k-tokens.json', 'utf8'));
fs.mkdirSync(out, { recursive: true });

let pass = 0, fail = 0;
const ok = (cond, what) => { if (cond) pass++; else { fail++; console.log('FAIL', what); } };
const errors = [];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, timezoneId: 'Europe/London', locale: 'en-GB' });
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
const dialogs = [];
page.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
await page.route(API, async (route) => route.fulfill({ response: await route.fetch({ url: 'http://127.0.0.1:8787/' }) }));
await page.addInitScript((t) => { try { localStorage.setItem('staff.token', t); } catch (e) { /* */ } }, T.passcode);

const state = () => page.evaluate(() => window.Y2K.state());
// Every message the page shows (Y2K.toast), so each step reads its own.
let seen = 0;
const listen = () => page.evaluate(() => { const Y = window.Y2K, t = Y.toast; window.__toasts = []; Y.toast = function (m) { window.__toasts.push(m); return t.apply(this, arguments); }; });
const act = async (fn) => {
  seen = await page.evaluate(() => window.__toasts.length);
  await fn();
  await page.waitForFunction((n) => window.__toasts.length > n, seen, { timeout: 6000 }).catch(() => null);
  await page.waitForTimeout(150);
  return page.evaluate((n) => window.__toasts.slice(n).join(' | '), seen);
};
const sec = async (name) => { await page.click(`.admin-nav [data-sec="${name}"]`); await page.waitForTimeout(400); };
const names = () => page.$$eval('.alist.places li b', (bs) => bs.map((b) => b.textContent));

await page.goto(base + '/index.html#admin');
await page.waitForSelector('.admin-nav');
await listen();
ok(await page.$eval('.admin-nav [aria-current="page"]', (b) => b.dataset.sec) === 'shops', 'Admin opens on Shops and offices');

/* ---- add a shop ---- */
const before = await names();
await page.click('[data-x="new"]');
await page.fill('dialog input[name="name"]', 'Camden');
await page.check('dialog input[name="kind"][value="store"]');
await page.fill('dialog input[name="postcode"]', 'nw1 8ab');
await page.fill('dialog input[name="o_mon"]', '10:00');
await page.fill('dialog input[name="c_mon"]', '18:00');
await page.click('dialog [data-x="copy"]');
await page.screenshot({ path: `${out}/1-add-shop.png` });
ok(/rota is ready/.test(await act(() => page.click('dialog button[type="submit"]'))), 'adding a shop says its rota is ready');
let list = await names();
ok(list.length === before.length + 1 && list[list.length - 1] === 'Camden', 'the new shop is listed last');
let st = await state();
let camden = st.storesAll.find((x) => x.name === 'Camden');
ok(camden && camden.postcode === 'NW1 8AB' && camden.opening_hours && camden.opening_hours.sun === '10:00-18:00' && camden.radius_m === 150, 'its postcode, hours and radius are saved');
ok(st.groups.some((g) => g.kind === 'shop' && g.store_id === camden.id), 'it has a shop rota straight away');

/* ---- a duplicate name is refused ---- */
await page.click('[data-x="new"]');
await page.fill('dialog input[name="name"]', 'camden');
await page.click('dialog button[type="submit"]');
await page.waitForTimeout(400);
ok(/already a place called Camden/.test(await page.$eval('dialog .err', (e) => e.textContent)), 'a second place with the same name is refused');
await page.click('dialog button[value="close"]');

/* ---- reorder ---- */
await page.click(`.alist.places li[data-id="${camden.id}"] [data-mv="-1"]`);
await page.waitForTimeout(500);
list = await names();
ok(list[list.length - 2] === 'Camden', 'moving it up moves it up');
st = await state();
ok(st.stores.map((x) => x.name)[list.length - 2] === 'Camden', 'the whole app has the new order');

/* ---- rename ---- */
await page.click(`[data-store="${camden.id}"]`);
await page.fill('dialog input[name="name"]', 'Camden Market');
await act(() => page.click('dialog button[type="submit"]'));
list = await names();
ok(list.includes('Camden Market') && !list.includes('Camden'), 'renaming shows straight away');
st = await state();
ok(st.groups.some((g) => g.kind === 'shop' && g.name === 'Camden Market'), 'its rota is renamed with it');

/* ---- a place with people can't be archived; an empty one can, and comes back ---- */
const nh = st.storesAll.find((x) => x.name === 'Notting Hill');
await page.click(`[data-store="${nh.id}"]`);
await page.click('dialog [data-x="archive"]');
await page.waitForTimeout(500);
ok(/work at Notting Hill/.test(await page.$eval('dialog .err', (e) => e.textContent)), 'a place people work at can’t be archived');
await page.click('dialog button[value="close"]');
await page.click(`[data-store="${camden.id}"]`);
ok(/Archived/.test(await act(() => page.click('dialog [data-x="archive"]'))), 'an empty place is archived');
ok(await page.$eval('.alist:not(.places) li.archived b', (b) => b.textContent) === 'Camden Market', 'it shows under Archived');
st = await state();
ok(!st.stores.some((x) => x.name === 'Camden Market') && !st.groups.some((g) => g.name === 'Camden Market'), 'and is gone from the rest of the app, rota too');
await page.screenshot({ path: `${out}/2-archived.png`, fullPage: true });
ok(/Restored/.test(await act(() => page.click(`[data-restore="${camden.id}"]`))), 'it can be restored');
st = await state();
ok(st.stores.some((x) => x.name === 'Camden Market') && st.groups.some((g) => g.name === 'Camden Market'), 'with its rota back');

/* ---- teams: based at, and the team's hours ---- */
await sec('teams');
await page.waitForSelector('.alist');
ok(await page.$$eval('.card .alist:first-of-type li b', (bs) => bs.some((b) => b.textContent === 'Camden Market')), 'Teams and rotas lists the new shop');
await page.click('.card ul.alist:last-of-type li:first-child [data-edit]');
await page.check('dialog input[name="mode"][value="office"]');
ok(!(await page.$eval('dialog .dayin', (e) => e.hidden)), 'choosing Set hours shows the team’s hours');
const where = await page.$eval('dialog select[name="store_id"]', (s) => [...s.options].find((o) => o.textContent === 'London Fields').value);
await page.selectOption('dialog select[name="store_id"]', where);
await page.fill('dialog input[name="d_start"]', '08:30');
await page.fill('dialog input[name="d_end"]', '16:30');
await page.fill('dialog input[name="d_brk"]', '45');
await page.screenshot({ path: `${out}/3-team.png` });
await act(() => page.click('dialog button[type="submit"]'));
const teamLine = await page.$eval('.card ul.alist:last-of-type li:first-child', (li) => li.textContent);
ok(/Based at London Fields/.test(teamLine) && /08:30 to 16:30/.test(teamLine), 'the team shows where it’s based and its hours');

/* ---- job titles ---- */
await sec('roles');
const supRow = () => page.$$eval('table.roles-prev tbody tr', (trs) => trs.map((tr) => [...tr.cells].map((c) => c.textContent)).find((c) => /^Supervisor$/.test(c[0])));
ok((await supRow())[2] === 'Yes', 'Supervisor is on shop rotas with the preset');
await page.click('[data-tags="shop_titles"] .tag[data-v="Supervisor"] button');
ok((await supRow())[2] === 'No', 'taking it off the list updates the table before saving');
await page.fill('[data-tags="manager_words"] input', 'Coordinator');
await page.keyboard.press('Enter');
ok(await page.$('[data-tags="manager_words"] .tag[data-v="Coordinator"]'), 'Enter adds a tag');
await page.screenshot({ path: `${out}/4-roles.png`, fullPage: true });
ok(/Saved/.test(await act(() => page.click('#roles button[type="submit"]'))), 'job titles save');
st = await state();
ok(!st.settings.roles.shop_titles.includes('Supervisor') && st.settings.roles.manager_words.includes('Coordinator'), 'the app has the new rules');
const supervisor = st.employees.find((p) => /^Supervisor$/.test(p.job_title || ''));
ok(!supervisor || !(await page.evaluate((id) => window.Y2K.shopRole(window.Y2K.state().byId[id]), supervisor.id)), 'and rotas use them');
await page.click('#roles [data-x="preset"]');
await act(() => page.click('#roles button[type="submit"]'));
st = await state();
ok(JSON.stringify(st.settings.roles) === JSON.stringify(st.presets.roles), 'Back to the preset, then Save, restores today’s rules');

/* ---- kinds of time off ---- */
await sec('leave');
await page.click('#lt [data-x="add"]');
await page.fill('#lt tbody tr:last-child input[name="label"]', 'Wellbeing day');
await page.fill('#lt tbody tr:last-child input[name="short"]', 'W');
await page.uncheck('#lt tbody tr[data-key="jury"] input[name="on"]');
await page.fill('#lt tbody tr[data-key="day_off"] input[name="label"]', 'Day off (unpaid)');
await page.uncheck('#lt tbody tr[data-key="day_off"] input[name="paid"]');
await page.screenshot({ path: `${out}/5-leave.png`, fullPage: true });
ok(/Saved/.test(await act(() => page.click('#lt button[type="submit"]'))), 'kinds of time off save');
const kinds = await page.evaluate(() => ({ choices: window.Y2K.leaveChoices(), w: window.Y2K.leave('wellbeing_day'), d: window.Y2K.leave('day_off') }));
ok(kinds.choices.includes('wellbeing_day') && !kinds.choices.includes('jury'), 'a new kind is offered and a hidden one isn’t');
ok(kinds.w.label === 'Wellbeing day' && kinds.w.short === 'W' && kinds.d.label === 'Day off (unpaid)' && kinds.d.paid === false, 'names, codes and paid are kept');
ok(await page.$('#lt tbody tr[data-key="wellbeing_day"] [data-rm]'), 'the added kind can be removed, built-in ones can’t');
await page.fill('#lt tbody tr[data-key="medical"] input[name="short"]', 'W');
await page.click('#lt button[type="submit"]');
await page.waitForTimeout(500);
ok(/same short code/.test(await page.$eval('#lt .err', (e) => e.textContent)), 'two kinds can’t share a short code');
await page.click('#lt [data-x="preset"]');
await act(() => page.click('#lt button[type="submit"]'));
const back = await page.evaluate(() => ({ d: window.Y2K.leave('day_off'), j: window.Y2K.leaveChoices().includes('jury'), w: window.Y2K.leave('wellbeing_day') }));
ok(back.d.label === 'Day off' && back.d.paid === true && back.j && back.w.key === 'wellbeing_day', 'the preset puts the built-in kinds back and keeps added ones');

/* ---- clock-in ---- */
await sec('clock');
await page.fill('#ck input[name="grace_min"]', '10');
await act(() => page.click('#ck button[type="submit"]'));
st = await state();
ok(st.settings.clock.grace_min === 10, 'clock-in grace saves');
await page.fill('#ck input[name="missed_out_hours"]', '3');
await page.click('#ck button[type="submit"]');
await page.waitForTimeout(300);
ok((await state()).settings.clock.missed_out_hours === 16, 'the browser stops a missed clock-out time that’s too short');
await page.click('#ck [data-x="preset"]');
await act(() => page.click('#ck button[type="submit"]'));
ok((await state()).settings.clock.grace_min === 5, 'clock-in goes back to the preset');

/* ---- profiles ---- */
await sec('profile');
await page.uncheck('#pf input[name="self"][value="photo"]');
await page.fill('[data-tags="skills"] input', 'Forklift');
await act(() => page.click('#pf button[type="submit"]'));
st = await state();
ok(!st.settings.profile.self_edit.includes('photo') && st.settings.profile.skills.includes('Forklift'), 'profile settings save (a typed tag counts without Enter)');
await page.click('#pf [data-x="preset"]');
await act(() => page.click('#pf button[type="submit"]'));

/* ---- holiday rules ---- */
await sec('rules');
await page.fill('#pol input[name="rota_built_day"]', '18');
await page.fill('#pol input[name="rota_publish_day"]', '24');
await page.fill('#pol input[name="blackout_name"]', 'Festive blackout');
await page.screenshot({ path: `${out}/6-rules.png`, fullPage: true });
await act(() => page.click('#pol button[type="submit"]'));
st = await state();
ok(st.policy.rota_built_day === 18 && st.policy.rota_publish_day === 24 && st.policy.blackout_name === 'Festive blackout', 'holiday rules save');
ok(await page.evaluate(() => window.Y2K.blackoutName()) === 'Festive blackout', 'the blackout’s name is used across the app');

/* ---- the app keeps up by itself, but never over changes that aren't saved ---- */
await sec('clock');
await page.fill('#ck input[name="grace_min"]', '7');
await page.click('#ck .muted');
await page.evaluate(() => window.Y2K.api('policy_save', { policy: { decide_within_days: 6 } }));   // as if someone else changed it
await page.evaluate(() => window.Y2K.refresh());
await page.waitForTimeout(800);
ok(await page.$eval('#ck input[name="grace_min"]', (i) => i.value) === '7', 'a refresh doesn’t redraw over changes that aren’t saved');
const asked = dialogs.length;
await sec('profile');
ok(dialogs.length === asked + 1 && /aren’t saved/.test(dialogs[dialogs.length - 1]), 'leaving with changes that aren’t saved asks first');
ok((await state()).policy.decide_within_days === 7, '(the page hasn’t reloaded yet)');
await page.evaluate(() => window.Y2K.refresh());
await page.waitForTimeout(800);
ok((await state()).policy.decide_within_days === 6 && await page.$('#pf'), 'with nothing unsaved, it picks up someone else’s change by itself');

/* ---- bank holidays ---- */
await sec('bank');
await act(() => page.uncheck('#bh-auto'));
ok((await state()).settings.bank_holidays.auto === false, 'fetching from GOV.UK by itself can be turned off');
await act(() => page.check('#bh-auto'));
const govuk = await act(() => page.click('[data-x="check"]'));
ok(/GOV\.UK/.test(govuk), 'Check GOV.UK now answers (here, with no internet: "' + govuk + '")');

await page.screenshot({ path: `${out}/7-bank.png`, fullPage: true });
await browser.close();
ok(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
