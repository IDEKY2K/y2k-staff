import { createRequire } from 'module'; const require = createRequire(import.meta.url);
const { chromium } = require('playwright'); import fs from 'fs';
const T = JSON.parse(fs.readFileSync('/tmp/y2k-tokens.json', 'utf8'));
const API = 'https://xotyvlaeuyujoqrtdxiy.supabase.co/functions/v1/staff-app-v2';
// Editing a shop's rota, end to end, on the made-up company: typed on the plain grid (sections 1 to 19, which pin
// that editor), and in the Rota Builder, which is what Edit rota opens (section 20)
// (tests/api/serve.ts on 8787, the app's files on 8123). Uses Notting Hill, February 2027, which starts empty.
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('FAIL:', m); } };
const b = await chromium.launch();
const NH = T.groups['Notting Hill'], HASH = '#rota?group=' + NH + '&month=2027-02';
const calls = [];
async function context(phone, delay) {
  const ctx = await b.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1360, height: 900 } });
  ctx.delay = delay || 0;
  await ctx.route(API, async r => {
    let body = {}; try { body = JSON.parse(r.request().postData()); } catch { /* not ours */ }
    calls.push(body);
    if (ctx.delay) await new Promise(res => setTimeout(res, ctx.delay));
    const x = await r.fetch({ url: 'http://127.0.0.1:8787/' }); await r.fulfill({ response: x });
  });
  await ctx.addInitScript(([t]) => { localStorage.setItem('staff.token', t); if (!localStorage.getItem('staff.rota.editor')) localStorage.setItem('staff.rota.editor', 'grid'); if (!localStorage.getItem('staff.rota.overview')) localStorage.setItem('staff.rota.overview', 'week'); if (!localStorage.getItem('staff.rota.edit')) localStorage.setItem('staff.rota.edit', 'week'); }, [T.Cam]);
  return ctx;
}
async function page(ctx) {
  const pg = await ctx.newPage(); pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message)); pg.on('dialog', d => d.accept());
  return pg;
}
const count = (pg, sel) => pg.locator(sel).count();
const tools = (pg) => pg.locator('#rota-tools').innerText();
const saved = (pg) => pg.waitForFunction(() => /Saved/.test(document.querySelector('#rota-tools [data-act="save"]').textContent));
const named = (a) => calls.filter(c => c.action === a);

const ctx = await context(false);
let pg = await page(ctx);
await pg.goto('http://localhost:8123/index.html' + HASH);
await pg.waitForSelector('#rota-tools [data-act="edit"]:not([disabled])');

// 1. Edit rota opens on the grid, and the builder isn't fetched just to type
await pg.click('[data-act="edit"]'); await pg.waitForSelector('table.ov.typing');
ok(await count(pg, '#rota-panel iframe') === 0 && await count(pg, '#rota-body iframe') === 0, 'no builder frame until Build or Setup');
ok(/Setup\s+Build\s+Undo\s+Saved\s+Publish\s+More\s+Done/.test(await tools(pg)), 'one bar: ' + (await tools(pg)).replace(/\s+/g, ' '));
ok(await pg.evaluate(() => getComputedStyle(document.querySelector('#rota-tools')).position) === 'sticky', 'the bar stays on screen');
const cells = pg.locator('td[data-edit]');
// (a day of approved time off isn't typed into: it opens the time off instead)
ok(await cells.count() + await pg.locator('table.ov tbody td[data-tap]').count() === 35 && await pg.locator('table.ov tbody tr').first().locator('td[data-edit]').count() === 7, '5 people x 7 days to type into: ' + await cells.count());

// 2. typing: Enter saves and moves down, Tab moves along
await cells.nth(0).click(); await pg.waitForSelector('.cell-edit');
await pg.keyboard.type('9-5'); await pg.keyboard.press('Enter');
ok(/09:00.17:00/.test(await cells.nth(0).innerText()), 'typed 9-5: ' + await cells.nth(0).innerText());
ok(await count(pg, '.cell-edit') === 1 && await cells.nth(7).evaluate(el => el.classList.contains('sel')), 'Enter moved to the next person, same day');
await pg.keyboard.type('10-18:30'); await pg.keyboard.press('Tab');
ok(/10:00.18:30/.test(await cells.nth(7).innerText()) && await cells.nth(8).evaluate(el => el.classList.contains('sel')), 'Tab moved along the week');
await pg.keyboard.press('Escape');
ok(/Unsaved changes/.test(await tools(pg)) && await pg.locator('[data-act="save"]').isEnabled(), 'unsaved changes are flagged');
ok(/8h/.test(await pg.locator('table.ov tbody tr').nth(1).locator('td.tot').innerText()), 'hours follow: a break comes off 10:00 to 18:30');

// 3. something that isn't a time is refused, the day stays as it was
await cells.nth(2).click(); await pg.keyboard.type('late'); await pg.keyboard.press('Enter');
ok(await pg.locator('.cell-edit .err').innerText() !== '' && await count(pg, 'td[data-edit].in') === 2, 'nonsense is not taken');
await pg.keyboard.press('Escape');

// 4. undo, by button and by Ctrl+Z
await pg.click('[data-act="undo"]'); ok(await count(pg, 'td[data-edit].in') === 1, 'Undo took the last one off');
await pg.keyboard.press('Control+z'); ok(await count(pg, 'td[data-edit].in') === 0 && !/Unsaved/.test(await tools(pg)), 'Ctrl+Z took the first; nothing left to save');

// 5. one click fills a usual shift; Delete clears; a digit starts typing
await cells.nth(3).click(); await pg.locator('.ce-quick button').first().click();
ok(await count(pg, 'td[data-edit].in') === 1 && await count(pg, '.cell-edit') === 0, 'quick pick filled the day');
await cells.nth(3).focus(); await pg.keyboard.press('Delete'); ok(await count(pg, 'td[data-edit].in') === 0, 'Delete cleared it');
await cells.nth(4).focus(); await pg.keyboard.type('12-8'); await pg.keyboard.press('Enter'); await pg.keyboard.press('Escape');
ok(/12:00.20:00/.test(await cells.nth(4).innerText()), 'typing on a selected day opens it: ' + await cells.nth(4).innerText());
await pg.click('[data-act="undo"]');

// 6. Build fills the same grid; the checks come with it
await pg.click('[data-act="build"]'); await pg.waitForFunction(() => document.querySelectorAll('td[data-edit].in').length > 10);
const builtWeek = await count(pg, 'td[data-edit].in');
ok(await count(pg, '#rota-panel iframe') === 1, 'the builder loaded when Build was pressed');
ok(await count(pg, 'td.in.sk-open') > 0 && await count(pg, 'td.in.sk-close') > 0, 'Opens and Closes colours, like the rest of the rota');
ok(await count(pg, '#rota-checks details.checks li') > 0, 'hours and rules, one line a person');
await pg.click('[data-act="undo"]'); ok(await count(pg, 'td[data-edit].in') === 0, 'Undo brings back what was there before Build');
await pg.click('[data-act="build"]'); await pg.waitForFunction(() => document.querySelectorAll('td[data-edit].in').length > 10);

