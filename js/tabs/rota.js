/* Rota tab. Every shop and every head-office team has a rota you can open:
 *  - shops: shift times. Edit rota turns the grid itself into the editor (type a day's times, drag to move,
 *    Build fills it from the shop's setup), then it is published;
 *  - office teams: everyone works set hours, so each week fills itself in; a day that's different is changed
 *    on the rota (saved straight away), with bank holidays, time off and sickness on top.
 * Overviews (Everyone, All shops, Head office) show the whole company by week or month, with rota statuses
 * and deadlines (js/overview.js). A rota opens to read; Edit rota brings up the tools.
 * Who sees what: admin edits every rota; a manager edits the rotas they look after and sees the overviews for
 * their own people; HR reads every rota; staff see the rotas they're on, once published (a draft stays hidden). */
(function () {
  'use strict';
  var Y = window.Y2K;
  var DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  var MONTHS = Y.MONTHS;
  var OVERVIEWS = [['all', 'Everyone'], ['shops', 'All shops'], ['office', 'Head office']];
  var s = { groupId: '', month: '', week: '', mode: 'view', data: null, dirty: false, saving: false, phone: 'day', day: '',
    draft: null, undo: [], fresh: false, checks: null, built: false, building: false, stale: false };
  var view, engine = null, setupTimer = null, checkTimer = null, pop = null, drag = null, seq = 0, awaySeq = -1;

  /* ---------- dates ---------- */
  var pad = Y.pad, d0 = Y.d0, addDays = Y.addDays;
  var DAYFULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  function days(a, b) { var out = []; for (var x = a; x <= b; x = addDays(x, 1)) out.push(x); return out; }
  function thisMonth() { return Y.today().slice(0, 7); }
  function shiftMonth(m, n) { var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + n; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + '-' + pad(mo + 1); }
  function monthLabel(m) { return MONTHS[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4); }
  function niceDate(str) { var d = d0(str); return DOW[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()].slice(0, 3); }
  function mondayOnOrBefore(str) { var d = d0(str); return addDays(str, -((d.getUTCDay() + 6) % 7)); }

  /* ---------- groups and their people ---------- */
  function isOverview(id) { return OVERVIEWS.some(function (o) { return o[0] === id; }); }
  // The rotas this person can open: every one for HR and admin, otherwise the ones they look after or are on.
  function groups() {
    var all = Y.state().groups || [], me = Y.me();
    if (Y.rank() >= 2) return all;
    var ok = {}; (me.manage || []).concat(me.member || []).forEach(function (id) { ok[id] = 1; });
    return all.filter(function (g) { return ok[g.id]; });
  }
  function overviews() { return Y.rank() >= 1; }
  function canEdit() { return !!s.data && s.data.access === 'edit' && !Y.viewing(); }
  // Booking time off from the rota: managers and up, for anyone on it but themselves (the admin can).
  function canBook(pid) { return Y.rank() >= 1 && !Y.viewing() && !!s.data && s.data.access !== 'published' && (pid == null || pid !== Y.state().me_id || Y.rank() >= 3); }
  function group() { return groups().filter(function (g) { return g.id === s.groupId; })[0]; }
  // Shops build a rota each month; every other team works set hours (rota_mode "days" or "none" from before).
  function office() { var g = group(); return !!g && g.rota_mode !== 'shifts'; }
  function person(id) { return Y.state().byId[id]; }
  var shopRole = Y.shopRole;
  // The rota's rows: Y.membersOf (teams in their set order; shops' shop-floor staff, managers first,
  // with anyone added or left out in Admin), with short names that stay unique on the rota.
  function membersOf(g) {
    var list = Y.membersOf(g), firsts = {};
    list.forEach(function (p) { var f = Y.first(p); firsts[f] = (firsts[f] || 0) + 1; });
    return list.map(function (p) {
      var f = Y.first(p), sur = (p.full_name || '').trim().split(/\s+/).slice(-1)[0] || '';
      return { id: p.id, first: f, name: firsts[f] > 1 ? f + ' ' + sur.charAt(0) : f, pattern: p.working_pattern || '', manager: /manager|supervisor|lead|founder/i.test(p.job_title || '') };
    });
  }
  // Approved time off and sickness for these people, clipped to the rota's dates.
  function timeOff(mem) {
    var d = s.data, p = d.period, ids = {}; mem.forEach(function (m) { ids[m.id] = 1; });
    function clip(list, kind) {
      return (list || []).filter(function (x) { return ids[x.employee_id]; }).map(function (x) {
        var a = x.start_date < p.start_date ? p.start_date : x.start_date, e = x.end_date || p.end_date;
        return { id: x.id, employee_id: x.employee_id, start_date: a, end_date: e > p.end_date ? p.end_date : e, kind: kind, type: x.type || null };
      }).filter(function (x) { return x.start_date <= x.end_date; });
    }
    return clip(d.holidays, 'holiday').concat(clip(d.sickness, 'sick'));
  }

  /* ---------- editing a shop's rota ----------
   * Edit rota keeps the same grid and gives it a working copy of the shifts (the draft): click a day and type
   * its times, drag a shift to move or swap it, Build fills the grid from the shop's setup. Nothing reaches the
   * server until Save. The builder (rota/builder.html, in a frame) is the engine behind Build and the Setup
   * panel: it is fetched the first time either is used and stays off screen otherwise. */
  Y.rotaHost = {
    // The builder's team is the people based at this shop. Anyone from another shop (it's one of their extra
    // places, or they're covering) is put on by hand, under the divider: Build works around them, never places them.
    context: function () {
      var g = group(), d = s.data, mem = homeOf(g);
      return { group: g, period: d.period, members: mem, setup: d.setup, readonly: false, panel: true, shifts: s.draft ? teamShifts() : [], timeOff: timeOff(mem) };
    },
    saveSetup: function (cfg) {
      if (s.data) s.data.setup = cfg;
      clearTimeout(setupTimer);
      var gid = s.groupId;
      setupTimer = setTimeout(function () { setupTimer = null; putSetup(gid, cfg); }, 1200);
    },
    showPerson: function (id) { Y.showPerson(id); },
    toast: function (msg) { Y.toast(msg); },
    dirty: function () { /* the draft here is what counts */ },
    resize: function () { /* the panel scrolls by itself */ }
  };
  function editing() { return s.mode === 'edit' && !!s.draft; }
  // The shifts on screen: the draft while editing, otherwise what's saved
  function shiftsNow() { return editing() ? s.draft : (s.data && s.data.shifts) || []; }
  function plain(x) { return { employee_id: x.employee_id, shift_date: x.shift_date, start_time: hm5(x.start_time), end_time: hm5(x.end_time), break_minutes: x.break_minutes == null ? null : x.break_minutes, note: x.note || null }; }
  // A shop's own people: based there. (Y.membersOf also lists people who have it as an extra place.)
  function homeOf(g) {
    var here = g ? Y.storeName(g.store_id) : '';
    return membersOf(g).filter(function (m) { var pp = person(m.id); return !!pp && pp.location === here; });
  }
  function ownIds() { var o = {}; homeOf(group()).forEach(function (m) { o[m.id] = 1; }); return o; }
  function paidHours(x) { return Math.round(Math.max(0, mins(x.end_time) - mins(x.start_time) - (x.break_minutes || 0)) / 15) / 4; }
  // What the builder can't know from its setup: who from another shop is already on this rota (they count toward
  // the day's cover), and which days this shop's own people are at another shop (Build leaves those free)
  function extraFor() {
    var mine = ownIds(), names = {}, cover = [], away = [];
    s.draft.forEach(function (x) {
      var pp = person(x.employee_id); if (mine[x.employee_id] || !pp) return;
      if (!names[pp.id]) { var n = Y.first(pp) + ' (' + (pp.location ? Y.shortPlace(pp.location) : 'cover') + ')', k = 2, base = n; while (Object.keys(names).some(function (id) { return names[id] === n; })) n = base + ' ' + k++; names[pp.id] = n; }
      cover.push({ who: names[pp.id], date: x.shift_date, hours: paidHours(x), tm: [hm5(x.start_time), hm5(x.end_time)] });
    });
    (s.data.elsewhere || s.data._away || []).forEach(function (x) {
      if (mine[x.employee_id]) away.push({ employee_id: x.employee_id, date: x.shift_date, hours: paidHours(x), label: awayLabel(x, person(x.employee_id)), tm: [hm5(x.start_time), hm5(x.end_time)] });
    });
    return { cover: cover, away: away };
  }
  function sorted(list) { return list.map(plain).map(function (x) { return JSON.stringify(x); }).sort().join(); }
  function startDraft() { s.draft = (s.data.shifts || []).map(plain); s.undo = []; s.checks = null; s.built = false; s.dirty = false; }
  function pushUndo() { s.undo.push(JSON.stringify(s.draft)); if (s.undo.length > 60) s.undo.shift(); }
  // After any change to the draft: paint it, and put the cursor back (optionally straight into typing)
  function changed(focusKey, open) {
    s.dirty = sorted(s.draft) !== sorted(s.data.shifts || []);
    tools(); gridPaint(); queueCheck();
    var td = focusKey && cellEl(focusKey);
    if (td) { if (open) openEditor(td); else td.focus({ preventScroll: true }); }
  }
  function undo() {
    if (!editing() || !s.undo.length) return;
    closeEditor(); s.draft = JSON.parse(s.undo.pop()); changed();
  }
  function cellEl(k) { return view.querySelector('#rota-body td[data-edit="' + k + '"]'); }
  function at(pid, dt) { return s.draft.filter(function (x) { return x.employee_id === pid && x.shift_date === dt; }).sort(function (a, b) { return a.start_time < b.start_time ? -1 : 1; }); }
  // Unpaid break for a shift typed by hand: the shop's own rule from its setup (30 minutes once 6 paid hours are left)
  function breakFor(a, b) {
    var tm = (s.data.setup && s.data.setup.timing) || {}, brk = tm.brk != null ? +tm.brk : 30, th = tm.thresh != null ? +tm.thresh : 6;
    return brk && (mins(b) - mins(a) - brk) / 60 >= th ? brk : null;
  }
  // A day's shifts for one person, replaced by what was typed ([] clears the day). False when nothing changed.
  function setCell(pid, dt, list) {
    var old = at(pid, dt);
    var next = list.map(function (t) {
      var o = old.filter(function (x) { return x.start_time === t.start && x.end_time === t.end; })[0];
      return { employee_id: pid, shift_date: dt, start_time: t.start, end_time: t.end, break_minutes: t.brk != null ? t.brk : o ? o.break_minutes : breakFor(t.start, t.end), note: o ? o.note : old.length === 1 && list.length === 1 ? old[0].note : null };
    });
    if (JSON.stringify(old) === JSON.stringify(next)) return false;
    pushUndo();
    s.draft = s.draft.filter(function (x) { return !(x.employee_id === pid && x.shift_date === dt); }).concat(next);
    return true;
  }
  // "9-5", "09:30-17:30", "10am-6pm", two shifts as "9-13, 15-19"; empty or "off" clears. Null when it can't be read.
  function parseCell(str) {
    var t = String(str || '').trim();
    if (!t || /^(off|x|-|–)$/i.test(t)) return [];
    var out = t.split(/\s*[,;+&]\s*/).filter(Boolean).map(parseShift);
    return out.some(function (x) { return !x; }) ? null : out.sort(function (a, b) { return a.start < b.start ? -1 : 1; });
  }
  // The times used most on this rota, for one-click filling
  function usualShifts(n) {
    var seen = {}; s.draft.forEach(function (x) { var k = x.start_time + '-' + x.end_time; seen[k] = (seen[k] || 0) + 1; });
    var top = Object.keys(seen).sort(function (a, b) { return seen[b] - seen[a] || (a < b ? -1 : 1); }).slice(0, n);
    return top.length ? top.sort() : ['10:00-18:30', '11:00-19:30'];
  }
  function closeEditor() { if (pop) { pop.remove(); pop = null; } }
  function openEditor(td, seed) {
    closeEditor();
    var key = td.getAttribute('data-edit'), kk = key.split('|'), pid = kk[0], dt = kk[1], pp = person(pid), cur = at(pid, dt), esc = Y.esc;
    var val = cur.map(function (x) { return x.start_time + '-' + x.end_time; }).join(', ');
    pop = document.createElement('div'); pop.className = 'cell-edit';
    pop.innerHTML = '<label><span>' + esc((pp ? Y.first(pp) : '') + ' · ' + niceDate(dt)) + '</span>' +
      '<input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="9-5" aria-label="Shift times" value="' + esc(seed != null ? seed : val) + '"></label>' +
      '<div class="ce-quick">' + usualShifts(3).map(function (q) { var x = q.split('-'); return '<button type="button" data-q="' + q + '">' + esc(Y.shiftTime(x[0], x[1], true)) + '</button>'; }).join('') +
      (cur.length ? '<button type="button" class="ce-clear" data-q="">Day off</button>' : '') + '</div>' +
      '<p class="err" role="alert"></p><small class="muted">Enter saves and moves down, Tab moves along</small>';
    document.body.appendChild(pop);
    var r = td.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight, vw = document.documentElement.clientWidth;
    var top = r.bottom + 4 + h > window.innerHeight && r.top - h - 4 > 0 ? r.top - h - 4 : r.bottom + 4;
    pop.style.left = Math.max(8, Math.min(r.left, vw - w - 8)) + window.scrollX + 'px';
    pop.style.top = top + window.scrollY + 'px';
    td.classList.add('sel');
    var inp = pop.querySelector('input'), err = pop.querySelector('.err'), touched = seed != null;
    inp.focus({ preventScroll: true }); if (seed == null) inp.select(); else inp.setSelectionRange(inp.value.length, inp.value.length);
    function commit(move, goTo) {
      var list = parseCell(inp.value);
      if (!list) { err.textContent = 'Type the times like 9-5 or 09:30-17:30. Leave it empty for a day off.'; inp.select(); return false; }
      for (var i = 1; i < list.length; i++) if (list[i].start < list[i - 1].end) { err.textContent = 'Those two shifts overlap.'; return false; }
      var next = goTo || (move ? neighbour(td, move) : null), did = setCell(pid, dt, list);
      closeEditor();
      // no block, but say so: cover at another shop at the same time is what shows (and counts) that day
      var aw = did && list.length && pp ? ((s.data.elsewhere || s.data._away || []).filter(function (x) { return x.employee_id === pid && x.shift_date === dt; })) : [];
      if (aw.length && pp.location === Y.storeName(group().store_id) && Y.coveredOver(at(pid, dt), aw).length) Y.toast(Y.first(pp) + ' is at ' + awayLabel(aw[0], pp).replace(/^(At|Cover for) /, '') + ' ' + Y.shiftTime(aw[0].start_time, aw[0].end_time) + ' that day, so that shows instead');
      else if (did && list.length && pp && pp.location !== Y.storeName(group().store_id)) {
        var clash = Y.coveredOver(around().map[pid + '|' + dt] || [], at(pid, dt))[0];
        if (clash) Y.toast(Y.first(pp) + ' is already down ' + awayLabel(clash, pp).replace(/^At /, 'at ').replace(/^Cover for /, 'covering ') + ' ' + Y.shiftTime(clash.start_time, clash.end_time) + ' that day');
      }
      if (did) changed(next || key, !!next);
      else { var el = cellEl(next || key); if (el) { el.classList.remove('sel'); if (next) openEditor(el); else el.focus({ preventScroll: true }); } }
      return true;
    }
    pop._commit = commit;
    inp.addEventListener('input', function () { touched = true; err.textContent = ''; });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); closeEditor(); td.classList.remove('sel'); td.focus({ preventScroll: true }); }
      else if (e.key === 'Enter') { e.preventDefault(); commit(e.shiftKey ? 'up' : 'down'); }
      else if (e.key === 'Tab') { e.preventDefault(); commit(e.shiftKey ? 'left' : 'right'); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); commit(e.key === 'ArrowDown' ? 'down' : 'up'); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && !touched && val) { e.preventDefault(); inp.value = ''; commit(); }
    });
    pop.addEventListener('click', function (e) {
      var q = e.target.closest('[data-q]'); if (!q) return;
      inp.value = q.getAttribute('data-q'); commit();
    });
  }
  // The editable day next to this one (same person for left and right, same day for up and down)
  function neighbour(td, move) {
    var tr = td.parentNode, i = Array.prototype.indexOf.call(tr.children, td), el = null;
    if (move === 'right' || move === 'left') {
      for (el = td; (el = move === 'right' ? el.nextElementSibling : el.previousElementSibling);) if (el.hasAttribute('data-edit')) break;
    } else {
      for (var row = tr; (row = move === 'down' ? row.nextElementSibling : row.previousElementSibling);) { el = row.children[i]; if (el && el.hasAttribute && el.hasAttribute('data-edit')) break; el = null; }
    }
    return el ? el.getAttribute('data-edit') : null;
  }
  // Drag a shift onto another day or person: it moves there, or the two swap
  function moveShift(from, to) {
    if (from === to) return;
    var a = from.split('|'), b = to.split('|'), A = at(a[0], a[1]), B = at(b[0], b[1]);
    if (!A.length) return;
    pushUndo();
    A.forEach(function (x) { x.employee_id = b[0]; x.shift_date = b[1]; });
    B.forEach(function (x) { x.employee_id = a[0]; x.shift_date = a[1]; });
    changed(to);
  }
  // Keys on a day in the grid (not while typing in it)
  function onGridKey(e) {
    var td = e.target.closest && e.target.closest('td[data-edit]'); if (!td || !editing()) return false;
    var kk = td.getAttribute('data-edit').split('|'), go = { ArrowRight: 'right', ArrowLeft: 'left', ArrowDown: 'down', ArrowUp: 'up' }[e.key];
    if (go) { var n = neighbour(td, go), el = n && cellEl(n); if (el) { e.preventDefault(); el.focus(); } return true; }
    if (e.key === 'Enter' || e.key === 'F2' || e.key === ' ') { e.preventDefault(); openEditor(td); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (setCell(kk[0], kk[1], [])) changed(td.getAttribute('data-edit')); return true; }
    if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); openEditor(td, e.key); return true; }
    return false;
  }
  // A click away from the typing box keeps what was typed (if it reads as times); a click on another day goes straight to it
  document.addEventListener('mousedown', function (e) {
    if (!pop || pop.contains(e.target)) return;
    var td = e.target.closest && e.target.closest('td[data-edit]');
    if (!pop._commit(null, td && td.getAttribute('data-edit'))) { closeEditor(); var sel = view && view.querySelector('td.sel'); if (sel) sel.classList.remove('sel'); }
  }, true);
  window.addEventListener('hashchange', closeEditor);
  // closing the tab or reloading with a rota half typed: the browser asks first
  window.addEventListener('beforeunload', function (e) { if (editing() && s.dirty && view && view.querySelector('#rota-body .ov')) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('keydown', function (e) {
    if (!editing() || !view || !document.body.contains(view)) return;
    if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'z' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName || '') && !document.querySelector('dialog[open]')) { e.preventDefault(); undo(); }
  });

  function saveRota() {
    var d = s.data, p = d.period, list = s.draft.map(plain);
    closeEditor(); s.saving = true; tools();
    return Y.api('rota_save', { group_id: s.groupId, start_date: p.start_date, end_date: p.end_date, shifts: list }).then(function (r) {
      s.saving = false;
      if (s.data !== d) return r;
      d.period = r.period; d.shifts = list;
      if (s.draft) s.dirty = sorted(s.draft) !== sorted(list);
      tools(); return r;
    }, function (e) { s.saving = false; tools(); throw e; });
  }
  function putSetup(gid, cfg) {
    if (!canEdit()) return Promise.resolve();
    return Y.api('setup_save', { group_id: gid, setup: cfg }).catch(function (e) { Y.toast('Setup not saved: ' + e.message); });
  }

  /* ---------- the builder: Build and the Setup panel ---------- */
  function panelEl() { return view && view.querySelector('#rota-panel'); }
  // Resolves with the builder's own API (window.Y2KB in its frame), loading it the first time
  function getEngine() {
    if (engine) return engine;
    var box = panelEl().querySelector('.rp-frame'), mine = seq;
    var pr = engine = new Promise(function (res, rej) {
      var f = document.createElement('iframe'); f.title = 'Rota setup'; f.src = '/rota/builder.html';
      f.addEventListener('load', function () { var B = f.contentWindow && f.contentWindow.Y2KB; if (B && B.build && mine === seq) res(B); else rej(new Error('The builder didn’t load. Try again.')); });
      box.innerHTML = ''; box.appendChild(f);
    });
    pr.catch(function () { if (engine === pr) engine = null; });
    return pr;
  }
  function dropEngine() {
    engine = null; clearTimeout(checkTimer);
    var p = panelEl(); if (p) { p.querySelector('.rp-frame').innerHTML = ''; p.classList.remove('open'); p.setAttribute('aria-hidden', 'true'); }
  }
  function openPanel() {
    var p = panelEl(); closeEditor();
    p.classList.add('open'); p.setAttribute('aria-hidden', 'false');
    getEngine().catch(function (e) { Y.toast(e.message); closePanel(); });
    p.querySelector('[data-act="panel-close"]').focus();
  }
  function closePanel() {
    var p = panelEl(); if (!p || !p.classList.contains('open')) return;
    p.classList.remove('open'); p.setAttribute('aria-hidden', 'true');
    // the setup is saved as the panel closes, not a moment later
    if (setupTimer && s.data) { clearTimeout(setupTimer); setupTimer = null; putSetup(s.groupId, s.data.setup); }
    queueCheck();
  }
  function build(again) {
    if (s.building || !editing()) return;
    s.building = true; tools();
    getEngine().then(function (B) {
      s.building = false;
      var r = B.build(again, extraFor());
      if (r.error) { tools(); Y.toast(r.error); return; }
      var mine = ownIds();
      pushUndo();
      s.draft = s.draft.filter(function (x) { return !mine[x.employee_id]; }).concat(r.shifts);
      s.checks = r.checks; s.built = true;
      closePanel(); changed();
      Y.toast(r.shifts.length + ' shifts built' + (r.open ? ', ' + r.open + ' couldn’t be filled' : '') + '. Undo brings back what was there.');
    }).catch(function (e) { s.building = false; tools(); Y.toast(e.message || 'Couldn’t build'); });
  }
  // The builder's checks (hours against contract, weekends off, days it couldn't fill) follow the draft once it's loaded
  function queueCheck() {
    clearTimeout(checkTimer);
    if (!engine || !editing()) return;
    checkTimer = setTimeout(function () {
      var pr = engine; if (!pr || !editing()) return;
      pr.then(function (B) { if (engine !== pr || !editing()) return; s.checks = B.check(teamShifts(), extraFor()); checksPaint(); }).catch(function () {});
    }, 500);
  }
  function teamShifts() { var mine = ownIds(); return s.draft.filter(function (x) { return mine[x.employee_id]; }); }
  function exportAs(kind) {
    if (!editing()) return;
    getEngine().then(function (B) { B.exportAs(kind, teamShifts(), extraFor()); }).catch(function (e) { Y.toast(e.message); });
  }
  function checksHtml() {
    var list = editing() ? s.checks : null; if (!list || !list.length) return '';
    var rank = { bad: 0, warn: 1, info: 2 }, who = {}, order = [], daysOut = [];
    list.forEach(function (c) {
      if (!c.id) { daysOut.push(c); return; }
      if (!who[c.id]) { who[c.id] = { name: c.who, lvl: 2, by: {}, titles: [] }; order.push(c.id); }
      var w = who[c.id]; w.lvl = Math.min(w.lvl, rank[c.level] == null ? 2 : rank[c.level]);
      if (!w.by[c.title]) { w.by[c.title] = []; w.titles.push(c.title); }
      w.by[c.title].push(c.when ? c.when + ' (' + c.text + ')' : c.text);
    });
    order.sort(function (a, b) { return who[a].lvl - who[b].lvl; });
    var esc = Y.esc, n = order.length + (daysOut.length ? 1 : 0);
    var html = '<details class="card issues checks"' + (n <= 6 ? ' open' : '') + '><summary><h2>Hours and rules <span class="chip ' + (list.some(function (c) { return c.level === 'bad'; }) ? 'bad' : 'warn') + '">' +
      (order.length ? order.length + (order.length === 1 ? ' person' : ' people') : '') + (order.length && daysOut.length ? ', ' : '') + (daysOut.length ? daysOut.length + (daysOut.length === 1 ? ' day short' : ' days short') : '') + '</span></h2></summary><ul>';
    if (daysOut.length) html += '<li><b>Couldn’t fill</b> ' + esc(daysOut.map(function (c) { return c.when + ' (' + c.text.replace(/^Couldn't fill: /, '') + ')'; }).join(', ')) + '</li>';
    order.forEach(function (id) {
      var w = who[id];
      html += '<li class="lv' + w.lvl + '"><button class="link" type="button" data-person="' + esc(id) + '">' + esc(w.name) + '</button> ' +
        w.titles.map(function (t) { return '<span>' + esc(t + ': ' + w.by[t].join(', ')) + '</span>'; }).join(' ') + '</li>';
    });
    return html + '</ul><p class="muted small">From the shop’s setup. Change a contract or a rule under Setup.</p></details>';
  }
  function checksPaint() { var el = view && view.querySelector('#rota-checks'); if (el) el.innerHTML = checksHtml(); }

  /* ---------- page ---------- */
  function render(el) {
    view = el;
    var gs = groups(), q = Y.hashQuery();
    if (q.group && ((isOverview(q.group) && overviews()) || gs.some(function (g) { return g.id === q.group; }))) s.groupId = q.group;
    if (/^\d{4}-\d{2}$/.test(q.month || '')) s.month = q.month;
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.week || '')) s.week = q.week;
    if (isOverview(s.groupId) && !overviews()) s.groupId = '';
    if (!isOverview(s.groupId) && !group()) s.groupId = Y.rank() >= 2 ? 'all' : homeGroup() || (overviews() ? 'all' : '');
    if (!s.groupId) {
      view.innerHTML = '<div class="empty-note">You’re not on a rota yet. When your manager adds you to one and publishes it, it shows here.</div>';
      return;
    }
    if (!s.month) { s.month = thisMonth(); if (Y.today() < addDays(s.month + '-01', ((8 - d0(s.month + '-01').getUTCDay()) % 7))) s.month = shiftMonth(s.month, -1); }
    s.mode = 'view';
    var opt = function (id, label, hint) { return '<option value="' + Y.esc(id) + '"' + (id === s.groupId ? ' selected' : '') + '>' + Y.esc(label) + (hint ? ' · ' + hint : '') + '</option>'; };
    var hint = function (g) { return g.rota_mode !== 'shifts' ? 'set hours' : ''; };
    view.innerHTML =
      '<div class="bar rota-bar">' +
      '<select id="r-group" aria-label="Rota">' + (overviews() ? '<optgroup label="' + (Y.rank() >= 2 ? 'Whole company' : 'Your people') + '">' + OVERVIEWS.map(function (o) { return opt(o[0], o[1]); }).join('') + '</optgroup>' : '') +
      optgroup('Shops', gs.filter(function (g) { return g.kind === 'shop'; }).map(function (g) { return opt(g.id, g.name, hint(g)); }).join('')) +
      optgroup('Head office teams', gs.filter(function (g) { return g.kind === 'team'; }).map(function (g) { return opt(g.id, g.name, hint(g)); }).join('')) + '</select>' +
      '<div class="monthnav" id="r-nav"><button class="btn small ghost" id="r-prev" type="button" aria-label="Previous month">‹</button><b id="r-month"></b><button class="btn small ghost" id="r-next" type="button" aria-label="Next month">›</button></div>' +
      '</div><div id="rota-tools" class="actions rota-tools"></div><div id="rota-reqs"></div><div id="rota-body"></div><div id="rota-checks"></div>' +
      '<aside id="rota-panel" class="rota-panel" aria-hidden="true" aria-label="Rota setup"><header><div><h2>Setup</h2><small class="muted">The team, what each day needs and opening hours. Saved as you go.</small></div>' +
      '<button class="btn small" type="button" data-act="panel-close">Close</button></header><div class="rp-frame"></div>' +
      '<footer><span class="muted small">Build fills the rota from this setup.</span><span class="grow"></span><button class="btn primary" type="button" data-act="build">Build rota</button></footer></aside>';
    view.querySelector('#r-group').onchange = function (e) { if (leave()) { s.groupId = e.target.value; s.mode = 'view'; load(); } else e.target.value = s.groupId; };
    view.querySelector('#r-prev').onclick = function () { if (leave()) { s.month = shiftMonth(s.month, -1); s.mode = 'view'; load(); } };
    view.querySelector('#r-next').onclick = function () { if (leave()) { s.month = shiftMonth(s.month, 1); s.mode = 'view'; load(); } };
    view.querySelector('#rota-tools').onclick = onTool;
    view.querySelector('#rota-panel').onclick = onTool;
    Y.onDecide(view.querySelector('#rota-reqs'), decided);
    load();
  }
  function optgroup(label, inner) { return inner ? '<optgroup label="' + label + '">' + inner + '</optgroup>' : ''; }
  // Staff land on the rota they're on (their home shop first).
  function homeGroup() {
    var me = Y.state().byId[Y.state().me_id], gs = groups();
    var mine = me ? Y.rotaGroupsFor(me).filter(function (g) { return gs.indexOf(g) >= 0; }) : [];
    return (mine[0] || gs[0] || {}).id || '';
  }
  function leave() { return !s.dirty || window.confirm('This rota has changes that aren’t saved. Leave without saving?'); }
  function setHash() {
    var h = '#rota?group=' + encodeURIComponent(s.groupId) + '&month=' + s.month + (s.week ? '&week=' + s.week : '');
    if (location.hash !== h) history.replaceState(null, '', h);
  }

  function load() {
    s.data = null; s.dirty = false; s.draft = null; s.undo = []; s.fresh = false; s.stale = false; s.checks = null; s.built = false; s.building = false;
    seq++; closeEditor(); dropEngine();
    setHash();
    view.querySelector('#rota-reqs').innerHTML = ''; view.querySelector('#rota-checks').innerHTML = '';
    var body = view.querySelector('#rota-body');
    if (isOverview(s.groupId)) {
      view.querySelector('#r-nav').hidden = true;
      view.querySelector('#rota-tools').innerHTML = ''; view.querySelector('#rota-tools').classList.remove('editing');
      body.innerHTML = '<div class="loading">Loading…</div>';
      body.onclick = null;
      var want = s.groupId;
      Y.need('/js/overview.js').then(function () {
        if (want !== s.groupId) return;
        Y.overview.render(body, {
          scope: s.groupId, month: s.month, week: s.week,
          onState: function (st) { s.month = st.month; s.week = st.week; setHash(); },
          open: function (gid, month) { s.groupId = gid; s.month = month || s.month; view.querySelector('#r-group').value = gid; load(); }
        });
      }).catch(function (e) { body.innerHTML = '<p class="err">' + Y.esc(e.message) + '</p>'; });
      return;
    }
    view.querySelector('#r-nav').hidden = false;
    view.querySelector('#r-month').textContent = monthLabel(s.month);
    tools();
    body.innerHTML = '<div class="loading">Loading…</div>';
    // the last copy kept on this device shows at once (to read, not to edit); the server's follows and replaces it if it differs
    var mine = seq, wasEdit = s.mode === 'edit';
    Y.swr('rota_get', { group_id: s.groupId, month: s.month }, function (r, fresh, same) {
      if (mine !== seq || !view.querySelector('#rota-body')) return;
      if (!fresh) { if (wasEdit) return; r._away = Y.cache.get(awayKey()) || undefined; s.data = r; mount(); return; }
      s.fresh = true; s.stale = false;
      if (same && s.data) { tools(); return; }
      if (s.data && s.data._away && r.elsewhere === undefined) { r._away = s.data._away; r._awayPeriods = s.data._awayPeriods; }
      s.data = r; mount();
    }, function (e, shown) {
      if (mine !== seq) return;
      if (shown && s.data) { s.stale = true; tools(); } else body.innerHTML = '<p class="err">' + Y.esc(e.message) + '</p>';
    });
  }
  // The same rota again from the server, without leaving the screen: after a save (the shifts get their ids) or a
  // change to time off. A draft with unsaved changes stays as it is.
  function refetch() {
    var mine = seq, was = s.data;
    return Y.api('rota_get', { group_id: s.groupId, month: s.month }).then(function (r) {
      if (mine !== seq || s.data !== was || !view.querySelector('#rota-body')) return;
      if (was && was._away && r.elsewhere === undefined) { r._away = was._away; r._awayPeriods = was._awayPeriods; }
      Y.cache.set(Y.cacheName('rota_get', { group_id: s.groupId, month: s.month }), r);
      s.data = r;
      if (s.mode === 'edit' && !s.dirty) { var u = s.undo, c = s.checks, b = s.built; startDraft(); s.undo = u; s.checks = c; s.built = b; }
      if (s.draft) s.dirty = sorted(s.draft) !== sorted(r.shifts || []);
      if (pop) { tools(); reqPaint(); } else mount();
    }).catch(function () { /* what's on screen is still right */ });
  }
  function awayKey() { return 'away:' + s.groupId + '|' + s.month; }

  function mount() {
    s.saving = false;
    var body = view.querySelector('#rota-body'), d = s.data;
    if (s.mode === 'edit' && (d.hidden || office() || !canEdit() || !s.fresh)) s.mode = 'view';
    if (s.mode !== 'edit') { s.draft = null; s.dirty = false; closeEditor(); } else if (!s.draft) startDraft();
    tools(); reqPaint(); checksPaint();
    if (d.hidden) {
      body.onclick = null;
      body.innerHTML = '<div class="empty-note">The ' + Y.esc(monthLabel(s.month)) + ' rota isn’t out yet. It shows here as soon as your manager publishes it.</div>';
      return;
    }
    body.onkeydown = null; body.ondragstart = body.ondragover = body.ondragleave = body.ondrop = body.ondragend = null;
    var list = s.mode !== 'edit' && !office() && isPhone() && s.phone !== 'full';
    view.querySelector('#r-nav').hidden = !list;
    if (list) phonePaint(); else Y.need('/js/overview.js').then(function () { if (s.data === d) gridPaint(); });
    // a shop that builds its rota from a setup gets the builder's checks without asking: fetched once the grid is up
    if (editing() && !engine && d.setup && d.setup.settings) {
      var mine = seq;
      setTimeout(function () { if (mine === seq && editing() && !engine) getEngine().then(queueCheck).catch(function () {}); }, 600);
    }
  }

  /* ---------- a shop rota on a phone: one day at a time, or your week; the full grid is one tap away ----------
   * The grid squeezed into a phone cut every shift off, so the phone shows the day as a list: your shift first,
   * then who else is in (opening, middle or closing), then who's off. Week lists your own seven days. */
  function isPhone() { return !!(window.matchMedia && window.matchMedia('(max-width: 700px)').matches); }
  function phoneSeg() {
    var mine = !!membersOf(group()).filter(function (m) { return m.id === Y.state().me_id; }).length;
    var opts = [['day', 'Day'], ['week', mine ? 'My week' : 'Week'], ['full', 'Full rota']];
    return '<div class="seg rp-seg" role="group" aria-label="Show">' + opts.map(function (o) {
      return '<button type="button" data-rp="' + o[0] + '" aria-pressed="' + (s.phone === o[0]) + '">' + o[1] + '</button>';
    }).join('') + '</div>';
  }
  function phonePaint() {
    var d = s.data, p = d.period, body = view.querySelector('#rota-body'), t = Y.today(), me = Y.state().me_id;
    if (!s.day || s.day < p.start_date || s.day > p.end_date) s.day = t >= p.start_date && t <= p.end_date ? t : p.start_date;
    var mem = membersOf(group()), byId = {}; mem.forEach(function (m) { byId[m.id] = m; });
    var offs = timeOff(mem);
    function dayShifts(x) { return stand.filter(function (sh) { return sh.shift_date === x; }).sort(function (a, b) { return a.start_time < b.start_time ? -1 : a.start_time > b.start_time ? 1 : 0; }); }
    function offOn(x) { return offs.filter(function (o) { return o.start_date <= x && o.end_date >= x; }); }
    function offLabel(o) { return o.kind === 'sick' ? 'Sick' : Y.leave(o.type || 'holiday').label; }
    var shop = !office() && group(), hereName = shop ? Y.storeName(shop.store_id) : '', away = shop ? awayMap(phonePaint) : {};
    var stand = shop ? standing(away) : (d.shifts || []);
    function who(id) {
      var m = byId[id], pp = person(id), title = pp ? pp.job_title || '' : '';
      // from another shop: say so, and whether it's cover
      if (shop && pp && pp.location && pp.location !== hereName) title = ((pp.additional_locations || []).indexOf(hereName) < 0 && (shop.include_ids || []).indexOf(id) < 0 ? 'Cover · based at ' : 'Based at ') + pp.location;
      return { name: m ? m.name : pp ? Y.first(pp) : 'Someone', title: title };
    }
    function chip(sh, list) { var k = Y.shiftKind(sh, list); return '<span class="sk' + (k ? ' sk-' + k : '') + '"' + (k ? ' title="' + Y.KIND_NAME[k] + '"' : '') + '>' + Y.esc(Y.shiftTime(sh.start_time, sh.end_time)) + '</span>'; }
    var html = phoneSeg();
    if (s.phone === 'week') {
      var start = s.day, mon = addDays(start, -((Y.dow(start) + 6) % 7));
      html += '<div class="rp-nav"><button class="btn small ghost" type="button" data-rpday="' + addDays(mon, -7) + '" aria-label="Last week"' + (addDays(mon, -1) < p.start_date ? ' disabled' : '') + '>‹</button><b>Week of ' + Y.esc(Y.niceDay(mon)) + '</b>' +
        '<button class="btn small ghost" type="button" data-rpday="' + addDays(mon, 7) + '" aria-label="Next week"' + (addDays(mon, 7) > p.end_date ? ' disabled' : '') + '>›</button></div><div class="rp-card rp-week">';
      for (var i = 0; i < 7; i++) {
        var x = addDays(mon, i), list = dayShifts(x), mine = list.filter(function (sh) { return sh.employee_id === me; }), o = offOn(x).filter(function (z) { return z.employee_id === me; })[0];
        var inside = x >= p.start_date && x <= p.end_date, dt = d0(x);
        var right = !inside ? '<span class="sk off">Not on this rota</span>' : o ? '<span class="sk ' + (o.kind === 'sick' ? 'sick' : Y.leave(o.type || 'holiday').allowance ? 'hol' : 'leave') + '">' + Y.esc(offLabel(o)) + '</span>'
          : byId[me] ? (mine.length ? mine.map(function (sh) { return chip(sh, list); }).join(' ') : '<span class="sk off">Off</span>') : '';
        html += '<button type="button" class="rp-row' + (x === t ? ' now' : '') + '" data-rpgo="' + x + '"' + (inside ? '' : ' disabled') + '><span class="rp-d"><b>' + Y.DAY3[dt.getUTCDay()] + '</b> ' + dt.getUTCDate() + '</span>' +
          '<span class="rp-n muted small">' + (inside ? list.length + ' in' : '') + '</span>' + right + '</button>';
      }
      html += '</div><p class="muted small">Tap a day to see who’s in.</p>';
    } else {
      var x2 = s.day, list2 = dayShifts(x2), dt2 = d0(x2), mine2 = list2.filter(function (sh) { return sh.employee_id === me; });
      var myOff = offOn(x2).filter(function (z) { return z.employee_id === me; })[0], c = Y.groupColour(group());
      html += '<div class="rp-nav"><button class="btn small ghost" type="button" data-rpday="' + addDays(x2, -1) + '" aria-label="Day before"' + (x2 <= p.start_date ? ' disabled' : '') + '>‹</button>' +
        '<b>' + (x2 === t ? 'Today, ' : '') + Y.esc(Y.DAY3[dt2.getUTCDay()] + ' ' + dt2.getUTCDate() + ' ' + MONTHS[dt2.getUTCMonth()]) + '</b>' +
        '<button class="btn small ghost" type="button" data-rpday="' + addDays(x2, 1) + '" aria-label="Day after"' + (x2 >= p.end_date ? ' disabled' : '') + '>›</button></div>';
      if (byId[me]) {
        html += '<section class="me-next rp-me"' + (c ? ' style="--pc:' + Y.esc(c) + '"' : '') + '><div class="mn-when">You · ' + Y.esc(group().name) + '</div>' +
          (myOff ? '<div class="mn-time">' + Y.esc(offLabel(myOff)) + '</div>'
            : mine2.length ? mine2.map(function (sh) { var k = Y.shiftKind(sh, list2); return '<div class="mn-time">' + Y.esc(Y.shiftTime(sh.start_time, sh.end_time)) + '</div><div class="mn-sub">' + Y.esc([k ? Y.KIND_NAME[k] : '', sh.break_minutes ? sh.break_minutes + ' min break' : ''].filter(Boolean).join(' · ')) + '</div>'; }).join('')
            : '<div class="mn-time">Day off</div>') + '</section>';
      }
      var others = list2.filter(function (sh) { return sh.employee_id !== me; });
      html += '<section class="rp-card"><div class="rp-head"><b>' + (byId[me] ? 'Also in' : 'In') + '</b><span class="muted small">' + list2.length + ' on the floor</span></div>' +
        (others.length ? others.map(function (sh) { var w = who(sh.employee_id); return '<div class="rp-row"><span class="rp-who"><button class="link" type="button" data-person="' + Y.esc(sh.employee_id) + '">' + Y.esc(w.name) + '</button><small>' + Y.esc(w.title) + '</small></span>' + chip(sh, list2) + '</div>'; }).join('')
          : '<p class="muted small rp-none">Nobody else is on.</p>');
      // this shop's people who are at another shop today
      mem.forEach(function (m) {
        var pp = person(m.id); if (!pp || (pp.location && pp.location !== hereName)) return;
        (away[m.id + '|' + x2] || []).forEach(function (x) {
          html += '<div class="rp-row"><span class="rp-who">' + (m.id === me ? '<b>You</b>' : '<button class="link" type="button" data-person="' + Y.esc(m.id) + '">' + Y.esc(m.name) + '</button>') + '<small>' + Y.esc(pp.job_title || '') + '</small></span>' +
            '<span class="sk away">' + Y.esc(awayLabel(x, pp) + ' ' + Y.shiftTime(x.start_time, x.end_time)) + '</span></div>';
        });
      });
      // time off: this shop's own people, and anyone from another shop who was down here that day
      var off2 = offOn(x2).filter(function (z) {
        var pz = person(z.employee_id);
        return z.employee_id !== me && (!shop || !pz || !pz.location || pz.location === hereName || (d.shifts || []).some(function (sh) { return sh.employee_id === z.employee_id && sh.shift_date === x2; }));
      });
      if (off2.length) html += off2.map(function (o) { var w = who(o.employee_id); return '<div class="rp-row"><span class="rp-who"><button class="link" type="button" data-person="' + Y.esc(o.employee_id) + '">' + Y.esc(w.name) + '</button><small>' + Y.esc(w.title) + '</small></span><span class="sk ' + (o.kind === 'sick' ? 'sick' : Y.leave(o.type || 'holiday').allowance ? 'hol' : 'leave') + '">' + Y.esc(offLabel(o)) + '</span></div>'; }).join('');
      html += '</section><p class="muted small rp-key"><span class="sk sk-open">Opens</span> <span class="sk sk-mid">Middle</span> <span class="sk sk-close">Closes</span></p>';
    }
    body.innerHTML = html;
    body.onclick = onPhone;
  }
  function onPhone(e) {
    var b = e.target.closest('[data-rp]'); if (b) { s.phone = b.getAttribute('data-rp'); mount(); return; }
    var dd = e.target.closest('[data-rpday]'); if (dd && !dd.disabled) { s.day = dd.getAttribute('data-rpday'); phonePaint(); return; }
    var g = e.target.closest('[data-rpgo]'); if (g && !g.disabled) { s.day = g.getAttribute('data-rpgo'); s.phone = 'day'; phonePaint(); return; }
    var pp = e.target.closest('[data-person]'); if (pp) Y.showPerson(pp.getAttribute('data-person'));
  }
  function setMode(m) {
    if (m === s.mode) return;
    if (m === 'view' && !leave()) return;
    if (m === 'view') { closePanel(); s.draft = null; s.dirty = false; }
    s.mode = m; mount();
  }

  function tools() {
    var el = view && view.querySelector('#rota-tools'); if (!el) return;
    // while a rota is being edited the app doesn't redraw under it, and asks before leaving unsaved changes
    Y.leaving = s.mode === 'edit' && s.draft ? function () { return !s.dirty || leave(); } : null;
    var d = s.data;
    if (!d) { el.innerHTML = ''; return; }
    var p = d.period, when = '<span class="muted small">' + Y.esc(niceDate(p.start_date) + ' to ' + niceDate(p.end_date)) + '</span>';
    if (d.hidden) { el.innerHTML = '<span class="chip">Not out yet</span>' + when; return; }
    if (office()) {
      var unset = canEdit() ? membersOf(group()).filter(function (m) { return hoursOf(m.id) == null; }).length : 0, td = d.team_day || {};
      el.innerHTML = '<span class="chip ok" title="Everyone here works set hours: nothing to build or publish">Set hours</span>' + when + '<span class="grow"></span>' +
        (unset ? '<button class="btn small" type="button" data-act="fill" title="Gives everyone whose hours aren’t set the team’s hours (' + Y.esc(span(td.start || '09:00', td.end || '17:30')) + ') on their usual days. You can change anyone after.">Use team hours for ' + unset + ' not set</button>' : '') +
        (canBook() ? '<button class="btn small" type="button" data-act="sick">Add sick day</button><button class="btn small primary" type="button" data-act="hol">Add time off</button>' : '');
      return;
    }
    var pub = p.status === 'published', edit = editing() && canEdit();
    var chip = !p.id ? '<span class="chip">Not started</span>'
      : pub ? '<span class="chip ok" title="Everyone on this rota can see it' + (edit ? '. A change shows for them as soon as it’s saved' : '') + '">Published</span>'
      : '<span class="chip warn" title="Only managers can see this rota until it’s published">Draft</span>';
    if (s.dirty) chip = '<span class="chip warn">Unsaved changes</span>';
    if (s.stale) chip += '<span class="chip" title="This is the copy kept on this device. It refreshes when the connection is back.">Offline copy</span>';
    var html = chip + when + '<span class="grow"></span>', wait = s.fresh ? '' : ' disabled';
    el.classList.toggle('editing', edit);
    // the bar sticks just under the app's own header, whatever sits above that (demo or view-as strip)
    var head = edit && document.querySelector('.top'); el.style.top = head ? Math.round(head.getBoundingClientRect().bottom) + 'px' : '';
    if (!edit) {
      if (canBook()) html += '<button class="btn small ghost" type="button" data-act="hol">Add time off</button>';
      if (canEdit()) {
        if (p.id) html += '<button class="btn small" type="button" data-act="cover"' + wait + ' title="Put someone from another shop on this rota for a day. It shows on their own shop’s rota too.">Add cover</button>';
        if (p.id) html += '<button class="btn small" type="button" data-act="publish"' + wait + '>' + (pub ? 'Unpublish' : 'Publish') + '</button>';
        html += '<button class="btn small primary" type="button" data-act="edit"' + wait + '>Edit rota</button>';
      }
    } else {
      var item = function (act, label, hint) { return '<button type="button" data-act="' + act + '"' + (hint ? ' title="' + Y.esc(hint) + '"' : '') + '>' + label + '</button>'; };
      html += '<button class="btn small" type="button" data-act="setup" title="The team, what each day needs and opening hours: what Build works from">Setup</button>' +
        '<button class="btn small" type="button" data-act="build"' + (s.building ? ' disabled' : '') + ' title="Fills the rota from the setup. Undo brings back what was there.">' + (s.building ? 'Building…' : 'Build') + '</button>' +
        '<button class="btn small" type="button" data-act="undo"' + (s.undo.length ? '' : ' disabled') + ' title="Undo the last change (Ctrl+Z)">Undo</button>' +
        '<button class="btn small' + (s.dirty ? ' primary' : '') + '" type="button" data-act="save"' + (s.dirty && !s.saving ? '' : ' disabled') + (pub ? ' title="Everyone on the rota sees the change as soon as it’s saved"' : '') + '>' + (s.saving ? 'Saving…' : s.dirty ? 'Save' : 'Saved') + '</button>' +
        (pub ? '' : '<button class="btn small" type="button" data-act="publish"' + ((p.id || s.dirty) && !s.saving ? '' : ' disabled') + ' title="' + (s.dirty ? 'Saves it, then everyone on the rota can see it' : 'Everyone on the rota can see it') + '">Publish</button>') +
        '<details class="more"><summary class="btn small">More</summary><div class="more-menu">' +
        (s.built ? item('again', 'Try another build', 'A different way to fill the same rota') : '') +
        item('cover', 'Add cover from another shop') + item('upload', 'Upload a file') + item('clear', 'Clear the rota', 'Takes every shift off this rota. Undo brings them back.') +
        '<hr>' + item('xlsx', 'Download Excel') + item('csv', 'Download CSV') + item('print', 'Print') +
        (pub ? '<hr>' + item('publish', 'Unpublish', 'Back to a draft only managers can see') : '') + '</div></details>' +
        '<button class="btn small' + (s.dirty ? '' : ' primary') + '" type="button" data-act="done">Done</button>';
    }
    el.innerHTML = html;
  }

  function onTool(e) {
    var b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
    var act = b.getAttribute('data-act'), menu = b.closest('details.more'); if (menu) menu.open = false;
    if (act === 'edit') { if (canEdit() && s.fresh) setMode('edit'); }
    if (act === 'done') setMode('view');
    if (act === 'setup') openPanel();
    if (act === 'panel-close') closePanel();
    if (act === 'build') build(false);
    if (act === 'again') build(true);
    if (act === 'undo') undo();
    if (act === 'clear') { if (editing() && s.draft.length) { closeEditor(); pushUndo(); s.draft = []; changed(); Y.toast('Cleared. Undo brings it back.'); } }
    if (act === 'xlsx' || act === 'csv' || act === 'print') exportAs(act);
    if (act === 'upload') pickFile();
    if (act === 'cover') { if (canEdit() && s.fresh) coverForm(null); }
    if (act === 'hol') Y.form('holiday', {}, reloadAfter);
    if (act === 'sick') Y.form('sick', {}, reloadAfter);
    if (act === 'fill') {
      b.disabled = true;
      Y.api('hours_fill', { group_id: s.groupId }).then(function (r) { Y.toast(r.filled === 1 ? '1 person now has the team’s hours' : r.filled + ' people now have the team’s hours'); load(); })
        .catch(function (x) { b.disabled = false; Y.toast(x.message); });
    }
    if (act === 'save') {
      if (!editing() || !s.dirty || s.saving) return;
      var n = s.draft.length;
      saveRota().then(function () { Y.toast(n + (n === 1 ? ' shift saved' : ' shifts saved')); refetch(); }).catch(function (x) { Y.toast(x.message || 'Couldn’t save'); });
    }
    if (act === 'publish') {
      var d = s.data, to = d.period.status !== 'published';
      b.disabled = true;
      (editing() && s.dirty ? saveRota() : Promise.resolve()).then(function () {
        return Y.api('rota_publish', { period_id: d.period.id, publish: to });
      }).then(function (r) {
        if (s.data !== d) return;
        d.period = r.period; tools(); Y.toast(r.period.status === 'published' ? 'Published. Everyone on it can see it.' : 'Back to draft. Only managers can see it.');
        refetch();
      }).catch(function (x) { tools(); Y.toast(x.message); });
    }
  }
  // Time off changed from here: the rota comes back from the server with it, and a draft being edited stays
  function reloadAfter() { if (engine) dropEngine(); if (s.mode === 'edit') refetch(); else load(); }

  /* ---------- requests waiting on this rota ----------
   * Shown above the rota while reading or building it, so a manager can see the cover before deciding. */
  function reqPaint() {
    var el = view && view.querySelector('#rota-reqs'); if (!el) return;
    var d = s.data, ids = {};
    if (d) membersOf(group()).forEach(function (m) { ids[m.id] = 1; });
    var list = d ? (d.requests || []).filter(function (r) { return ids[r.employee_id]; }) : [];
    if (!list.length) { el.innerHTML = ''; return; }
    var secs = Y.sections();
    // folded to one line so the rota stays near the top; open it to approve or decline
    list.sort(function (a, b) { return (a.mine === false) - (b.mine === false); });
    el.innerHTML = '<details class="card reqs"' + (list.length <= 2 ? ' open' : '') + '><summary><h2>Time off asked for <span class="chip warn">' + list.length + '</span></h2></summary>' + list.map(function (r) { return Y.requestHtml(r, secs); }).join('') + '</details>';
  }
  function decided(h, ok) {
    var d = s.data; if (!d) return;
    d.requests = (d.requests || []).filter(function (r) { return r.id !== h.id; });
    if (ok) d.holidays = (d.holidays || []).concat([h]);
    if (ok && engine) dropEngine();   // the builder reads time off when it loads
    mount();
  }

  /* ---------- office teams: set hours, changes on the rota ----------
   * Nothing to build or publish: each person's set hours show every week (from Set hours by their name), with
   * bank holidays, time off and sickness on top. Tapping a day changes just that day (other hours, or off), saved
   * straight away. Someone whose hours aren't set yet shows their usual days, faded, until they are. */
  function hm5(t) { return String(t).slice(0, 5); }
  function mins(t) { var x = String(t).split(':'); return +x[0] * 60 + +x[1]; }
  function span(a, b) { return Y.shiftTime(a, b, true); }
  function workOf(id) { return (s.data.work || []).filter(function (w) { return w.employee_id === id; })[0] || {}; }
  // null: not set yet; {}: no set hours; otherwise their week by weekday
  function hoursOf(id) { var w = workOf(id); return w.hours === undefined ? null : w.hours; }
  var hoursLine = Y.hoursText;
  /* ---------- every rota's grid: shops and office teams look the same as Everyone / All shops ----------
   * Week (shift times) or Month (start hour), the choice shared with the overview. Week steps through the rota a
   * week at a time and on into the next month's. On a shop, people with nothing that week fold into one line, so a
   * manager sees who's in without scrolling past rows of empty days. Office teams: tap a day to change just that day. */
  function monday(str) { return addDays(str, -((d0(str).getUTCDay() + 6) % 7)); }
  function gridMonth() { return Y.overview.pref() === 'month'; }
  // This rota's people working at another shop: keyed person|day. The server sends them (elsewhere); until it does,
  // managers' screens fetch them once from the company calendar and paint again.
  function awayMap(repaint) {
    var d = s.data, g = group(), p = d.period, away = {};
    if (d.elsewhere === undefined && awaySeq !== seq && Y.rank() >= 1) {
      var mine = awaySeq = seq;
      Y.api('calendar_get', { from: p.start_date, to: p.end_date }).then(function (r) {
        if (mine !== seq || !s.data) return;
        var next = (r.shifts || []).filter(function (x) { return x.group_id && x.group_id !== g.id && !x.change && !x.office; }), was = JSON.stringify(s.data._away || []);
        var pers = (r.periods || []).filter(function (q) { return q.group_id !== g.id; }), wasP = JSON.stringify(s.data._awayPeriods || []);
        s.data._away = next; s.data._awayPeriods = pers; Y.cache.set(awayKey(), next);
        if ((JSON.stringify(next) !== was || JSON.stringify(pers) !== wasP) && !pop && view.querySelector('#rota-body .ov, #rota-body .rp-nav')) repaint();
      }).catch(function () { /* the rota still shows without them */ });
    }
    (d.elsewhere || d._away || []).forEach(function (x) { (away[x.employee_id + '|' + x.shift_date] = away[x.employee_id + '|' + x.shift_date] || []).push(x); });
    return away;
  }
  // This rota's shifts that stand: without the ones its own people have at the same time as cover elsewhere
  function standing(away) {
    var g = group(), here = g ? Y.storeName(g.store_id) : '';
    return shiftsNow().filter(function (sh) {
      var pp = person(sh.employee_id), aw = away[sh.employee_id + '|' + sh.shift_date];
      return !(aw && pp && pp.location === here && Y.coveredOver([sh], aw).length);
    });
  }
  // "Cover for BL Womens" when it isn't one of their places, "At BL Womens" when it is
  function awayLabel(x, pp) {
    var gg = Y.state().groups.filter(function (q) { return q.id === x.group_id; })[0], place = gg ? Y.storeName(gg.store_id) || gg.name : '';
    var regular = !!place && !!pp && (pp.location === place || (pp.additional_locations || []).indexOf(place) >= 0);
    return (regular ? 'At ' : 'Cover for ') + (place ? Y.shortPlace(place) : 'another shop');
  }
  // The people from other shops on this rota, while it's being built: where else they are already down (their own
  // shop or a third one, drafts included) and whether their own shop's rota is made for a day, so a free day can be
  // told from one nobody knows about yet. From the server (around, other_periods); until it sends them, from the
  // company calendar the screen already fetched.
  function around() {
    var d = s.data, map = {}, weeks = {}, homes = {}, sure = d.around !== undefined;
    var periods = (sure ? d.other_periods : d._awayPeriods) || [];
    function per(gid, dt) { return periods.filter(function (q) { return q.group_id === gid && q.start_date <= dt && q.end_date >= dt; })[0]; }
    var list = sure ? d.around : (d._away || []).map(function (x) { var q = per(x.group_id, x.shift_date); return q ? Object.assign({}, x, { draft: q.status !== 'published' }) : x; });
    list.forEach(function (x) { (map[x.employee_id + '|' + x.shift_date] = map[x.employee_id + '|' + x.shift_date] || []).push(x); weeks[x.group_id + '|' + monday(x.shift_date)] = 1; });
    Y.state().groups.forEach(function (q) { if (q.kind === 'shop' && q.rota_mode === 'shifts' && q.store_id) homes[Y.storeName(q.store_id)] = q; });
    return {
      map: map,
      // 'out': their shop's rota for that day is published; 'draft': made but not out; null: not made, or they have no shop rota of their own
      made: function (pp, dt) {
        var hg = pp && homes[pp.location]; if (!hg) return null;
        var q = per(hg.id, dt);
        if (q) return q.status === 'published' ? 'out' : 'draft';
        return !sure && weeks[hg.id + '|' + monday(dt)] ? 'draft' : null;
      },
      home: function (pp) { return (pp && homes[pp.location]) || null; }
    };
  }
  function gridPaint() {
    var d = s.data, p = d.period, g = group(), mem = membersOf(g), t = Y.today(), edit = canEdit(), isOff = office();
    var ed = editing() && edit && !isOff, month = gridMonth() && !(ed && isPhone()), now0 = shiftsNow();
    var body = view.querySelector('#rota-body'), O = Y.overview, keepLeft = ed && body.querySelector('.ov-wrap') ? body.querySelector('.ov-wrap').scrollLeft : null;
    // a shop's own people first, then (under a divider) people based somewhere else who also work here:
    // this shop is one of their extra places, or they just have a shift on this rota
    if (!isOff && g) {
      var hereName = Y.storeName(g.store_id), inMem = {}; mem.forEach(function (m) { inMem[m.id] = 1; });
      now0.forEach(function (sh) {
        var pp = person(sh.employee_id);
        if (pp && !inMem[pp.id]) { inMem[pp.id] = 1; mem.push({ id: pp.id, first: Y.first(pp), name: Y.first(pp), manager: false }); }
      });
      mem.forEach(function (m) {
        var pp = person(m.id); m.extra = !!pp && !!pp.location && pp.location !== hereName; m.base = pp ? pp.location || '' : '';
        m.cover = m.extra && (pp.additional_locations || []).indexOf(hereName) < 0 && (g.include_ids || []).indexOf(m.id) < 0;
      });
      mem = mem.filter(function (m) { return !m.extra; }).concat(mem.filter(function (m) { return m.extra; }));
    }
    // while building: where the people from other shops already are, so their free days show
    var ar = ed && mem.some(function (m) { return m.extra; }) ? around() : null;
    var all = days(p.start_date, p.end_date), nWeeks = Math.ceil(all.length / 7);
    if (!s.week || s.week < p.start_date || s.week > p.end_date) s.week = t >= p.start_date && t <= p.end_date ? monday(t) : p.start_date;
    var wi = Math.max(0, Math.min(nWeeks - 1, Math.floor((d0(s.week) - d0(p.start_date)) / 6048e5)));
    s.week = all[wi * 7]; setHash();
    var dates = month ? all : all.slice(wi * 7, wi * 7 + 7);
    var off = {}; timeOff(mem).forEach(function (x) { days(x.start_date, x.end_date).forEach(function (dt) { var k = x.employee_id + '|' + dt; if (!off[k] || x.kind === 'sick') off[k] = x; }); });
    var asked = {}; (d.requests || []).forEach(function (r) { days(r.start_date, r.end_date).forEach(function (dt) { asked[r.employee_id + '|' + dt] = r; }); });
    var plan = {}; now0.forEach(function (sh) { (plan[sh.employee_id + '|' + sh.shift_date] = plan[sh.employee_id + '|' + sh.shift_date] || []).push(sh); });
    var chg = {}; (d.changes || []).forEach(function (c) { chg[c.employee_id + '|' + c.day] = c; });
    var given = {}; Object.keys(chg).forEach(function (k) { given[k.split('|')[0]] = 1; });
    // each day's shifts at this shop, for opens / middle / closes
    // this rota's people working at another shop that day: shows on their own rota as "Cover for ..." with the hours.
    // The server sends them (elsewhere); until it does, managers' screens fetch them from the company calendar.
    var away = isOff ? {} : awayMap(gridPaint);
    var dayList = {}; if (!isOff) standing(away).forEach(function (sh) { (dayList[sh.shift_date] = dayList[sh.shift_date] || []).push(sh); });
    var pol = Y.state().policy || {}, issues = [], quiet = [];
    var rows = mem.map(function (m) {
      var pp = person(m.id), h = isOff ? hoursOf(m.id) : undefined;
      var usual = isOff && h == null && !given[m.id] ? (Y.usualDays(pp) || [1, 2, 3, 4, 5]) : null, total = 0, any = false, elsewhereMin = 0;
      var cells = dates.map(function (dt) {
        var k = m.id + '|' + dt, list = plan[k] || [], o = m.extra && !list.length && !ar ? null : off[k], c = chg[k], dw = d0(dt).getUTCDay(), bh = Y.bankHoliday(dt);
        // covering another shop over a shift here: the cover stands, the shift here doesn't
        var over = !isOff && !m.extra ? Y.coveredOver(list, away[k]) : [];
        if (over.length) list = list.filter(function (x) { return over.indexOf(x) < 0; });
        // without set hours every day on the rota is a change, so none is marked as one
        if (isOff && h == null) list = list.map(function (x) { return x.change ? Object.assign({}, x, { change: false }) : x; });
        var usualDay = h ? !!h[dw] : usual ? usual.indexOf(dw) >= 0 : false;
        var cell = { p: pp, d: dt, shifts: list, off: o ? { kind: o.kind === 'sick' ? 'sick' : 'hol', type: o.type || 'holiday', id: o.id } : null, ask: !o && !m.extra && asked[k], bh: bh, we: dw % 6 === 0, away: m.extra ? (ar ? ar.map[k] || [] : []) : (away[k] || []), flags: [] };
        if (ar && m.extra && !o && !list.length && !cell.away.length) {
          var made = ar.made(pp, dt), hg = ar.home(pp);
          if (made) cell.free = made;
          else cell.unknown = hg ? hg.name + '’s rota for this week isn’t made yet, so it can’t be told' : 'Not on a shop rota of their own, so it can’t be told';
        }
        if (!o) cell.away.forEach(function (x) { elsewhereMin += Math.max(0, mins(x.end_time) - mins(x.start_time) - (x.break_minutes || 0)); });
        if (!o && !list.length) {
          if (c && !c.start_time) cell.offday = true;
          else if (isOff && bh && usualDay) cell.bhday = true;
          else if (isOff && h == null && usualDay) cell.usual = true;
        }
        if (c && c.note) cell.note = c.note;
        if (over.length) cell.note = 'Was down here ' + over.map(function (x) { return Y.shiftTime(x.start_time, x.end_time); }).join(', ');
        if (list.some(function (x) { return !x.office && isOff; })) cell.note = 'On a shop’s rota';
        // time off wins over a shift that was already down: the day shows as off and the shift doesn't count, nothing to re-enter
        if (!isOff && o && list.length) cell.note = 'Was down ' + list.map(function (x) { return Y.shiftTime(x.start_time, x.end_time); }).join(', ');
        if (!o) list.forEach(function (x) { total += Math.max(0, mins(x.end_time) - mins(x.start_time) - (x.break_minutes || 0)); });
        cell.working = (!!list.length && !o) || !!cell.usual;
        if (list.length || o || cell.ask || cell.offday || cell.away.length) any = true;
        // what a tap does: change an office day, or open the time off it shows
        if (o && canBook(m.id)) cell.attrs = ' data-tap="' + Y.esc(k) + '"' + (o.kind !== 'sick' ? ' data-hol="' + Y.esc(o.id) + '"' : ' data-sick="' + Y.esc(o.id) + '"') + ' tabindex="0"';
        else if (ed && !o) cell.attrs = ' data-edit="' + Y.esc(k) + '" tabindex="0"' + (list.length ? ' draggable="true"' : '') + ' aria-label="' + Y.esc(m.name + ' ' + niceDate(dt) + (list.length ? ', ' + list.map(function (x) { return Y.shiftTime(x.start_time, x.end_time); }).join(' and ') : cell.free ? ', free' : cell.away.length ? ', ' + awayLabel(cell.away[0], pp) + ' ' + Y.shiftTime(cell.away[0].start_time, cell.away[0].end_time) : ', off')) + '"';
        else if (!isOff && m.extra && list.length && edit && list[0].id) cell.attrs = ' data-cover="' + Y.esc(list[0].id) + '" tabindex="0" aria-label="' + Y.esc(m.name + ' ' + niceDate(dt)) + ', change or remove"';
        else if (!o && edit && isOff) cell.attrs = ' data-day="' + Y.esc(k) + '" tabindex="0" aria-label="' + Y.esc(m.name + ' ' + niceDate(dt)) + ', change this day"';
        return cell;
      });
      var row = { m: m, h: h, cells: cells, total: total, elsewhere: elsewhereMin };
      if (!isOff && !any && !ed) quiet.push(row);
      return row;
    });
    var shown = rows.filter(function (r) { return quiet.indexOf(r) < 0; });
    var foot = dates.map(function (dt, i) {
      var inn = 0, out = 0, mgr = false, anyOn = false;
      rows.forEach(function (r) { var c = r.cells[i]; if (c.working) { inn++; if (c.shifts.length && r.m.manager) mgr = true; } if (c.shifts.length) anyOn = true; if (c.off && (!r.m.extra || c.shifts.length)) out++; });   // someone from another shop on holiday isn't this shop's person off
      var f = [];
      if (!isOff && out > (pol.max_off_store || 1)) f.push(out + ' off at once');
      if (!isOff && d0(dt).getUTCDay() % 6 === 0 && anyOn && !mgr) f.push('No manager on');
      f.forEach(function (x) { issues.push({ d: dt, who: '', text: x }); });
      return { inn: inn, out: out, flags: f };
    });
    var label = month ? Y.esc(monthLabel(s.month)) : '<span class="wk-of">Week of </span>' + Y.esc(Y.niceDay(all[wi * 7]));
    var html = '<div class="ov-bar">' + (ed && isPhone() ? '' : '<div class="seg" role="group" aria-label="Show"><button type="button" data-gm="week" aria-pressed="' + !month + '">Week</button><button type="button" data-gm="month" aria-pressed="' + month + '">Month</button></div>') +
      '<div class="monthnav"><button class="btn small ghost" type="button" data-gnav="-1" aria-label="Back">‹</button><b>' + label + '</b><button class="btn small ghost" type="button" data-gnav="1" aria-label="Forward">›</button></div>' +
      '<button class="btn small" type="button" data-gnav="0">Today</button><span class="grow"></span><span class="muted small">' +
      (ed ? 'Click a day and type its times, like 9-5. Drag a shift to move or swap it.' : edit && isOff ? 'Tap a day to change just that day. It saves straight away.' : isOff ? 'Set hours each week. A day that’s different is marked.' : 'Click a name for their profile') + '</span></div>';
    if (!mem.length) { body.innerHTML = html + '<p class="muted">Nobody is on this ' + (isOff ? 'team' : 'rota') + ' yet. Add people in Admin, Teams and rotas.</p>'; body.onclick = onGrid; return; }
    html += '<div class="ov-wrap' + (month ? ' month' : ' week') + '"><table class="ov one' + (edit && isOff ? ' editing' : '') + (ed ? ' typing' : '') + '"><thead>' + O.head(dates, !month, t, g ? g.name : '', '<th class="tot">Hours</th>') + '</thead><tbody>';
    var cut = false;
    shown.forEach(function (r) {
      var sub = '';
      if (r.m.extra && !cut) { cut = true; html += O.divider(dates.length + 2); }
      if (isOff) {
        var line = hoursLine(r.h);
        sub = edit && (r.m.id !== Y.state().me_id || Y.rank() >= 3) ? '<button class="hrs ' + line.cls + '" type="button" data-hours="' + Y.esc(r.m.id) + '" title="Set hours">' + Y.esc(line.t) + '</button>' : '<small class="hrs ' + line.cls + '">' + Y.esc(line.t) + '</small>';
      } else if (!month) sub = '<small>' + Y.esc(r.m.extra ? (r.m.cover ? 'Cover · based at ' : 'Based at ') + r.m.base : (person(r.m.id) || {}).job_title || '') + '</small>';
      html += '<tr><td class="nm"><button class="link" type="button" data-person="' + Y.esc(r.m.id) + '">' + Y.esc(r.m.name) + '</button>' + sub + '</td>' +
        r.cells.map(function (c) { return O.cell(c, !month, t, isOff ? [] : (dayList[c.d] || [])); }).join('') +
        '<td class="tot">' + (r.total ? Y.num(r.total / 60) + 'h' : '') + (r.elsewhere ? '<small title="' + (r.m.extra ? 'Hours they are down at other shops' : 'Hours at another shop') + '">+' + Y.num(r.elsewhere / 60) + 'h away</small>' : '') + '</td></tr>';
    });
    var hrs = shown.reduce(function (n, r) { return n + r.total; }, 0);
    html += '<tr class="foot"><td class="nm">In</td>' + foot.map(function (f, i) {
      return '<td class="' + (d0(dates[i]).getUTCDay() % 6 === 0 ? 'we' : '') + (f.flags.length ? ' flag' : '') + '"' + (f.flags.length ? ' title="' + Y.esc(f.flags.join('. ')) + '"' : '') + '>' + (f.inn || '–') + (f.out && !month ? '<small>' + f.out + ' off</small>' : '') + '</td>';
    }).join('') + '<td class="tot">' + (hrs ? Y.num(hrs / 60) + 'h' : '') + '</td></tr></tbody></table></div>';
    if (quiet.length) {
      var ql = function (list) { return list.map(function (r) { return '<button class="link" type="button" data-person="' + Y.esc(r.m.id) + '">' + Y.esc(r.m.name) + '</button>'; }).join(', '); };
      var q1 = quiet.filter(function (r) { return !r.m.extra; }), q2 = quiet.filter(function (r) { return r.m.extra; });
      html += '<p class="muted small quiet">Nothing ' + (month ? 'on this rota' : 'this week') + ': ' + [q1.length ? ql(q1) : '', q2.length ? 'from other shops, ' + ql(q2) : ''].filter(Boolean).join(' · ') + '</p>';
    }
    if (ar) html += '<p class="muted small legend-line avail-key"><b>From other shops:</b> <span class="key free">Free</span> not down anywhere that day <span class="key away">At …</span> already down at another shop (faded while that rota is a draft) <span class="key unk">–</span> their own shop’s rota isn’t made yet</p>';
    html += O.legend() + O.issues(issues.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : 0; }));
    if (ed && !now0.length && mem.length) html = '<p class="muted small start-note">Nothing on this rota yet. Type the first shift into any day, press <b>Build</b> to have it filled from the setup, or use Upload under More.</p>' + html;
    body.innerHTML = (isPhone() && !isOff && !ed ? phoneSeg() : '') + html;
    var now = body.querySelector('.ov thead th.now'), w = body.querySelector('.ov-wrap');
    if (w && keepLeft != null) w.scrollLeft = keepLeft;
    else if (now && month) w.scrollLeft = Math.max(0, now.offsetLeft - 200);
    body.onclick = function (e) {
      if (e.target.closest('[data-rp]')) { onPhone(e); return; }
      onGrid(e, plan, chg, asked);
    };
    body.onkeydown = function (e) {
      if (ed && onGridKey(e)) return;
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('td[tabindex]')) { e.preventDefault(); onGrid({ target: e.target }, plan, chg, asked); }
    };
    body.ondragstart = body.ondragover = body.ondragleave = body.ondrop = body.ondragend = null;
    if (ed) {
      var lit = null, unlit = function () { if (lit) lit.classList.remove('drop'); lit = null; };
      body.ondragstart = function (e) { var td = e.target.closest && e.target.closest('td[data-edit][draggable]'); if (!td) return; closeEditor(); drag = td.getAttribute('data-edit'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', drag); } catch (x) { /* older browsers */ } };
      body.ondragover = function (e) { var td = drag && e.target.closest && e.target.closest('td[data-edit]'); if (!td) { unlit(); return; } e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (lit !== td) { unlit(); lit = td; td.classList.add('drop'); } };
      body.ondragleave = function (e) { if (lit && !lit.contains(e.relatedTarget)) unlit(); };
      body.ondragend = function () { drag = null; unlit(); };
      body.ondrop = function (e) { var td = drag && e.target.closest && e.target.closest('td[data-edit]'), from = drag; drag = null; unlit(); if (td) { e.preventDefault(); moveShift(from, td.getAttribute('data-edit')); } };
    }
    checksPaint();
  }
  function onGrid(e, plan, chg, asked) {
    var m = e.target.closest('[data-gm]');
    if (m) { closeEditor(); Y.overview.setPref(m.getAttribute('data-gm')); gridPaint(); return; }
    var n = e.target.closest('[data-gnav]');
    if (n) {
      var k = +n.getAttribute('data-gnav'), p = s.data.period;
      if (!k) {
        // the rota that has today in it: a month's rota starts on its first Monday
        var t = Y.today(), mm = thisMonth(); if (t < monday(addDays(mm + '-01', 6))) mm = shiftMonth(mm, -1);
        if (mm !== s.month) { if (!leave()) return; s.week = monday(t); s.month = mm; load(); } else { s.week = monday(t); gridPaint(); }
        return;
      }
      // stepping past the end of this rota opens the next one: unsaved changes are asked about first
      if (gridMonth() && !(editing() && isPhone())) { if (!leave()) return; s.month = shiftMonth(s.month, k); s.week = ''; load(); return; }
      var w = addDays(s.week, 7 * k);
      if (w < p.start_date || w > p.end_date) { if (!leave()) return; s.month = shiftMonth(s.month, k); s.week = w; load(); } else { closeEditor(); s.week = w; gridPaint(); }
      return;
    }
    if (!plan) return;
    var ce = e.target.closest('td[data-edit]');
    if (ce && editing()) { openEditor(ce); return; }
    var hb = e.target.closest('[data-hours]');
    if (hb) { hoursFor(hb.getAttribute('data-hours')); return; }
    var tap = e.target.closest('[data-tap]');
    if (tap) {
      var hid = tap.getAttribute('data-hol'), sid = tap.getAttribute('data-sick');
      if (hid) { var hh = (s.data.holidays || []).filter(function (x) { return x.id === hid; })[0]; if (hh) Y.form('holiday', hh, reloadAfter); return; }
      if (sid) { var k0 = (s.data.sickness || []).filter(function (x) { return x.id === sid; })[0]; if (k0) Y.form('sick', k0, reloadAfter); }
      return;
    }
    var cv = e.target.closest('[data-cover]');
    if (cv && canEdit()) { var cs = (s.data.shifts || []).filter(function (x) { return x.id === cv.getAttribute('data-cover'); })[0]; if (cs) coverForm(cs); return; }
    var c = e.target.closest('[data-day]'); if (!c || !canEdit() || !office()) return;
    var key = c.getAttribute('data-day'), kk = key.split('|');
    if (asked[key]) { Y.toast('Time off is asked for that day: approve or decline it above'); return; }
    dayForm(kk[0], kk[1], plan[key] || [], chg[key]);
  }
  // Set hours for one person, then show the rota again.
  function hoursFor(id) {
    var g = group();
    Y.form('hours', { employee_id: id, hours: hoursOf(id), usual: Y.usualDays(person(id)), team: g ? g.name : '', team_day: s.data.team_day }, function () { load(); });
  }
  // Change one day: their usual, different hours, or off. "Book time off instead" for holidays.
  function dayForm(id, dt, list, c) {
    var m = person(id), h = hoursOf(id), dw = d0(dt).getUTCDay(), set = h && h[dw], td = s.data.team_day || { start: '09:00', end: '17:30', brk: 30 };
    var usualTxt = h == null ? 'their hours aren’t set yet' : set ? Y.shiftTime(set.s, set.e) + (set.b ? ' (' + set.b + ' min break)' : '') : 'off';
    if (!c && Y.bankHoliday(dt) && set) usualTxt = 'off (bank holiday)';
    var cur = c ? (c.start_time ? 'other' : 'off') : 'usual';
    var a = c && c.start_time ? hm5(c.start_time) : set ? set.s : td.start, b = c && c.end_time ? hm5(c.end_time) : set ? set.e : td.end, brk = c && c.start_time ? (c.break_minutes || 0) : set ? set.b : td.brk;
    var esc = Y.esc;
    Y.dialog('<form method="dialog" class="formgrid"><h2>' + esc(m ? Y.first(m) : 'Day') + ' · ' + esc(Y.niceDay(dt)) + '</h2>' +
      '<fieldset class="radios"><legend class="muted small">Usually ' + esc(usualTxt) + ' on ' + esc(DAYFULL[dw]) + 's</legend>' +
      '<label class="check radio"><input type="radio" name="what" value="usual"' + (cur === 'usual' ? ' checked' : '') + '><span><b>As usual</b><small class="muted">' + esc(usualTxt.charAt(0).toUpperCase() + usualTxt.slice(1)) + '</small></span></label>' +
      '<label class="check radio"><input type="radio" name="what" value="other"' + (cur === 'other' ? ' checked' : '') + '><span><b>Different hours</b><small class="muted">Just this day</small></span></label>' +
      '<div class="three day-times"' + (cur === 'other' ? '' : ' hidden') + '><label>Starts<input type="time" name="a" value="' + esc(a) + '"></label><label>Finishes<input type="time" name="b" value="' + esc(b) + '"></label>' +
      '<label>Break (mins)<input type="number" name="brk" min="0" max="240" step="5" value="' + esc(brk) + '"></label></div>' +
      '<label class="check radio"><input type="radio" name="what" value="off"' + (cur === 'off' ? ' checked' : '') + '><span><b>Off</b><small class="muted">Not working that day. For holiday, use Book time off.</small></span></label></fieldset>' +
      '<label><span>Note <small class="muted">(optional, managers only)</small></span><input name="note" maxlength="200" value="' + esc(c && c.note || '') + '"></label>' +
      '<p class="err" role="alert"></p><div class="actions">' + (canBook(id) ? '<button class="btn ghost" type="button" data-x="hol">Book time off</button>' : '') + '<span class="grow"></span>' +
      '<button class="btn" value="close" formnovalidate>Close</button><button class="btn primary" type="submit">Save</button></div></form>', function (dl) {
      var f = dl.querySelector('form'), err = f.querySelector('.err');
      f.addEventListener('change', function (e) { if (e.target.name === 'what') f.querySelector('.day-times').hidden = e.target.value !== 'other'; });
      var hb = f.querySelector('[data-x="hol"]');
      if (hb) hb.onclick = function () { dl.close(); Y.form('holiday', { employee_id: id, start_date: dt, end_date: dt }, reloadAfter); };
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'close') return;
        e.preventDefault(); err.textContent = '';
        var what = f.what.value, body = { group_id: s.groupId, employee_id: id, day: dt, note: f.note.value };
        if (what === 'usual') { if (!c) { dl.close(); return; } body.clear = true; }
        else if (what === 'off') body.off = true;
        else { body.start_time = f.a.value; body.end_time = f.b.value; body.break_minutes = f.brk.value === '' ? 0 : Number(f.brk.value); }
        Array.prototype.forEach.call(f.querySelectorAll('button'), function (x) { x.disabled = true; });
        Y.api('rota_change', body).then(function () { dl.close(); Y.toast(what === 'usual' ? 'Back to usual' : 'Changed'); load(); })
          .catch(function (x) { Array.prototype.forEach.call(f.querySelectorAll('button'), function (z) { z.disabled = false; }); err.textContent = x.message; });
      });
    });
  }
  /* ---------- cover: someone from another shop on this rota for a day ----------
   * Saved as a real shift on this shop's rota, so it shows here under "From other shops", on their own shop's
   * rota as "Cover for ...", in their own week, and where they clock in. No swap or offer: the manager puts it in. */
  function coverForm(sh) {
    var d = s.data, p = d.period, g = group(), here = Y.storeName(g.store_id), esc = Y.esc, t = Y.today();
    var people = Y.state().employees.filter(function (e) { return e.active !== false && e.full_name && e.location !== here; });
    var places = {}; people.forEach(function (e) { (places[e.location || 'Other'] = places[e.location || 'Other'] || []).push(e); });
    // the usual shift here: the times used most on this rota
    var seen = {}, best = null; shiftsNow().forEach(function (x) { var k = hm5(x.start_time) + '|' + hm5(x.end_time) + '|' + (x.break_minutes || 0); seen[k] = (seen[k] || 0) + 1; if (!best || seen[k] > seen[best]) best = k; });
    var usual = (best || '11:00|19:00|30').split('|');
    var day = sh ? sh.shift_date : (t >= p.start_date && t <= p.end_date ? t : s.week && s.week >= p.start_date && s.week <= p.end_date ? s.week : p.start_date);
    var who = sh ? person(sh.employee_id) : null;
    Y.dialog('<form method="dialog" class="formgrid"><h2>' + (sh ? esc(Y.first(who) + ' at ' + g.name) : 'Add cover at ' + esc(g.name)) + '</h2>' +
      (sh ? '<p class="muted small">' + esc(Y.name(who)) + (who && who.location ? ', based at ' + esc(who.location) : '') + '</p>'
        : '<label>Who<select name="who" required><option value="">Pick someone from another shop</option>' + Object.keys(places).sort().map(function (pl) {
          return '<optgroup label="' + esc(pl) + '">' + places[pl].sort(Y.byName).map(function (e) { return '<option value="' + esc(e.id) + '">' + esc(Y.name(e)) + (e.job_title ? ' · ' + esc(e.job_title) : '') + '</option>'; }).join('') + '</optgroup>';
        }).join('') + '</select></label>') +
      '<label>Day<input type="date" name="day" required min="' + esc(p.start_date) + '" max="' + esc(p.end_date) + '" value="' + esc(day) + '"></label>' +
      '<div class="three"><label>Starts<input type="time" name="a" required value="' + esc(sh ? hm5(sh.start_time) : usual[0]) + '"></label><label>Finishes<input type="time" name="b" required value="' + esc(sh ? hm5(sh.end_time) : usual[1]) + '"></label>' +
      '<label>Break (mins)<input type="number" name="brk" min="0" max="240" step="5" value="' + esc(sh ? sh.break_minutes || 0 : usual[2]) + '"></label></div>' +
      '<p class="muted small">It also shows on their own shop’s rota, as cover for ' + esc(Y.shortPlace(here)) + ' with these hours.</p>' +
      '<p class="err" role="alert"></p><div class="actions">' + (sh ? '<button class="btn danger-text" type="button" data-x="remove">Remove</button>' : '') + '<span class="grow"></span>' +
      '<button class="btn" value="close" formnovalidate>Close</button><button class="btn primary" type="submit">' + (sh ? 'Save' : 'Add cover') + '</button></div></form>', function (dl) {
      var f = dl.querySelector('form'), err = f.querySelector('.err');
      function send(list, done) {
        // while editing, cover goes into the draft like any other change and is saved with it
        if (editing()) { pushUndo(); s.draft = list; dl.close(); changed(); Y.toast(done + '. Save to keep it.'); return; }
        Array.prototype.forEach.call(f.querySelectorAll('button'), function (x) { x.disabled = true; });
        Y.api('rota_save', { group_id: s.groupId, start_date: p.start_date, end_date: p.end_date, shifts: list }).then(function () { dl.close(); Y.toast(done); load(); })
          .catch(function (x) { Array.prototype.forEach.call(f.querySelectorAll('button'), function (z) { z.disabled = false; }); err.textContent = x.message; });
      }
      var rest = function (id, dt) { return shiftsNow().filter(function (x) { return !(sh && x.id === sh.id) && !(x.employee_id === id && x.shift_date === dt); }).map(plain); };
      var rm = f.querySelector('[data-x="remove"]');
      if (rm) rm.onclick = function () { send(rest(sh.employee_id, sh.shift_date), 'Removed'); };
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'close') return;
        e.preventDefault(); err.textContent = '';
        var id = sh ? sh.employee_id : f.who.value, dt = f.day.value;
        if (!id) { err.textContent = 'Pick who is covering.'; return; }
        if (!dt || dt < p.start_date || dt > p.end_date) { err.textContent = 'Pick a day on this rota (' + niceDate(p.start_date) + ' to ' + niceDate(p.end_date) + ').'; return; }
        if (f.b.value <= f.a.value) { err.textContent = 'It must finish after it starts.'; return; }
        if (!sh && shiftsNow().some(function (x) { return x.employee_id === id && x.shift_date === dt; }) && !window.confirm(Y.first(person(id)) + ' is already on this rota that day. Replace that shift?')) return;
        send(rest(id, dt).concat([{ employee_id: id, shift_date: dt, start_time: f.a.value, end_time: f.b.value, break_minutes: f.brk.value === '' ? null : Number(f.brk.value), note: sh ? sh.note || null : null }]), sh ? 'Saved' : 'Cover added');
      });
    });
  }
  function offLabel(o) { return o.kind === 'sick' ? 'Sick' : o.type && o.type !== 'holiday' ? Y.leave(o.type).label.split(' ')[0] : Y.leave('holiday').label; }

  /* ---------- upload (master rota / stock team rota layouts) ---------- */

  function parseShift(str) {
    var raw = String(str || '').toLowerCase(), brk = null, bm;
    if ((bm = /\((?:[^)]*?)(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minutes)\b/.exec(raw))) brk = Math.round(+bm[1] * (/^h/.test(bm[2]) ? 60 : 1));
    var t = raw.replace(/\(.*$/, '').replace(/[*?]/g, '').trim().replace(/[–—]/g, '-').replace(/\s+/g, '').replace(/\bto\b/g, '-');
    var m = /^(\d{1,2})(?:[:.]?(\d{2}))?(am|pm)?-(\d{1,2})(?:[:.]?(\d{2}))?(am|pm)?$/.exec(t);
    if (!m) return null;
    function to24(h, mi, ap) { h = +h; mi = +(mi || 0); if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; return h * 60 + mi; }
    var a = to24(m[1], m[2], m[3]), b = to24(m[4], m[5], m[6]);
    if (!m[6] && b <= a && b < 12 * 60) b += 12 * 60;   // "10-6" means 10:00 to 18:00
    if (a >= b || b > 24 * 60 - 1 || +(m[2] || 0) > 59 || +(m[5] || 0) > 59) return null;
    var f = function (x) { return pad(Math.floor(x / 60)) + ':' + pad(x % 60); };
    return { start: f(a), end: f(b), brk: brk != null && brk <= 240 ? brk : null };
  }

  function dialog(html, onReady) {
    var d = document.createElement('dialog'); d.className = 'dlg' + (/class="formgrid wide"/.test(html) ? ' wide' : ''); d.innerHTML = html;
    document.body.appendChild(d);
    d.addEventListener('close', function () { d.remove(); });
    d.addEventListener('click', function (e) { if (e.target === d) d.close(); });
    d.showModal(); if (onReady) onReady(d);
    return d;
  }

  function pickFile() {
    var inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.csv,.xlsx,.xls,text/csv';
    inp.onchange = function () { if (inp.files[0]) readFile(inp.files[0]); };
    inp.click();
  }

  function readFile(file) {
    if (file.size > 5 * 1024 * 1024) { Y.toast('That file is over 5 MB'); return; }
    if (/\.xlsx?$/i.test(file.name)) {
      loadXlsx().then(function (X) {
        return file.arrayBuffer().then(function (buf) {
          var wb = X.read(buf, { type: 'array', cellDates: true });
          // raw values, so real dates arrive as dates (not as text in the sheet's own date format)
          var cellText = function (v) {
            if (v instanceof Date) { var d = new Date(v.getTime() + 12 * 3600e3); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
            return v == null ? '' : String(v);
          };
          var get = function (name) { return X.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' }).map(function (r) { return r.map(cellText); }); };
          if (wb.SheetNames.length === 1) parseRows(get(wb.SheetNames[0]));
          else pickSheet(wb.SheetNames, function (name) { parseRows(get(name)); });
        });
      }).catch(function () { Y.toast('Couldn’t read that Excel file'); });
    } else {
      file.text().then(function (t) { parseRows(parseCsv(t)); });
    }
  }

  function pickSheet(names, done) {
    var mi = +s.month.slice(5, 7) - 1, full = MONTHS[mi].toLowerCase(), abbr = full.slice(0, 3);
    var st = group(), words = (st ? st.name : '').toLowerCase().split(/\s+/).filter(function (w) { return w.length > 2; });
    var codes = st && st.kind === 'shop' ? storeCodes(st) : [];
    function score(n) {
      var l = n.toLowerCase(), sc = 0;
      if (l.indexOf(full) >= 0) sc += 4; else if (new RegExp('\\b' + abbr).test(l)) sc += 3;
      words.forEach(function (w) { if (l.indexOf(w) >= 0) sc += 2; });
      codes.forEach(function (c) { if (new RegExp('\\b' + c + '\\b').test(l)) sc += 2; });
      if (/template|mock|scenario|\(\d\)|sheet\d*$/.test(l)) sc -= 2;
      return sc;
    }
    var best = names.slice().sort(function (a, b) { return score(b) - score(a); })[0];
    dialog('<form method="dialog" class="formgrid"><h2>Which tab?</h2><p class="muted">This workbook has ' + names.length + ' tabs. Pick the one to upload.</p>' +
      '<label>Tab<select name="t">' + names.map(function (n) { return '<option' + (n === best ? ' selected' : '') + '>' + Y.esc(n) + '</option>'; }).join('') + '</select></label>' +
      '<div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="submit">Next</button></div></form>', function (d) {
      var f = d.querySelector('form');
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'cancel') return;
        e.preventDefault(); var n = f.t.value; d.close(); done(n);
      });
    });
  }

  function storeCodes(st) {
    if (!st) return [];
    var n = st.name.toLowerCase(), w = n.split(/\s+/), out = [n.replace(/\s+/g, '')];
    out.push(w.map(function (x) { return x[0]; }).join(''));
    if (w.length > 1) out.push(w.slice(0, 2).map(function (x) { return x[0]; }).join(''));
    w.forEach(function (x) { if (x.length > 2) out.push(x); });
    return out;
  }

  function allCodes() {
    var c = {}; Y.state().stores.forEach(function (st) { storeCodes(st).forEach(function (x) { c[x] = 1; }); });
    ['ho', 'hq', 'office', 'wholesale', 'stock', 'lf', 'cw'].forEach(function (x) { c[x] = 1; });
    return c;
  }

  function loadXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return new Promise(function (res, rej) {
      var sc = document.createElement('script'); sc.src = '/vendor/xlsx.full.min.js';
      sc.onload = function () { res(window.XLSX); }; sc.onerror = rej; document.head.appendChild(sc);
    });
  }

  function parseCsv(t) {
    var rows = [], row = [], cur = '', q = false;
    t = t.replace(/^﻿/, '');
    for (var i = 0; i < t.length; i++) {
      var c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }

  function toDate(v) {
    var t = String(v || '').trim(), m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t))) return m[1] + '-' + m[2] + '-' + m[3];
    if ((m = /^(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2,4}))?$/.exec(t))) {
      var y = m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : (s.data ? s.data.period.start_date : s.month).slice(0, 4);
      return y + '-' + pad(+m[2]) + '-' + pad(+m[1]);
    }
    if ((m = /^(?:[a-z]{2,9}\s+)?(\d{1,2})(?:st|nd|rd|th)?$/i.exec(t))) {
      var dd = +m[1], hit = days(s.data.period.start_date, s.data.period.end_date).filter(function (d) { return +d.slice(8) === dd; });
      return hit[0] || null;
    }
    return null;
  }

  function key(x) { return String(x || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

  function matcher() {
    var exact = {}, first = {};
    function put(map, k, id) { k = key(k); if (!k) return; (map[k] = map[k] || []); if (map[k].indexOf(id) < 0) map[k].push(id); }
    Y.state().employees.forEach(function (p) {
      if (p.role_status === 'Hiring' || p.active === false) return;
      var pref = (p.preferred_name || '').trim(), full = (p.full_name || '').trim();
      [p.employee_id, full, pref, pref && full ? pref.split(/\s+/)[0] + ' ' + full.split(/\s+/).slice(-1)[0] : ''].forEach(function (k) { put(exact, k, p.id); });
      put(first, full.split(/\s+/)[0], p.id); put(first, pref.split(/\s+/)[0], p.id);
    });
    return function (name) { var k = key(name); if (!k) return []; return exact[k] || first[k] || []; };
  }

  function parseRows(rows) {
    rows = rows.map(function (r) { return r.map(function (c) { return String(c == null ? '' : c).replace(/ /g, ' ').trim(); }); });
    if (rows.filter(function (r) { return r.some(Boolean); }).length < 2) { Y.toast('That file looks empty'); return; }
    var match = matcher(), found = [], bad = [], hol = 0, away = 0, sick = 0, hols = [];
    var head = (rows.filter(function (r) { return r.some(Boolean); })[0] || []).map(function (h) { return h.toLowerCase(); });
    var col = function (re) { for (var i = 0; i < head.length; i++) if (re.test(head[i])) return i; return -1; };
    var iDate = col(/^date$/), iStart = col(/^start/), iEnd = col(/^(end|finish)/), iName = col(/^(name|employee|employee id|staff|id)$/);
    var codes = allCodes(), allDates = {};

    if (iDate >= 0 && iStart >= 0 && iEnd >= 0) {
      // list layout: one row per shift
      var iBreak = col(/^break/), iNote = col(/^note/);
      if (iName < 0) iName = 0;
      rows.slice(1).forEach(function (r, n) {
        var nm = r[iName], d = toDate(r[iDate]), t = parseShift(r[iStart] + '-' + r[iEnd]);
        if (!nm) return;
        if (!d || !t) { bad.push(r[iStart] + '-' + r[iEnd]); return; }
        allDates[d] = 1;
        found.push({ label: nm, row: n, block: 0, shift_date: d, start_time: t.start, end_time: t.end, break_minutes: iBreak >= 0 && r[iBreak] !== '' ? +r[iBreak] : t.brk, note: iNote >= 0 ? r[iNote] : '' });
      });
    } else {
      // grid layout: names down the side, dates across the top. The master rota stacks one
      // week block under another, each with its own date row, so every date row starts a block.
      var dates = null, first = 0, block = 0;
      rows.forEach(function (r, n) {
        var ds = r.map(function (c) { return toDate(c); });
        if (ds.filter(Boolean).length >= 5) {
          dates = ds; block++; first = ds.findIndex(Boolean);
          ds.forEach(function (d) { if (d) allDates[d] = 1; });
          return;
        }
        if (!dates) return;
        var nm = ''; for (var j = Math.min(first, r.length) - 1; j >= 0; j--) if (r[j]) { nm = r[j]; break; }
        if (!nm || /^(total|hours|name|w\/c)/i.test(nm) || codes[key(nm)]) return;   // store labels such as BL, MENS, MSSY
        var cells = [], readable = 0;
        r.forEach(function (c, j) {
          if (!dates[j] || !c) return;
          var v = c.toLowerCase().replace(/[^a-z0-9:.\-– ]/g, '').trim(), t;
          if (/^(off|x|-|rest|n\/a|na|day off)$/.test(v)) { readable++; return; }
          if (/^(h|hol|holiday|al|annual leave|bh)$/.test(v)) { readable++; cells.push({ kind: 'hol', date: dates[j] }); return; }
          if (/^(s|sick|sickness)$/.test(v)) { readable++; cells.push({ kind: 'sick' }); return; }
          if (codes[v.replace(/\s+/g, '')]) { readable++; cells.push({ kind: 'away' }); return; }
          if ((t = parseShift(c))) { readable++; cells.push({ kind: 'shift', date: dates[j], t: t, note: /[*?]/.test(c) ? c : '' }); return; }
          cells.push({ kind: 'bad', text: c });
        });
        // A row of notes (e.g. "delivery + stock count") is not a person's row.
        if (!readable) return;
        cells.forEach(function (x) {
          if (x.kind === 'hol') { hol++; hols.push({ label: nm, date: x.date }); } else if (x.kind === 'sick') sick++; else if (x.kind === 'away') away++;
          else if (x.kind === 'bad') bad.push(x.text);
          else found.push({ label: nm, row: n, block: block, shift_date: x.date, start_time: x.t.start, end_time: x.t.end, break_minutes: x.t.brk, note: x.note ? 'From upload: ' + x.note.slice(0, 60) : '' });
        });
        if (!cells.some(function (x) { return x.kind === 'shift'; })) found.push({ label: nm, row: n, block: block, empty: true });
      });
      if (!block) { Y.toast('Couldn’t find dates across the top or Date, Start and End columns'); return; }
    }

    // Resolve names: unique match, else the store of the people listed just above and below.
    var labels = {};
    found.forEach(function (x) { (labels[x.label] = labels[x.label] || { rows: [] }).rows.push(x); });
    Object.keys(labels).forEach(function (nm) { labels[nm].cands = match(nm); });
    var rowsSeen = found.filter(function (x, i, a) { return i === 0 || a[i - 1].row !== x.row; });
    Object.keys(labels).forEach(function (nm) {
      var L = labels[nm];
      if (L.cands.length === 1) { L.pid = L.cands[0]; return; }
      if (L.cands.length < 2) return;
      var near = {};
      L.rows.forEach(function (x) {
        var i = rowsSeen.findIndex(function (y) { return y.row === x.row; });
        [[i - 1, 2], [i + 1, 2], [i - 2, 1], [i + 2, 1]].forEach(function (kw) {
          var y = rowsSeen[kw[0]], c = y && match(y.label);
          if (y && y.block === x.block && c.length === 1) { var p = person(c[0]); if (p) near[p.location] = (near[p.location] || 0) + kw[1]; }
        });
      });
      var sc = L.cands.map(function (id) { var p = person(id); return { id: id, n: p ? near[p.location] || 0 : 0 }; }).sort(function (a, b) { return b.n - a.n; });
      if (sc[0].n > 0 && sc[0].n > sc[1].n) L.pid = sc[0].id;
    });

    var dl = Object.keys(allDates).sort();
    preview(found.filter(function (x) { return !x.empty; }), labels, { from: dl[0], to: dl[dl.length - 1], bad: bad, hol: hol, hols: hols, sick: sick, away: away });
  }

  function preview(found, labels, info) {
    var g = group(), mem = membersOf(g), isMem = {};
    mem.forEach(function (m) { isMem[m.id] = 1; });
    // Prefer someone on this rota when a name could be more than one person.
    Object.keys(labels).forEach(function (n) {
      var L = labels[n], on = L.cands.filter(function (id) { return isMem[id]; });
      if (on.length === 1) L.pid = on[0];
    });
    Object.keys(labels).forEach(function (n) { if (!labels[n].rows.some(function (x) { return !x.empty; })) delete labels[n]; });
    var names = Object.keys(labels).sort(function (a, b) { return (isMem[labels[a].pid] ? 1 : 0) - (isMem[labels[b].pid] ? 1 : 0) || a.localeCompare(b); });
    var span = info.from ? Math.round((d0(info.to) - d0(info.from)) / 864e5) + 1 : 0;
    if (!span) { Y.toast('No shifts found in that file'); return; }
    var start = mondayOnOrBefore(info.from), weeks = Math.min(6, Math.ceil((Math.round((d0(info.to) - d0(start)) / 864e5) + 1) / 7));
    var end = addDays(start, weeks * 7 - 1);
    var opts = function (L) {
      var o = function (m) { return '<option value="' + Y.esc(m.id) + '"' + (m.id === L.pid ? ' selected' : '') + '>' + Y.esc(m.name) + '</option>'; };
      return '<option value="">Skip</option>' + mem.map(o).join('');
    };
    var notes = [];
    if (info.hol) notes.push(info.hol + ' holiday day' + (info.hol === 1 ? '' : 's') + ' (H) in the file ' + (info.hol === 1 ? 'isn’t' : 'aren’t') + ' booked from here: use Add time off.');
    if (info.away) notes.push(info.away + ' day' + (info.away === 1 ? '' : 's') + ' marked with another store’s name and no times were skipped.');
    if (info.bad.length) notes.push(info.bad.length + ' cell' + (info.bad.length === 1 ? '' : 's') + ' couldn’t be read: ' + info.bad.slice(0, 4).map(function (x) { return '“' + x.slice(0, 30) + '”'; }).join(', ') + (info.bad.length > 4 ? '…' : '') + '.');
    if (span > 42) notes.push('The file covers more than six weeks, so only ' + niceDate(start) + ' to ' + niceDate(end) + ' is used.');
    dialog('<form method="dialog" class="formgrid wide"><h2>Upload to ' + Y.esc(g.name) + '</h2>' +
      '<p class="muted small">Weeks: ' + Y.esc(niceDate(start) + ' to ' + niceDate(end)) + ' (' + weeks + ' week' + (weeks === 1 ? '' : 's') + '). Names not on this rota are skipped.</p>' +
      '<div class="namemap"><table class="grid small"><tbody>' + names.map(function (n, i) {
        var L = labels[n], cnt = L.rows.filter(function (x) { return !x.empty; }).length;
        return '<tr' + (isMem[L.pid] ? '' : ' class="off"') + '><td>' + Y.esc(n) + '</td><td>' + cnt + ' shift' + (cnt === 1 ? '' : 's') + '</td><td><select data-i="' + i + '" aria-label="Who is ' + Y.esc(n) + '?">' + opts(L) + '</select></td></tr>';
      }).join('') + '</tbody></table></div>' +
      (notes.length ? '<ul class="small muted">' + notes.map(function (x) { return '<li>' + Y.esc(x) + '</li>'; }).join('') + '</ul>' : '') +
      '<p class="sum"></p><p class="muted small">The shifts go onto the rota for you to check. Nothing is saved until you press Save.</p>' +
      '<div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="submit">Put on the rota</button></div></form>', function (d) {
      var f = d.querySelector('form'), sum = d.querySelector('.sum');
      function plan() {
        var map = {}, out = [], hol = [], people = {};
        Array.prototype.forEach.call(f.querySelectorAll('select[data-i]'), function (sel) { map[names[+sel.getAttribute('data-i')]] = sel.value; });
        found.forEach(function (x) {
          var pid = map[x.label]; if (!pid || x.shift_date < start || x.shift_date > end) return;
          out.push({ employee_id: pid, shift_date: x.shift_date, start_time: x.start_time, end_time: x.end_time, break_minutes: x.break_minutes, note: x.note }); people[pid] = 1;
        });
        (info.hols || []).forEach(function (h) { var pid = map[h.label] || (labels[h.label] && labels[h.label].pid); if (pid && isMem[pid] && h.date >= start && h.date <= end) hol.push({ employee_id: pid, date: h.date }); });
        return { shifts: out, holidays: hol, people: Object.keys(people).length };
      }
      function show() { var pl = plan(); sum.innerHTML = '<b>' + pl.shifts.length + ' shifts</b> for <b>' + pl.people + ' people</b>' + (pl.holidays.length ? ', ' + pl.holidays.length + ' holiday days' : '') + '.'; f.querySelector('[type=submit]').disabled = !pl.shifts.length; }
      f.addEventListener('change', show); show();
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'cancel') return;
        e.preventDefault();
        var pl = plan(); d.close();
        if (!editing()) return;
        // onto the draft: the file replaces what the team had on the days it covers; anything outside this rota's dates is left out
        var per = s.data.period, a = start < per.start_date ? per.start_date : start, z = end > per.end_date ? per.end_date : end;
        var fits = pl.shifts.filter(function (x) { return x.shift_date >= per.start_date && x.shift_date <= per.end_date; }), left = pl.shifts.length - fits.length;
        if (!fits.length) { Y.toast('None of those shifts are in this rota’s dates (' + niceDate(per.start_date) + ' to ' + niceDate(per.end_date) + ')'); return; }
        pushUndo();
        s.draft = s.draft.filter(function (x) { return !(isMem[x.employee_id] && x.shift_date >= a && x.shift_date <= z); })
          .concat(fits.map(function (x) { return plain(Object.assign({}, x, { break_minutes: x.break_minutes != null ? x.break_minutes : breakFor(x.start_time, x.end_time) })); }));
        changed();
        Y.toast(fits.length + ' shifts put on the rota' + (left ? ', ' + left + ' outside its dates left out' : '') + '. Check them, then Save.');
      });
    });
  }

  Y.tabs.rota = { render: render };
})();