// 7. drag a shift onto a free day
const from = pg.locator('table.ov tbody tr').first().locator('td[data-edit].in').first(), to = pg.locator('table.ov tbody tr').first().locator('td[data-edit]:not(.in)').first();
const fromKey = await from.getAttribute('data-edit'), toKey = await to.getAttribute('data-edit');
await from.dragTo(to); await pg.waitForTimeout(200);
ok(await count(pg, `td[data-edit="${toKey}"].in`) === 1 && await count(pg, `td[data-edit="${fromKey}"].in`) === 0, 'drag moved the shift');
ok(await count(pg, 'td[data-edit].in') === builtWeek, 'nothing lost in the move');

// 8. Month view is the same grid, still typed into
await pg.click('[data-gm="month"]'); ok(await count(pg, 'table.ov thead th') === 30, 'month: 28 days across');
const total = await count(pg, 'td[data-edit].in');
await pg.click('[data-gm="week"]');

// 9. Save: one call, the whole rota
await pg.click('[data-act="save"]'); await saved(pg);
const sv = named('rota_save');
ok(sv.length === 1 && sv[0].shifts.length === total && sv[0].start_date === '2027-02-01' && sv[0].end_date === '2027-02-28', 'saved ' + (sv[0] && sv[0].shifts.length) + ' of ' + total);
ok(sv[0].setup === undefined, 'the setup is not sent with every save');
ok(/Draft/.test(await tools(pg)), 'still a draft after saving');

// 10. Setup is a side panel over the same rota; a change in it is saved as it closes
await pg.click('[data-act="setup"]'); await pg.waitForSelector('#rota-panel.open');
const fr = pg.frames().find(f => /builder\.html/.test(f.url()));
ok(await fr.evaluate(() => document.getElementById('setup').open && getComputedStyle(document.getElementById('results')).display === 'none' && getComputedStyle(document.getElementById('generate')).display === 'none' && getComputedStyle(document.getElementById('saveRota')).display === 'none'), 'the panel shows the setup, not the old results or its Build and Save buttons');
ok(await fr.evaluate(() => getComputedStyle(document.getElementById('clearBtn')).display !== 'none' && getComputedStyle(document.getElementById('loadCfg').parentNode).display !== 'none'), 'Import setup file and Clear requests and cover are in the panel');
ok(await count(pg, 'table.ov.typing') === 1, 'the rota is still there behind it');
await fr.fill('#maxConsec', '6'); await fr.dispatchEvent('#maxConsec', 'change'); await pg.waitForTimeout(600);
const before = named('setup_save').length;
await pg.click('[data-act="panel-close"]'); await pg.waitForTimeout(300);
ok(named('setup_save').length === before + 1 && named('setup_save').pop().setup.settings.maxConsec === '6', 'setup saved on closing the panel');

// 11. cover from another shop goes in with everything else
await pg.click('details.more summary'); await pg.click('[data-act="cover"]');
await pg.selectOption('dialog select[name=who]', T.ids.Mia);
await pg.fill('dialog input[name=a]', '11:00'); await pg.fill('dialog input[name=b]', '19:30');
const coverDay = await pg.inputValue('dialog input[name=day]');
await pg.click('dialog button[type=submit]'); await pg.waitForTimeout(200);
ok(named('rota_save').length === 1 && /Unsaved/.test(await tools(pg)), 'cover waits for Save while editing');
await pg.click('[data-gm="month"]');
ok(await count(pg, 'tr.also ~ tr td[data-edit].in') === 1, 'she is under the divider, and can be typed over like anyone');

// 12. Publish saves first, then publishes
await pg.click('#rota-tools > [data-act="publish"]'); await pg.waitForFunction(() => /Published/.test(document.querySelector('#rota-tools').innerText));
ok(named('rota_save').length === 2 && named('rota_publish').length === 1 && named('rota_save')[1].shifts.length === total + 1, 'saved, then published');
ok(await count(pg, '#rota-tools > [data-act="publish"]') === 0, 'no Publish button once it is out');
await pg.click('[data-act="done"]'); await pg.waitForSelector('table.ov:not(.typing)');
ok(await count(pg, 'td[data-cover]') === 1 && await count(pg, 'td[data-edit]') === 0, 'back to reading: the cover shift is there');
ok(pg.errs.length === 0, 'no page errors: ' + pg.errs.join('; '));

// 13. next visit: the last copy shows before the server answers, and can't be edited until it has
ctx.delay = 900;
const p2 = await page(ctx);
const t0 = Date.now();
await p2.goto('http://localhost:8123/index.html' + HASH); await p2.waitForSelector('table.ov td.in');
const shown = Date.now() - t0;
ok(shown < 800, 'rota on screen in ' + shown + ' ms with the server 900 ms away');
ok(await p2.locator('[data-act="edit"]').isDisabled(), 'Edit waits for the server’s copy');
await p2.waitForSelector('#rota-tools [data-act="edit"]:not([disabled])');
ok(Date.now() - t0 < 1900, 'server copy in one round trip (start-up and rota asked for together): ' + (Date.now() - t0) + ' ms');
ok(await count(p2, 'td.in') === total + 1, 'same rota once the server has answered');
ok(p2.errs.length === 0, 'no page errors on the second visit: ' + p2.errs.join('; '));
ctx.delay = 0;

// 14. clear and undo
await p2.click('[data-act="edit"]'); await p2.waitForSelector('table.ov.typing');
await p2.click('details.more summary'); await p2.click('[data-act="clear"]');
ok(await count(p2, 'td[data-edit].in') === 0, 'cleared');
await p2.click('[data-act="undo"]'); ok(await count(p2, 'td[data-edit].in') > 10 && !/Unsaved/.test(await tools(p2)), 'and back');
await p2.click('[data-act="done"]');

// 15. on a phone the editor is the week grid
const pc = await context(true), p3 = await page(pc);
await p3.goto('http://localhost:8123/index.html' + HASH); await p3.waitForSelector('#rota-tools [data-act="edit"]:not([disabled])');
await p3.click('[data-act="edit"]'); await p3.waitForSelector('table.ov.typing');
ok(await count(p3, 'table.ov thead th') === 9, 'phone: one week at a time');
const free = p3.locator('td[data-edit]:not(.in)').first(), freeKey = await free.getAttribute('data-edit');
await free.tap(); await p3.waitForSelector('.cell-edit'); await p3.locator('.cell-edit input').fill('9-1'); await p3.keyboard.press('Enter'); await p3.keyboard.press('Escape');
ok(/09:00.13:00/.test(await p3.locator(`td[data-edit="${freeKey}"]`).innerText()), 'phone: typed a shift');
ok(await p3.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'phone: nothing wider than the screen');
ok(p3.errs.length === 0, 'no page errors on the phone: ' + p3.errs.join('; '));

// 16. people who work at more than one shop: the builder's team is the people based here. Someone who has this
// shop as an extra place is put on by hand under the divider, and Build works around them; one of this shop's own
// people who is down at another shop that day is left free.
const BLW = T.groups['Brick Lane Womens'];
const call = async (who, body) => (await fetch('http://127.0.0.1:8787/', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + T[who] }, body: JSON.stringify(body) })).json();
await call('Sameer', { action: 'rota_save', group_id: BLW, start_date: '2027-03-01', end_date: '2027-04-04', shifts: [{ employee_id: T.ids.Dani, shift_date: '2027-03-03', start_time: '10:00', end_time: '18:00', break_minutes: 30 }] });
const blw = await call('Sameer', { action: 'rota_get', group_id: BLW, month: '2027-03' });
await call('Sameer', { action: 'rota_publish', period_id: blw.period.id, publish: true });
const mc = await b.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
await mc.route(API, async r => {
  let body = {}; try { body = JSON.parse(r.request().postData()); } catch { /* not ours */ }
  const x = await r.fetch({ url: 'http://127.0.0.1:8787/' });
  if (body.action !== 'bootstrap') return r.fulfill({ response: x });
  const j = await x.json(); j.employees.forEach(e => { if (e.id === T.ids.Mia) e.additional_locations = ['Notting Hill']; });   // Mia also works at Notting Hill
  await r.fulfill({ response: x, body: JSON.stringify(j) });
});
await mc.addInitScript(([t]) => { localStorage.setItem('staff.token', t); if (!localStorage.getItem('staff.rota.editor')) localStorage.setItem('staff.rota.editor', 'grid'); localStorage.setItem('staff.rota.overview', 'month'); localStorage.setItem('staff.rota.edit', 'month'); }, [T.Cam]);
const p4 = await page(mc);
await p4.goto('http://localhost:8123/index.html#rota?group=' + NH + '&month=2027-03'); await p4.waitForSelector('#rota-tools [data-act="edit"]:not([disabled])');
await p4.click('[data-act="edit"]'); await p4.waitForSelector('table.ov.typing');
ok(await count(p4, 'tr.also ~ tr [data-person="' + T.ids.Mia + '"]') === 1, 'someone with this shop as an extra place has a row under the divider');
await p4.locator(`td[data-edit="${T.ids.Mia}|2027-03-02"]`).click(); await p4.keyboard.type('11-7'); await p4.keyboard.press('Enter'); await p4.keyboard.press('Escape');
await p4.click('[data-act="setup"]'); await p4.waitForSelector('#rota-panel.open'); await p4.waitForFunction(() => { const f = document.querySelector('#rota-panel iframe'); return f && f.contentWindow.Y2KB && f.contentDocument.querySelectorAll('#staffBody tr').length; });
const f4 = p4.frames().find(f => /builder\.html/.test(f.url()));
const team = await f4.evaluate(() => [...document.querySelectorAll('#staffBody tr input[data-f="name"], #staffBody tr td:first-child input')].map(i => i.value));
ok(team.length === 5 && !team.includes('Mia'), 'the builder’s team is the five based here, not Mia: ' + team.join(', '));
await p4.click('#rota-panel [data-act="build"]'); await p4.waitForFunction(() => document.querySelectorAll('td[data-edit].in').length > 20);
ok(await count(p4, `td[data-edit^="${T.ids.Mia}|"].in`) === 1 && await count(p4, `td[data-edit="${T.ids.Mia}|2027-03-02"].in`) === 1, 'Build left her one typed shift and gave her no others');
ok(await count(p4, `td[data-edit="${T.ids.Dani}|2027-03-03"].in`) === 0 && await count(p4, `td[data-edit="${T.ids.Dani}|2027-03-03"].away`) === 1, 'Dani is at Brick Lane Womens on the 3rd, so Build left her free here');
ok(await count(p4, `td[data-edit^="${T.ids.Dani}|"].in`) > 0, 'and still placed her on other days');
await p4.click('details.more summary');
const [dl] = await Promise.all([p4.waitForEvent('download'), p4.click('[data-act="csv"]')]);
const csv = fs.readFileSync(await dl.path(), 'utf8'), line = (re) => csv.split('\n').find(l => re.test(l)) || '';
ok(/11:00-19:00/.test(line(/^"Mia \(BL Womens\) \(cover\)"/)), 'the download lists her as cover with the times typed: ' + line(/^"Mia/).slice(0, 80));
ok(/Cover for BL Womens 10:00.18:00/.test(line(/^"Dani"/)), 'and shows where Dani is that day');
ok(p4.errs.length === 0, 'no page errors with multi-shop people: ' + p4.errs.join('; '));

// 17. building around the people from other shops: they sit at the bottom under the divider (a manager too), the
// builder holds no hours for them, and each of their days shows where they already are, their time off, or that
// they're free. April: Brick Lane Womens has a two-week draft; Mia and Lou also work at Notting Hill.
for (const n of ['Mia', 'Lou']) await call('Sameer', { action: 'emp_save', id: T.ids[n], employee: { additional_locations: ['Notting Hill'] } });
const s17 = (n, d, a, e) => ({ employee_id: T.ids[n], shift_date: d, start_time: a, end_time: e, break_minutes: 30 });
const bl4 = await call('Sameer', { action: 'rota_save', group_id: BLW, start_date: '2027-04-05', end_date: '2027-04-18', shifts: [s17('Mia', '2027-04-06', '10:00', '18:00'), s17('Mia', '2027-04-07', '10:00', '18:00'), s17('Mia', '2027-04-10', '11:00', '19:00'), s17('Lou', '2027-04-05', '09:30', '17:30')] });
await call('Sameer', { action: 'holiday_save', employee_id: T.ids.Mia, start_date: '2027-04-08', end_date: '2027-04-09', days: 2, type: 'holiday' });
const APR = 'http://localhost:8123/index.html#rota?group=' + NH + '&month=2027-04', mia = (d) => `td[data-edit="${T.ids.Mia}|${d}"]`;
const c17 = await context(false), p5 = await page(c17);
await p5.goto(APR); await p5.waitForSelector('#rota-tools [data-act="edit"]:not([disabled])');
const order = await p5.evaluate(([g]) => window.Y2K.membersOf(window.Y2K.state().groups.find(x => x.id === g)).map(p => (p.preferred_name || p.full_name).split(' ')[0]), [NH]);
ok(order.slice(-2).join() === 'Lou,Mia' && order[0] === 'Cam', 'people with this shop as an extra place come last, a manager among them too: ' + order.join(', '));
ok(await count(p5, 'td.free') === 0 && await count(p5, '.avail-key') === 0, 'reading the rota shows no availability');
await p5.click('[data-act="edit"]'); await p5.waitForSelector('table.ov.typing');
const rowNames = await p5.locator('table.ov tbody tr').evaluateAll(trs => trs.map(tr => tr.classList.contains('also') ? '|' : tr.classList.contains('foot') ? '' : tr.querySelector('.link').textContent).filter(Boolean));
ok(rowNames.join(' ') === 'Cam Jo Dani Ivy Kit | Lou Mia', 'editing: own people, the divider, then the people from other shops: ' + rowNames.join(' '));
ok(await count(p5, mia('2027-04-06') + '.away.draft') === 1 && /At BL Womens\s*10:00.18:00/.test(await p5.locator(mia('2027-04-06')).innerText()), 'a day she is down at her own shop says so, marked as a draft: ' + (await p5.locator(mia('2027-04-06')).innerText()).replace(/\s+/g, ' '));
ok(await count(p5, mia('2027-04-05') + '.free.soft') === 1, 'a day with nothing down shows Free (so far: that rota is a draft)');
ok(await count(p5, `td[data-tap="${T.ids.Mia}|2027-04-08"].hol`) === 1 && await count(p5, mia('2027-04-08')) === 0, 'her holiday shows and can’t be typed over');
ok(!/off/.test(await p5.locator('table.ov tr.foot').innerText()), 'her holiday isn’t counted as one of this shop’s people off');
ok(await count(p5, `td[data-edit^="${T.ids.Cam}|"].free`) === 0 && await count(p5, '.avail-key') === 1, 'the shop’s own people aren’t marked free; the key explains the marks');
ok(/\+22\.5h/.test(await p5.locator(`tr:has([data-person="${T.ids.Mia}"]) td.tot`).innerText()), 'her week’s hours elsewhere show by her row');
await p5.click('[data-gnav="1"]'); await p5.click('[data-gnav="1"]');
ok(await count(p5, mia('2027-04-19') + '.unk') === 1 && /isn.t made yet/.test(await p5.locator(mia('2027-04-19')).getAttribute('title')), 'a week her own shop has no rota for is marked as not known, not free');
await call('Sameer', { action: 'rota_publish', period_id: bl4.period.id, publish: true });
await p5.click('[data-gnav="-1"]'); await p5.click('[data-gnav="-1"]'); await p5.reload(); await p5.waitForSelector('#rota-tools [data-act="edit"]:not([disabled])');
await p5.click('[data-act="edit"]'); await p5.waitForSelector('table.ov.typing');
ok(await count(p5, mia('2027-04-06') + '.away:not(.draft)') === 1 && await count(p5, mia('2027-04-05') + '.free:not(.soft)') === 1, 'once that rota is out, the marks are firm');
await p5.locator(mia('2027-04-06')).click(); await p5.keyboard.type('12-8'); await p5.keyboard.press('Enter');
ok(/Mia is already down at BL Womens 10:00 to 18:00/.test(await p5.locator('#toast').innerText()), 'typing over a day she is down elsewhere is allowed, with a word: ' + await p5.locator('#toast').innerText());
await p5.keyboard.press('Escape');
ok(await count(p5, mia('2027-04-06') + '.in') === 1 && /BL Womens/.test(await p5.locator(mia('2027-04-06')).innerText()), 'and the day shows both');
await p5.click('[data-act="setup"]'); await p5.waitForSelector('#rota-panel.open'); await p5.waitForFunction(() => { const f = document.querySelector('#rota-panel iframe'); return f && f.contentWindow.Y2KB && f.contentDocument.querySelectorAll('#staffBody tr').length; });
const f5 = p5.frames().find(f => /builder\.html/.test(f.url()));
const team5 = await f5.evaluate(() => [...document.querySelectorAll('#staffBody tr td:first-child input')].map(i => i.value));
ok(team5.length === 5 && !team5.includes('Mia') && !team5.includes('Lou'), 'the setup holds hours for the five based here only: ' + team5.join(', '));
await p5.click('#rota-panel [data-act="build"]'); await p5.waitForFunction(() => document.querySelectorAll('td[data-edit].in').length > 10);
ok(await count(p5, `td[data-edit^="${T.ids.Mia}|"].in`) === 1 && await count(p5, `td[data-edit^="${T.ids.Lou}|"].in`) === 0, 'Build places neither of them');
const checks5 = await p5.locator('#rota-checks').innerText();
ok(!/\b(Mia|Lou)\b/.test(checks5.replace(/Mia \(BL Womens\)/g, '')), 'and no hours rule is checked for them');
ok(p5.errs.length === 0, 'no page errors: ' + p5.errs.join('; '));
// the test server before this change sends none of it: the screen works it out from the company calendar
const c18 = await b.newContext({ viewport: { width: 1360, height: 900 } });
await c18.route(API, async r => {
  let body = {}; try { body = JSON.parse(r.request().postData()); } catch { /* not ours */ }
  const x = await r.fetch({ url: 'http://127.0.0.1:8787/' });
  if (body.action !== 'rota_get') return r.fulfill({ response: x });
  const j = await x.json(); delete j.around; delete j.other_periods; delete j.elsewhere;
  await r.fulfill({ response: x, body: JSON.stringify(j) });
});
await c18.addInitScript(([t]) => { localStorage.setItem('staff.token', t); if (!localStorage.getItem('staff.rota.editor')) localStorage.setItem('staff.rota.editor', 'grid'); localStorage.setItem('staff.rota.overview', 'week'); localStorage.setItem('staff.rota.edit', 'week'); }, [T.Cam]);
const p6 = await page(c18);
await p6.goto(APR); await p6.waitForSelector('#rota-tools [data-act="edit"]:not([disabled])');
await p6.click('[data-act="edit"]'); await p6.waitForSelector('table.ov.typing');
await p6.waitForSelector(mia('2027-04-06') + '.away').catch(() => {});
ok(await count(p6, mia('2027-04-06') + '.away') === 1 && await count(p6, mia('2027-04-05') + '.free') === 1 && await count(p6, `td[data-tap="${T.ids.Mia}|2027-04-08"].hol`) === 1, 'the older server: where she is, her holiday and her free days still show');
ok(p6.errs.length === 0, 'no page errors on the older server: ' + p6.errs.join('; '));


// 18. What the old Builder and Planner did, on the grid: every week on one screen, days that need cover flagged with
//     who's free, several days at once, and the summary cards. Notting Hill, May 2027 (starts empty).
const c19 = await b.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
await c19.route(API, async r => { let body = {}; try { body = JSON.parse(r.request().postData()); } catch { /* not ours */ } calls.push(body); const x = await r.fetch({ url: 'http://127.0.0.1:8787/' }); await r.fulfill({ response: x }); });
await c19.addInitScript(([t]) => { localStorage.setItem('staff.token', t); if (!localStorage.getItem('staff.rota.editor')) localStorage.setItem('staff.rota.editor', 'grid'); }, [T.Cam]);
const p7 = await page(c19);
const may = (await call('Sameer', { action: 'rota_get', group_id: NH, month: '2027-05' })).period;
const D = (n) => { const d = new Date(may.start_date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const nWeeks = Math.round((Date.parse(may.end_date) - Date.parse(may.start_date)) / 864e5 + 1) / 7;
const cell = (who, n) => `td[data-edit="${T.ids[who]}|${D(n)}"]`;
const type = async (who, n, text) => { await p7.locator(cell(who, n)).click(); await p7.waitForSelector('.cell-edit'); await p7.locator('.cell-edit input').fill(text); await p7.keyboard.press('Enter'); await p7.keyboard.press('Escape'); };
const on = (who) => count(p7, `td[data-edit^="${T.ids[who]}|"].in`);
await p7.goto('http://localhost:8123/index.html#rota?group=' + NH + '&month=2027-05'); await p7.waitForSelector('#rota-tools [data-act="edit"]:not([disabled])');
await p7.click('[data-act="edit"]'); await p7.waitForSelector('table.ov.typing');
ok(await count(p7, '.wk-block') === nWeeks && await p7.locator('[data-gm="all"]').getAttribute('aria-pressed') === 'true', 'editing opens on every week of the rota, one under another: ' + await count(p7, '.wk-block') + ' of ' + nWeeks);
ok(await count(p7, '.need-cover') === 0, 'an empty rota is not one long list of warnings');
await type('Cam', 0, '9-5');
ok(/1\s*\/\s*\d/.test(await p7.locator(`tr.foot td[data-fill="${D(0)}"]`).innerText()) && await count(p7, `tr.foot td.short[data-fill="${D(0)}"]`) === 1, 'the day shows who is on against what it needs, in red while short: ' + (await p7.locator(`tr.foot td[data-fill="${D(0)}"]`).innerText()).replace(/\s+/g, ' '));
ok(await count(p7, '.need-cover') === 1 && /days need cover/.test(await p7.locator('.need-cover').innerText()) && await count(p7, `.need-cover [data-fill="${D(1)}"]`) === 1, 'the days that need cover are listed above the grid');
// several days at once: Shift+click picks a run of days, and what is typed goes into all of them
await p7.locator(cell('Cam', 1)).click(); await p7.keyboard.press('Escape');
await p7.locator(cell('Cam', 4)).click({ modifiers: ['Shift'] });
ok(await count(p7, 'td[data-edit].sel') === 4, 'Shift+click picked four days: ' + await count(p7, 'td[data-edit].sel'));
await p7.keyboard.type('9'); await p7.waitForSelector('.cell-edit'); await p7.keyboard.type('-5'); await p7.keyboard.press('Enter');
ok(await on('Cam') === 5, 'one typing filled all four: Cam has ' + await on('Cam'));
await p7.click('[data-act="undo"]');
ok(await on('Cam') === 1, 'one Undo takes all four back');
await p7.click('[data-act="undo"]'); await p7.keyboard.press('Escape');
// a person's week in one go
await p7.locator(cell('Jo', 0)).click(); await p7.waitForSelector('.cell-edit'); await p7.locator('.cell-edit input').fill('10-6'); await p7.click('.cell-edit [data-fillw="5"]');
ok(await on('Jo') === 5 && await count(p7, cell('Jo', 5) + '.in') === 0, 'Same for Mon to Fri filled Jo’s week: ' + await on('Jo'));
// copy a run of days and paste it on someone else
await p7.keyboard.press('Escape'); await p7.locator(cell('Jo', 0)).click(); await p7.keyboard.press('Escape'); await p7.locator(cell('Jo', 4)).click({ modifiers: ['Shift'] });
await p7.keyboard.press('Control+c');
await p7.locator(cell('Dani', 0)).click(); await p7.keyboard.press('Escape'); await p7.keyboard.press('Control+v');
ok(await on('Dani') === 5 && /10:00.18:00/.test(await p7.locator(cell('Dani', 2)).innerText()), 'copy and paste put Jo’s week on Dani: ' + await on('Dani'));
// repeat the week in every later week
await p7.locator('[data-repeat]').first().click();
ok(await on('Jo') === 5 * nWeeks && await on('Dani') === 5 * nWeeks, 'Repeat in later weeks: Jo has ' + await on('Jo') + ' over ' + nWeeks + ' weeks');
await p7.click('[data-act="undo"]');
ok(await on('Jo') === 5, 'and one Undo takes the repeat back');
await p7.locator('[data-repeat]').first().click();
// the 18 December case: a rota that is filled apart from one blank day
await p7.locator(cell('Jo', 9)).click(); await p7.keyboard.press('Escape'); await p7.locator(cell('Dani', 9)).click({ modifiers: ['Shift'] }); await p7.keyboard.press('Delete');
ok(await count(p7, cell('Jo', 9) + '.in') + await count(p7, cell('Dani', 9) + '.in') === 0, 'Delete cleared the days picked');
ok(await count(p7, `tr.foot td.short[data-fill="${D(9)}"]`) === 1 && /Nobody on/.test(await p7.locator(`tr.foot td[data-fill="${D(9)}"]`).innerText()), 'a blank day says Nobody on, in red, under the day itself');
ok(/nobody on/.test(await p7.locator(`.need-cover [data-fill="${D(9)}"]`).innerText()), 'and is named in the list above the grid: ' + (await p7.locator(`.need-cover [data-fill="${D(9)}"]`).innerText()).replace(/\s+/g, ' '));
await p7.waitForSelector('#rota-checks .card.fix');
await p7.waitForFunction((d) => !!document.querySelector('#rota-checks .rec-fills [data-fill="' + d + '"]'), D(9));
ok(/Get cover for/.test(await p7.locator('#rota-checks .card.fix').innerText()), 'How to fix is back under the grid, with the dated shifts that need someone');
ok(/Couldn’t fill/.test(await p7.locator('#rota-checks .checks').innerText()), 'the warnings list has the days it is short, for a rota typed by hand too');
// who's free: the team first, each with their hours that week, and one click adds them
await p7.locator(`.need-cover [data-fill="${D(9)}"]`).click(); await p7.waitForSelector('dialog[open] .fill-row');
const dlg = p7.locator('dialog[open]');
ok(/Nobody on/.test(await dlg.locator('.fill-state').innerText()) && /this week of/.test(await dlg.innerText()), 'Who’s free says what the day is short of and each person’s hours that week');
ok(await dlg.locator('.fill-row [data-add]').count() >= 3, 'people who could take it: ' + await dlg.locator('.fill-row [data-add]').count());
const firstWho = await dlg.locator('.fill-row [data-add]').first().getAttribute('data-add');
await dlg.locator('.fill-row [data-add]').first().click();
ok(await count(p7, `td[data-edit="${firstWho}|${D(9)}"].in`) === 1 && await dlg.locator(`.fill-row [data-add="${firstWho}"]`).count() === 0, 'Add put them on that day, and the list moved on');
ok(/1 on/.test(await dlg.locator('.fill-state').innerText()), 'the box now says one is on: ' + await dlg.locator('.fill-state').innerText());
// a day the shop is shut needs nobody: marked from the same box, kept with the setup, and it can be undone there
await dlg.locator('[data-x="closed"]').click();
ok(/Closed/.test(await dlg.locator('.fill-state').innerText()) && /open that day/.test(await dlg.locator('[data-x="closed"]').innerText()), 'the day can be marked closed');
ok(await count(p7, `tr.foot td.short[data-fill="${D(9)}"]`) === 0 && /Closed/i.test(await p7.locator(`tr.foot td[data-fill="${D(9)}"]`).innerText()) && await count(p7, `.need-cover [data-fill="${D(9)}"]`) === 0, 'a closed day is no longer asked for');
await p7.waitForTimeout(300);
ok((named('setup_save').slice(-1)[0].setup.closed || []).indexOf(D(9)) >= 0, 'closed days are kept with the shop’s setup');
await dlg.locator('[data-x="closed"]').click();
ok(await count(p7, `tr.foot td.short[data-fill="${D(9)}"]`) === 1, 'and opened again');
await dlg.locator('button[value="close"]').click();
// the smaller things: a shift's length by double-click, plain hours, delete by clicking, move by clicking
const len0 = (await p7.locator(cell('Jo', 0)).innerText()).replace(/\s+/g, ' ');
await p7.locator(cell('Jo', 0)).dblclick();
const len1 = (await p7.locator(cell('Jo', 0)).innerText()).replace(/\s+/g, ' ');
ok(len0 !== len1 && await count(p7, cell('Jo', 0) + '.in') === 1, 'double-click changed the shift’s length: ' + len0 + ' to ' + len1);
await p7.keyboard.press('Escape');
await type('Kit', 5, '6');
ok(await count(p7, cell('Kit', 5) + '.in') === 1 && /6h/.test(await p7.locator('.wk-block').first().locator('tbody tr', { hasText: 'Kit' }).locator('td.tot').innerText()), 'typing just the hours makes a shift that long');
await p7.click('#rota-tools details.more summary'); await p7.click('#rota-tools [data-act="del"]');
await p7.locator(cell('Kit', 5)).click();
ok(await count(p7, cell('Kit', 5) + '.in') === 0 && await count(p7, '.cell-edit') === 0, 'with delete on, a click removes the shift');
await p7.click('#rota-tools > [data-act="del"]');
await p7.locator(cell('Dani', 0)).click(); await p7.waitForSelector('.cell-edit'); await p7.click('.cell-edit [data-move]'); await p7.locator(cell('Dani', 5)).click();
ok(await count(p7, cell('Dani', 0) + '.in') === 0 && await count(p7, cell('Dani', 5) + '.in') === 1, 'Move, then a click on the day it goes to');
await p7.keyboard.press('Escape');
// the Planner's rules: seven days in a row is flagged, and the rule can be switched off
await p7.locator(cell('Kit', 14)).click(); await p7.waitForSelector('.cell-edit'); await p7.locator('.cell-edit input').fill('9-5'); await p7.click('.cell-edit [data-fillw="7"]'); await p7.keyboard.press('Escape');
ok(await count(p7, `td[data-edit^="${T.ids.Kit}|"].flag`) > 0 && /days in a row/.test(await p7.locator('#rota-body .issues').innerText()), 'seven days in a row is flagged on the days and listed under the grid');
const nSetup = named('setup_save').length;
await p7.locator('.rules-row [data-rule="run"]').uncheck();
ok(await count(p7, `td[data-edit^="${T.ids.Kit}|"].flag`) === 0, 'with the rule off the flags go');
await p7.waitForTimeout(300);
const lastSetup = named('setup_save').slice(-1)[0];
ok(named('setup_save').length > nSetup && lastSetup.setup.planner.checks.run.on === false, 'the rules are kept with the shop’s setup, saved on the tick');
await p7.locator('.rules-row [data-rule="run"]').check(); await p7.waitForTimeout(300);
ok(named('setup_save').slice(-1)[0].setup.planner.checks.run.on === true && !!named('setup_save').slice(-1)[0].setup.cover, 'ticked again and saved, with the rest of the setup untouched');
// "h" in a day opens the holiday form for that person and day
await p7.locator(cell('Ivy', 20)).click(); await p7.waitForSelector('.cell-edit'); await p7.locator('.cell-edit input').fill('h'); await p7.keyboard.press('Enter');
await p7.waitForSelector('dialog[open] [name="a"]');
ok(await p7.locator('dialog[open] [name="a"]').inputValue() === D(20) && await p7.locator('dialog[open] [name="who"]').inputValue() === T.ids.Ivy, 'typing h opens Add time off for that person and day');
await p7.keyboard.press('Escape');
// staff summary and budget
await p7.waitForSelector('#rota-checks [data-sum]');
await p7.locator('#rota-checks [data-sum] summary').click();
ok(await p7.locator('#rota-checks [data-sum] tbody tr').count() === 5 && /longest run/i.test(await p7.locator('#rota-checks [data-sum]').innerText()), 'Staff summary is back: a row a person');
await p7.locator('#rota-checks [data-bud] summary').click();
ok(await p7.locator('#rota-checks [data-bud] tbody tr').count() === nWeeks, 'Budget is back: a row a week');
ok(p7.errs.length === 0, 'no page errors: ' + p7.errs.join('; '));

// 19. Download Excel and CSV: the file comes from the page itself, straight from the click
for (const kind of ['xlsx', 'csv']) {
  await p7.click('#rota-tools details.more summary');
  const [dl] = await Promise.all([p7.waitForEvent('download', { timeout: 8000 }).catch(() => null), p7.click('#rota-tools [data-act="' + kind + '"]')]);
  const path = dl ? await dl.path() : null, size = path ? fs.statSync(path).size : 0;
  ok(!!dl && new RegExp('^Notting-Hill-rota-' + may.start_date + '\\.' + kind + '$').test(dl.suggestedFilename()) && size > 500, kind + ' downloaded: ' + (dl ? dl.suggestedFilename() + ', ' + size + ' bytes' : 'nothing'));
  if (kind === 'csv' && path) { const txt = fs.readFileSync(path, 'utf8'); ok(txt.charCodeAt(0) === 0xFEFF && /Jo/.test(txt) && /10:00-18:00/.test(txt), 'the CSV has the people and the typed times'); }
}
// pressed before the builder has loaded (straight after Edit rota), the file is offered as a link to press
const p8 = await page(c19);
await p8.goto('http://localhost:8123/index.html#rota?group=' + NH + '&month=2027-02'); await p8.waitForSelector('#rota-tools [data-act="edit"]:not([disabled])');
await p8.click('[data-act="edit"]'); await p8.waitForSelector('table.ov.typing');
await p8.evaluate(() => { document.querySelector('#rota-tools details.more').open = true; document.querySelector('#rota-tools [data-act="xlsx"]').click(); });
const link = p8.locator('dialog[open] a[data-dl]');
const direct = await Promise.race([link.waitFor({ timeout: 8000 }).then(() => false), p8.waitForEvent('download', { timeout: 8000 }).then(() => true)]).catch(() => null);
if (direct === false) { const [dl2] = await Promise.all([p8.waitForEvent('download', { timeout: 8000 }).catch(() => null), link.click()]); ok(!!dl2 && /\.xlsx$/.test(dl2.suggestedFilename()), 'the link in the box downloads the file'); }
else ok(direct === true, 'the file downloaded');
ok(p8.errs.length === 0, 'no page errors: ' + p8.errs.join('; '));


// 20. Edit rota opens the Rota Builder as the one editing screen (the plain grid is under More). Everything it had is
// there (setup, Build, Try another, drag and swap, double-click length, delete mode, the cover row, How to fix, the
// summary, budget, warnings, downloads) and what's new is built into it. One Save, one Publish, one Undo.
await (async () => {
const c20 = await b.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
await c20.route(API, async r => { let body = {}; try { body = JSON.parse(r.request().postData()); } catch { /* not ours */ } calls.push(body); const x = await r.fetch({ url: 'http://127.0.0.1:8787/' }); await r.fulfill({ response: x }); });
await c20.addInitScript(([t]) => { localStorage.setItem('staff.token', t); }, [T.Cam]);
const p9 = await page(c20);
await p9.goto('http://localhost:8123/index.html#rota?group=' + NH + '&month=2027-06'); await p9.waitForSelector('#rota-tools [data-act="edit"]:not([disabled])');
await p9.click('[data-act="edit"]'); await p9.waitForSelector('iframe.builder');
const bf = p9.frameLocator('iframe.builder');
await bf.locator('#generate').waitFor();
const chip = async () => (await tools(p9)).split('\n')[0].trim();
const shiftsIn = () => bf.locator('td.cell[data-person][draggable="true"]').count();
ok(/Undo\s+Saved\s+Publish\s+More\s+Done/.test(await tools(p9)) && !/Setup|Build/.test(await tools(p9)), 'the page keeps one bar (Undo, Save, Publish, More, Done): ' + (await tools(p9)).replace(/\s+/g, ' '));
ok(/Build rota/.test(await bf.locator('.actions').innerText()) && await bf.locator('#saveRota').isHidden() && await bf.locator('details#setup .card').count() >= 6, 'the Builder is in the page with its setup cards and Build rota, and no second Save');
ok(await count(p9, '#rota-panel iframe') === 0 && await count(p9, 'table.ov.typing') === 0, 'one editor on screen: no grid, no side panel');
ok(await bf.locator('tr.othrow').count() >= 2 && /Lou \(BL Womens\)/.test(await bf.locator('tr.othrow').first().innerText()), 'people from other shops have rows under the team, with where they are');
// Build fills it, the page's draft follows, and one Undo takes the whole build back
await bf.locator('#generate').click();
await p9.waitForFunction(() => /Unsaved/.test(document.querySelector('#rota-tools').textContent));
const built = await shiftsIn();
ok(built > 20 && await bf.locator('.weekblock').count() >= 4 && await bf.locator('table.summary').count() === 2 && /How to fix/i.test(await bf.locator('#results').innerText()), 'Build rota: ' + built + ' shifts, the weeks one under another, How to fix, summary and budget');
ok(await bf.locator('td.cell .sh[style*="background"]').count() === built, 'shifts are coloured by length');
await bf.locator('#regenerate').click(); await p9.waitForTimeout(300);
ok(await shiftsIn() > 20, 'Try another builds it a different way');
// double-click changes the length; the Builder's own Undo button and the page's are the same undo
const first = bf.locator('td.cell[data-person][draggable="true"]').first(), fp = await first.getAttribute('data-person'), fo = await first.getAttribute('data-o');
const cellOf = (pn, o) => bf.locator('td.cell[data-person="' + pn + '"][data-o="' + o + '"]');
const was20 = (await cellOf(fp, fo).innerText()).replace(/\s+/g, ' ');
await first.dblclick(); await p9.waitForTimeout(400);
ok((await cellOf(fp, fo).innerText()).replace(/\s+/g, ' ') !== was20, 'double-click changes a shift’s length');
await bf.locator('#undoBtn').click(); await p9.waitForTimeout(400);
ok((await cellOf(fp, fo).innerText()).replace(/\s+/g, ' ') === was20, 'Undo in the Builder puts it back');
// drag onto a free day moves it
const free = bf.locator('.weekblock').first().locator('td.cell[data-person]:not([draggable])').filter({ hasText: 'OFF' }).first(), tp = await free.getAttribute('data-person'), to = await free.getAttribute('data-o');
const src = bf.locator('.weekblock').first().locator('td.cell[data-person][draggable="true"]').first(), sp = await src.getAttribute('data-person'), so = await src.getAttribute('data-o');
await src.dragTo(free); await p9.waitForTimeout(400);
ok(await cellOf(tp, to).getAttribute('draggable') === 'true' && await cellOf(sp, so).getAttribute('draggable') !== 'true', 'dragging a shift onto a free day moves it');
await p9.click('#rota-tools [data-act="undo"]'); await p9.waitForTimeout(400);
ok(await cellOf(sp, so).getAttribute('draggable') === 'true', 'the page’s Undo reverses a move made in the Builder');
// delete mode
const n0 = await shiftsIn();
await bf.locator('#delMode').click(); await bf.locator('td.cell[data-person][draggable="true"]').nth(1).click(); await p9.waitForTimeout(300);
ok(await shiftsIn() === n0 - 1, 'Delete shifts: a click removes one'); await bf.locator('#delMode').click();
// new, in the Builder: click an empty day and type; fill the week in one go; click a shift and type its exact times
const e1 = bf.locator('.weekblock').nth(1).locator('td.cell[data-person]:not([draggable])').filter({ hasText: 'OFF' }).first(), ep = await e1.getAttribute('data-person'), eo = await e1.getAttribute('data-o');
await e1.click(); await bf.locator('.typein input').fill('10-6'); await bf.locator('.typein input').press('Enter'); await p9.waitForTimeout(300);
ok(/10:00–18:00/.test(await cellOf(ep, eo).innerText()), 'click an empty day and type 10-6: the shift is on with those times');
await cellOf(ep, eo).click(); await p9.waitForTimeout(400); await p9.keyboard.press('Enter');
ok(await bf.locator('.typein input').inputValue() === '10:00-18:00', 'click a shift and press Enter: its times are there to change');
await bf.locator('.typein input').fill('12-4'); await bf.locator('.typein input').press('Enter'); await p9.waitForTimeout(300);
ok(/4h\s*12:00–16:00/.test(await cellOf(ep, eo).innerText()), 'typed 12-4 over it: now 4h, 12:00 to 16:00');
const wkRow = (w, pn) => bf.locator('.weekblock').nth(w).locator('td.cell[data-person="' + pn + '"][draggable="true"]').count();
const e2 = bf.locator('.weekblock').nth(2).locator('td.cell[data-person]:not([draggable])').filter({ hasText: 'OFF' }).first(), wp = await e2.getAttribute('data-person'), wb = await wkRow(2, wp);
await e2.click(); await bf.locator('.typein input').fill('10-2'); await bf.locator('.typein [data-days="7"]').click(); await p9.waitForTimeout(300);
ok(await wkRow(2, wp) > wb, 'Whole week puts the typed shift on every day that person is free that week: ' + wb + ' to ' + await wkRow(2, wp));
const e3 = bf.locator('.weekblock').nth(3).locator('td.cell[data-person]:not([draggable])').filter({ hasText: 'OFF' }).first();
await e3.click(); await bf.locator('.typein input').fill('h'); await bf.locator('.typein input').press('Enter');
await p9.waitForSelector('dialog[open] [name="a"]'); ok(true, 'typing h opens Add time off'); await p9.keyboard.press('Escape'); await p9.waitForTimeout(200);
// a day that's short: the cover row opens Who's free, and Add puts the person on in the Builder
await bf.locator('td.cell[data-person][draggable="true"]').first().waitFor();
const d0c = bf.locator('.weekblock').first().locator('tfoot td[data-whofree]').first(), dt0 = await d0c.getAttribute('data-whofree');
await bf.locator('#delMode').click();
for (const c of await bf.locator('.weekblock').first().locator('td.cell[data-person][data-o="0"][draggable="true"]').all()) { await bf.locator('.weekblock').first().locator('td.cell[data-person][data-o="0"][draggable="true"]').first().click(); await p9.waitForTimeout(150); }
await bf.locator('#delMode').click(); await p9.waitForTimeout(300);
ok(await bf.locator('.weekblock').first().locator('tfoot td.short[data-whofree="' + dt0 + '"]').count() === 1 && await count(p9, '#bh-strip .nc[data-fill="' + dt0 + '"]') === 1, 'a day with nobody on is red in the cover row and listed above the Builder');
await bf.locator('tfoot td[data-whofree="' + dt0 + '"]').click(); await p9.waitForSelector('dialog[open] .fill-body');
ok(/Nobody on/.test(await p9.locator('dialog[open] .fill-state').innerText()) && await count(p9, 'dialog[open] [data-add]') > 0, 'clicking it opens Who’s free for that day');
await p9.locator('dialog[open] [data-add]').first().click(); await p9.waitForTimeout(400); await p9.locator('dialog[open] button[value="close"]').click(); await p9.waitForTimeout(300);
ok(await bf.locator('.weekblock').first().locator('td.cell[data-person][data-o="0"][draggable="true"]').count() === 1, 'Add puts them on, and the Builder shows it');
// a shift typed by hand counts too: the day stops asking for cover, and two people on 11 to 7 (7.5h paid each) fill two 8h needs
const rows0 = await bf.locator('.fillrow').count(), open0 = await bf.locator('.result-head .meta').innerText();
ok(await bf.locator('.weekblock').first().locator('tfoot td.short[data-whofree="' + dt0 + '"]').count() === 1, 'one on of the two needed: the day is still red');
await bf.locator('.weekblock').first().locator('td.cell[data-person][data-o="0"]:not([draggable])').filter({ hasText: 'OFF' }).first().click();
await bf.locator('.typein input').fill('11-7'); await bf.locator('.typein input').press('Enter'); await p9.waitForTimeout(400);
const cell0 = bf.locator('.weekblock').first().locator('tfoot td[data-whofree="' + dt0 + '"]');
ok(/full/.test(await cell0.getAttribute('class')) && !/short/.test(await cell0.getAttribute('class')) && /15\.5\/16/.test(await cell0.innerText()), 'a second person typed in (11 to 7) covers the day: ' + (await cell0.innerText()).trim() + ', ticked, not red');
ok(await bf.locator('.fillrow').count() === rows0 - 1 && await bf.locator('.result-head .meta').innerText() !== open0 && await count(p9, '#bh-strip .nc[data-fill="' + dt0 + '"]') === 0, 'and the day drops off How to fix, the open-shift count and the red strip');
// moving a shift off a covered day opens it again
const mv = bf.locator('.weekblock').first().locator('td.cell[data-person][data-o="0"][draggable="true"]').first(), mvp = await mv.getAttribute('data-person');
const tgt = bf.locator('.weekblock').first().locator('td.cell[data-person="' + mvp + '"]:not([draggable])').filter({ hasText: 'OFF' }).first();
if (await tgt.count()) { await mv.dragTo(tgt); await p9.waitForTimeout(400); ok(/short/.test(await cell0.getAttribute('class')) && await bf.locator('.fillrow').count() >= rows0 - 1, 'dragging a shift off that day makes it red again'); await p9.click('#rota-tools [data-act="undo"]'); await p9.waitForTimeout(400); ok(/full/.test(await cell0.getAttribute('class')), 'and Undo covers it again'); }
ok(await bf.locator('.fillrow .freebtn').count() > 0 || !(await bf.locator('.fillrow').count()), 'How to fix has a Who’s free button on each shift it couldn’t fill');
// someone from another shop: click a day in their row
await bf.locator('tr.othrow').first().locator('td.oth').nth(2).click(); await p9.waitForSelector('dialog[open] select[name="who"]');
ok(await p9.locator('dialog[open] select[name="who"]').inputValue() === T.ids.Lou, 'a click in their row opens Add cover with them picked');
await p9.locator('dialog[open] button[type="submit"]').click(); await p9.waitForTimeout(500);
ok(await bf.locator('tr.othrow .cov').count() === 1, 'their cover shows in their row');
await bf.locator('tr.othrow td.oth:has(.cov)').click(); await p9.waitForSelector('dialog[open] [data-x="remove"]');
await p9.locator('dialog[open] [data-x="remove"]').click(); await p9.waitForTimeout(500);
ok(await bf.locator('tr.othrow .cov').count() === 0 && await shiftsIn() > 20, 'Remove takes only that cover off');
await p9.click('#rota-tools [data-act="undo"]'); await p9.waitForTimeout(500);
ok(await bf.locator('tr.othrow .cov').count() === 1, 'and Undo brings it back');
// repeat a week
const wk1 = await bf.locator('.weekblock').first().locator('td.cell[data-person][draggable="true"]').count();
await bf.locator('[data-repeat-week]').first().click(); await p9.waitForTimeout(600);
ok(await bf.locator('.weekblock').nth(3).locator('td.cell[data-person][draggable="true"]').count() === wk1, 'Repeat in later weeks copies week 1 down the rota');
// the Planner's rules sit under the Builder
ok(await count(p9, '#rota-checks .rules-row [data-rule]') === 4, 'Rules to check are under the Builder');
// downloads from the Builder's own buttons
for (const kind of ['xlsx', 'csv']) {
  const [dl] = await Promise.all([p9.waitForEvent('download', { timeout: 8000 }).catch(() => null), bf.locator('#' + kind + 'Btn').click()]);
  ok(!!dl && new RegExp('\\.' + kind + '$').test(dl.suggestedFilename()), 'Download ' + kind + ' from the Builder: ' + (dl ? dl.suggestedFilename() : 'nothing'));
}
// one Save: what the Builder shows is what the server gets, cover included
const total = await shiftsIn() + await bf.locator('tr.othrow .cov').count(), before20 = named('rota_save').length;
await p9.click('#rota-tools [data-act="save"]'); await saved(p9);
const sent = named('rota_save').slice(before20)[0];
ok(!!sent && sent.shifts.length === total && sent.shifts.some(x => x.employee_id === T.ids.Lou), 'Save sends all ' + total + ' shifts, the team’s and the cover: ' + (sent ? sent.shifts.length : 'nothing sent'));
ok(await count(p9, 'iframe.builder') === 1 && await shiftsIn() + await bf.locator('tr.othrow .cov').count() === total && /Draft/.test(await chip()), 'after Save the Builder is still open on the same rota');
// the plain grid is one click away under More, and the choice sticks
await p9.click('#rota-tools details.more summary'); await p9.click('#rota-tools [data-act="editor"]'); await p9.waitForSelector('table.ov.typing');
ok(await count(p9, 'iframe.builder') === 0 && /Setup\s+Build/.test(await tools(p9)), 'More, Type on a plain grid instead: the grid editor');
await p9.click('#rota-tools details.more summary'); await p9.click('#rota-tools [data-act="editor"]'); await p9.waitForSelector('iframe.builder');
await p9.click('#rota-tools [data-act="done"]'); await p9.waitForSelector('#rota-tools [data-act="edit"]');
ok(await count(p9, 'iframe.builder') === 0 && await count(p9, 'table.ov') >= 1, 'Done goes back to the rota as everyone sees it');
ok(p9.errs.length === 0, 'no page errors: ' + p9.errs.join('; '));
// every shop is shut on Christmas Day and New Year's Day: nobody is needed, and Build leaves them empty
const p10 = await page(c20);
await p10.goto('http://localhost:8123/index.html#rota?group=' + NH + '&month=2026-12'); await p10.waitForSelector('#rota-tools [data-act="edit"]:not([disabled])');
await p10.click('[data-act="edit"]'); await p10.waitForSelector('iframe.builder');
const xf = p10.frameLocator('iframe.builder'); await xf.locator('.result-head').waitFor();
ok(await xf.locator('tfoot td.closed[data-whofree="2026-12-25"]').count() === 1 && await xf.locator('tfoot td.closed[data-whofree="2027-01-01"]').count() === 1 && await xf.locator('tfoot td.closed').count() === 2, '25 Dec and 1 Jan show Closed in the cover row, and only those');
await xf.locator('#generate').click(); await p10.waitForFunction(() => /Unsaved/.test(document.querySelector('#rota-tools').textContent));
const xmas = await xf.locator('td.cell[data-person][data-o="18"][draggable="true"]').count(), nyd = await xf.locator('td.cell[data-person][data-o="25"][draggable="true"]').count();
ok(xmas === 0 && nyd === 0 && await xf.locator('td.cell[data-person][data-o="17"][draggable="true"]').count() > 0, 'Build puts nobody on either day (and does fill the day before)');
ok(!/25 Dec|1 Jan/.test(await p10.locator('#bh-strip').innerText()) && !/25 Dec|01 Jan/.test(await xf.locator('.fills').innerText().catch(() => '')), 'neither day is asked to be covered');
await xf.locator('tfoot td[data-whofree="2026-12-25"]').click(); await p10.waitForSelector('dialog[open] .fill-body');
ok(/closed on Christmas Day/.test(await p10.locator('dialog[open] .fill-state').innerText()) && await p10.locator('dialog[open] [data-x="closed"]').isHidden(), 'Who’s free says every shop is closed on Christmas Day');
ok(p10.errs.length === 0, 'no page errors: ' + p10.errs.join('; '));
})();

console.log(pass + ' passed, ' + fail + ' failed'); await b.close(); if (fail) process.exit(1);
