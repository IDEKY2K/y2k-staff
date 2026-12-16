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
    draft: null, undo: [], fresh: false, checks: null, report: null, built: false, building: false, stale: false, del: false, moving: null, allShort: false };
  var view, engine = null, engineB = null, engineIn = '', frame = null, bsig = '', backCover = null, setupTimer = null, checkTimer = null, pop = null, drag = null, seq = 0, awaySeq = -1;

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
      var st = g && Y.state().storesAll.filter(function (x) { return x.id === g.store_id; })[0];
      return { group: g, period: d.period, members: mem, setup: d.setup, readonly: false, panel: engineIn !== 'body', shifts: s.draft ? builderShifts() : [], extra: s.draft ? extraFor() : null, timeOff: timeOff(mem), opening: (st && st.opening_hours) || null };
    },
    // The Builder is the editing screen: whatever is built, dragged, typed or deleted there goes into the draft this
    // page keeps (with the people from other shops), so there is one Save, one Publish and one Undo for all of it.
    // cover = the Builder's own cover list as it was before the change, when the change touched it (for Undo)
    changed: function (shifts, cover, from, to) {
      if (!builderView() || !s.draft) return;
      var mine = ownIds(), seen = {}, kept = [], old = {};
      var k4 = function (x) { return x.employee_id + '|' + x.shift_date + '|' + hm5(x.start_time) + '|' + hm5(x.end_time); };
      s.draft.filter(function (x) { return mine[x.employee_id]; }).sort(function (a, b) { return a.start_time < b.start_time ? -1 : 1; }).forEach(function (x) {
        var k = x.employee_id + '|' + x.shift_date;
        // what the Builder can't hold stays as it is: a second shift on the same day, or a day outside its weeks
        if (seen[k] || (from && (x.shift_date < from || x.shift_date > to))) kept.push(x); else old[k4(x)] = x;
        seen[k] = 1;
      });
      // a shift whose times the Builder didn't touch keeps its own break and note
      var next = s.draft.filter(function (x) { return !mine[x.employee_id]; }).concat(kept, (shifts || []).map(function (x) { return plain(old[k4(x)] || x); }));
      if (sorted(next) === sorted(s.draft) && !cover) return;
      pushUndo(cover); s.draft = next; bsig = sigNow();
      s.dirty = sorted(s.draft) !== sorted(s.data.shifts || []);
      tools(); stripPaint(); rulesPaint();
    },
    undo: function () { undo(); },
    canUndo: function () { return s.undo.length > 0; },
    isDirty: function () { return !!s.dirty; },
    whoFree: function (dt) { fillOpen(dt); },
    repeatWeek: function (mon) { repeatWeek(mon); },
    // someone from another shop, from their row in the Builder: put them on that day, or change or remove their shift
    coverOpen: function (id, dt, del) {
      if (!editing()) return;
      var sh = s.draft.filter(function (x) { return x.employee_id === id && x.shift_date === dt; })[0], pp = person(id);
      if (del) { if (sh) { pushUndo(); s.draft = s.draft.filter(function (x) { return x !== sh; }); changed(); Y.toast((pp ? Y.first(pp) : 'Cover') + ' taken off ' + niceDate(dt)); } return; }
      coverForm(sh || null, dt, id);
    },
    // a name typed under "who's covering?" that isn't on this shop's team
    coverByName: function (dt, name) {
      if (!editing()) return;
      var g = group(), here = g ? Y.storeName(g.store_id) : '', k = key(name);
      var hits = Y.state().employees.filter(function (e) { return e.active !== false && e.full_name && e.location !== here && (key(Y.first(e)) === k || key(e.full_name) === k || key(Y.name(e)) === k); });
      if (hits.length !== 1) Y.toast(hits.length ? 'More than one ' + name + ': pick which' : name + ' isn’t in the directory: pick who is covering');
      coverForm(null, dt, hits.length === 1 ? hits[0].id : null);
    },
    timeOff: function (id, dt) { Y.form('holiday', { employee_id: id, start_date: dt, end_date: dt }, reloadAfter); },
    saveSetup: function (cfg) {
      // the rules ticked on the rota page are kept by this page, whatever copy the builder still holds
      var cur = s.data && s.data.setup; if (cur && cur !== cfg) { if (cur.planner) cfg.planner = cur.planner; if (cur.closed) cfg.closed = cur.closed; }
      if (s.data) s.data.setup = cfg;
      if (engineIn === 'body') { stripPaint(); rulesPaint(); }   // what each day needs may have changed
      clearTimeout(setupTimer);
      var gid = s.groupId;
      setupTimer = setTimeout(function () { setupTimer = null; putSetup(gid, cfg); }, 1200);
    },
    showPerson: function (id) { Y.showPerson(id); },
    toast: function (msg) { Y.toast(msg); },
    dirty: function () { /* the draft here is what counts */ },
    resize: function () { fit(); }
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
    function nameOf(pp) {
      if (!names[pp.id]) { var n = Y.first(pp) + ' (' + (pp.location ? Y.shortPlace(pp.location) : 'cover') + ')', k = 2, base = n; while (Object.keys(names).some(function (id) { return names[id] === n; })) n = base + ' ' + k++; names[pp.id] = n; }
      return names[pp.id];
    }
    s.draft.forEach(function (x) {
      var pp = person(x.employee_id); if (mine[x.employee_id] || !pp) return;
      cover.push({ who: nameOf(pp), id: pp.id, date: x.shift_date, hours: paidHours(x), tm: [hm5(x.start_time), hm5(x.end_time)] });
    });
    (s.data.elsewhere || s.data._away || []).forEach(function (x) {
      if (mine[x.employee_id]) away.push({ employee_id: x.employee_id, date: x.shift_date, hours: paidHours(x), label: awayLabel(x, person(x.employee_id)), tm: [hm5(x.start_time), hm5(x.end_time)] });
    });
    var out = { cover: cover, away: away, closed: closedDays() };
    // In the Builder: a row each for the people from other shops who work here too (this shop is one of their extra
    // places, or they are already on this rota), with where they are on every other day: at another shop (drafts
    // included), off, free, or not known because their own shop's rota isn't made yet
    if (builderView()) {
      var g = group(), here = Y.storeName(g.store_id), p = s.data.period, ids = [];
      membersOf(g).forEach(function (m) { var pp = person(m.id); if (pp && pp.location && pp.location !== here) ids.push(m.id); });
      s.draft.forEach(function (x) { if (!mine[x.employee_id] && person(x.employee_id) && ids.indexOf(x.employee_id) < 0) ids.push(x.employee_id); });
      if (ids.length) {
        var ar = around(), off = offMapOf(ids.map(function (id) { return { id: id }; })), all = days(p.start_date, p.end_date);
        out.others = ids.map(function (id) {
          var pp = person(id), dd = {};
          all.forEach(function (dt) {
            var k = id + '|' + dt, o = off[k], aw = ar.map[k] || [], made;
            if (o) dd[dt] = { t: offLabel(o), k: 'off' };
            else if (aw.length) dd[dt] = { t: awayLabel(aw[0], pp) + ' ' + Y.shiftTime(aw[0].start_time, aw[0].end_time), k: aw[0].draft ? 'at draft' : 'at', title: aw[0].draft ? 'That rota is still a draft' : '' };
            else if ((made = ar.made(pp, dt))) dd[dt] = { t: 'Free', k: made === 'draft' ? 'free soft' : 'free', title: made === 'draft' ? 'Not down anywhere, but their own shop’s rota for that week is still a draft' : 'Not down anywhere that day' };
            else dd[dt] = { t: '–', k: 'unk', title: ar.home(pp) ? ar.home(pp).name + '’s rota for this week isn’t made yet, so it can’t be told' : 'Not on a shop rota of their own, so it can’t be told' };
          });
          return { id: id, name: nameOf(pp), days: dd };
        });
      }
    }
    return out;
  }
  function sorted(list) { return list.map(plain).map(function (x) { return JSON.stringify(x); }).sort().join(); }
  function startDraft() { s.draft = (s.data.shifts || []).map(plain); s.undo = []; s.checks = null; s.report = null; s.built = false; s.dirty = false; }
  // cover (optional): the Builder's cover list as it was, when the change being undone touched that too
  function pushUndo(cover) { var d = JSON.stringify(s.draft); s.undo.push(cover ? { d: d, c: cover } : d); if (s.undo.length > 60) s.undo.shift(); }
  // After any change to the draft: paint it, and put the cursor back (optionally straight into typing)
  function changed(focusKey, open) {
    s.dirty = sorted(s.draft) !== sorted(s.data.shifts || []);
    tools(); gridPaint(); queueCheck();
    var td = focusKey && cellEl(focusKey);
    if (td) { if (open) openEditor(td); else td.focus({ preventScroll: true }); }
  }
  function undo() {
    if (!editing() || !s.undo.length) return;
    var u = s.undo.pop();
    closeEditor(); s.draft = JSON.parse(typeof u === 'string' ? u : u.d); backCover = typeof u === 'string' ? null : u.c;
    changed();
    if (builderView()) Y.toast('Change undone');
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
  // "9-5", "09:30-17:30", "10am-6pm", two shifts as "9-13, 15-19", or just the hours ("8"); empty or "off" clears. Null when it can't be read.
  function parseCell(str) {
    var t = String(str || '').trim();
    if (!t || /^(off|x|-|–)$/i.test(t)) return [];
    var out = t.split(/\s*[,;+&]\s*/).filter(Boolean).map(function (x) {
      // just the hours ("8" or "6h"): that day's usual shift of that length
      var n = /^(\d{1,2}(?:\.\d{1,2})?)\s*h?$/i.exec(x);
      return n ? (+n[1] >= 1 && +n[1] <= 14 ? { len: +n[1] } : null) : parseShift(x);
    });
    if (out.some(function (x) { return !x; }) || (out.length > 1 && out.some(function (x) { return x.len; }))) return null;
    return out.sort(function (a, b) { return a.start < b.start ? -1 : 1; });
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
    // several days picked: what's typed goes into all of them
    var multi = selKeys(); if (multi.length < 2 || multi.indexOf(key) < 0) { multi = null; selSet(key); }
    var val = cur.map(function (x) { return x.start_time + '-' + x.end_time; }).join(', ');
    pop = document.createElement('div'); pop.className = 'cell-edit';
    pop.innerHTML = '<label><span>' + esc(multi ? multi.length + ' days picked' : (pp ? Y.first(pp) : '') + ' · ' + niceDate(dt)) + '</span>' +
      '<input type="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="9-5" aria-label="Shift times" value="' + esc(seed != null ? seed : val) + '"></label>' +
      '<div class="ce-quick">' + usualShifts(3).map(function (q) { var x = q.split('-'); return '<button type="button" data-q="' + q + '">' + esc(Y.shiftTime(x[0], x[1], true)) + '</button>'; }).join('') +
      lengths().map(function (L) { return '<button type="button" class="ce-len" data-q="' + L + '" title="A ' + L + 'h shift at that day’s usual times">' + L + 'h</button>'; }).join('') +
      (cur.length || multi ? '<button type="button" class="ce-clear" data-q="">Day off</button>' : '') + '</div>' +
      (multi ? '' : '<div class="ce-fill"><span class="muted">Same for</span><button type="button" data-fillw="5">Mon to Fri</button><button type="button" data-fillw="7">the whole week</button>' +
        (cur.length ? '<button type="button" data-move="1" title="Then click the day it moves to">Move…</button>' : '') + '</div>') +
      '<p class="err" role="alert"></p><small class="muted">' + (multi ? 'Enter puts it in every day picked' : 'Enter saves and moves down, Tab moves along') + '</small>';
    document.body.appendChild(pop);
    var r = td.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight, vw = document.documentElement.clientWidth;
    var top = r.bottom + 4 + h > window.innerHeight && r.top - h - 4 > 0 ? r.top - h - 4 : r.bottom + 4;
    pop.style.left = Math.max(8, Math.min(r.left, vw - w - 8)) + window.scrollX + 'px';
    pop.style.top = top + window.scrollY + 'px';
    td.classList.add('sel');
    var inp = pop.querySelector('input'), err = pop.querySelector('.err'), touched = seed != null;
    inp.focus({ preventScroll: true }); if (seed == null) inp.select(); else inp.setSelectionRange(inp.value.length, inp.value.length);
    function commit(move, goTo, keys) {
      // "h" books a holiday for that day (or the run of days picked for one person), as the Planner took it
      if (/^\s*(h|hol|holiday)\s*$/i.test(inp.value)) {
        var ks = (multi || [key]).map(function (k) { return k.split('|'); });
        if (!canBook(pid)) { err.textContent = 'Time off for yourself goes through Time off.'; return false; }
        if (ks.some(function (k) { return k[0] !== pid; })) { err.textContent = 'Pick one person’s days to book a holiday.'; return false; }
        var ds = ks.map(function (k) { return k[1]; }).sort();
        closeEditor(); Y.form('holiday', { employee_id: pid, start_date: ds[0], end_date: ds[ds.length - 1] }, reloadAfter);
        return true;
      }
      var list = parseCell(inp.value);
      if (!list) { err.textContent = 'Type the times like 9-5 or 09:30-17:30, or just the hours, like 8. Leave it empty for a day off, or type h for a holiday.'; inp.select(); return false; }
      for (var i = 1; i < list.length; i++) if (list[i].start < list[i - 1].end) { err.textContent = 'Those two shifts overlap.'; return false; }
      keys = keys || multi;
      if (keys && keys.length > 1) {
        var n = setCells(keys, list);
        closeEditor();
        if (n) { changed(goTo || key, !!goTo); Y.toast((list.length ? 'Filled ' : 'Cleared ') + n + (n === 1 ? ' day' : ' days') + '. Undo takes it back.'); }
        else { var same = cellEl(goTo || key); if (same) { if (goTo) openEditor(same); else same.focus({ preventScroll: true }); } }
        return true;
      }
      var next = goTo || (move ? neighbour(td, move) : null), did = setCell(pid, dt, shiftsFor(list, pid, dt));
      closeEditor();
      // no block, but say so: cover at another shop at the same time is what shows (and counts) that day
      var aw = did && list.length && pp ? ((s.data.elsewhere || s.data._away || []).filter(function (x) { return x.employee_id === pid && x.shift_date === dt; })) : [];
      if (aw.length && pp.location === Y.storeName(group().store_id) && Y.coveredOver(at(pid, dt), aw).length) Y.toast(Y.first(pp) + ' is at ' + awayLabel(aw[0], pp).replace(/^(At|Cover for) /, '') + ' ' + Y.shiftTime(aw[0].start_time, aw[0].end_time) + ' that day, so that shows instead');
      else if (did && list.length && pp && pp.location !== Y.storeName(group().store_id)) {
        var clash = Y.coveredOver(around().map[pid + '|' + dt] || [], at(pid, dt))[0];
        if (clash) Y.toast(Y.first(pp) + ' is already down ' + awayLabel(clash, pp).replace(/^At /, 'at ').replace(/^Cover for /, 'covering ') + ' ' + Y.shiftTime(clash.start_time, clash.end_time) + ' that day');
      }
      if (next) selSet(next);
      if (did) changed(next || key, !!next);
      else { var el = cellEl(next || key); if (el) { el.classList.remove('sel'); if (next) openEditor(el); else el.focus({ preventScroll: true }); } }
      return true;
    }
    pop._commit = commit;
    inp.addEventListener('input', function () { touched = true; err.textContent = ''; });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); closeEditor(); td.classList.remove('sel'); selPaint(); td.focus({ preventScroll: true }); }
      else if (e.key === 'Enter') { e.preventDefault(); commit(multi ? null : e.shiftKey ? 'up' : 'down'); }
      else if (e.key === 'Tab') { e.preventDefault(); commit(multi ? null : e.shiftKey ? 'left' : 'right'); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); commit(multi ? null : e.key === 'ArrowDown' ? 'down' : 'up'); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && !touched && (val || multi)) { e.preventDefault(); inp.value = ''; commit(); }
    });
    pop.addEventListener('click', function (e) {
      var q = e.target.closest('[data-q]'), fw = e.target.closest('[data-fillw]');
      if (e.target.closest('[data-move]')) { closeEditor(); s.moving = key; s.del = false; tools(); gridPaint(); Y.toast('Now click the day to move it to'); return; }
      if (fw) { commit(null, null, weekKeys(td, fw.getAttribute('data-fillw') === '5')); return; }
      if (!q) return;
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
    var key = td.getAttribute('data-edit'), kk = key.split('|'), go = { ArrowRight: 'right', ArrowLeft: 'left', ArrowDown: 'down', ArrowUp: 'up' }[e.key], cmd = e.ctrlKey || e.metaKey;
    var picked = selKeys(); if (picked.length < 2 || picked.indexOf(key) < 0) picked = [key];
    if (go && e.shiftKey) {   // Shift and an arrow: pick a block of days
      var from = (sel && cellEl(sel.b)) || td, to = neighbour(from, go);
      if (to) { e.preventDefault(); selSet(sel ? sel.a : key, to); }
      return true;
    }
    if (go) { var n = neighbour(td, go), el = n && cellEl(n); if (el) { e.preventDefault(); selSet(n); el.focus(); } return true; }
    if (e.key === 'Enter' || e.key === 'F2' || e.key === ' ') { e.preventDefault(); openEditor(td); return true; }
    if (e.key === 'Escape') { s.moving = null; selSet(key); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); var n0 = setCells(picked, []); if (n0) { changed(key); if (n0 > 1) Y.toast('Cleared ' + n0 + ' days. Undo takes it back.'); } return true; }
    if (cmd && String(e.key).toLowerCase() === 'c') { e.preventDefault(); copySel(); return true; }
    if (cmd && String(e.key).toLowerCase() === 'x') { e.preventDefault(); if (copySel() && setCells(picked, [])) changed(key); return true; }
    if (cmd && String(e.key).toLowerCase() === 'v') { e.preventDefault(); if (!pasteSel(td)) Y.toast('Nothing copied yet: pick a day and press Ctrl+C first'); return true; }
    if (/^[0-9]$/.test(e.key) && !cmd && !e.altKey) { e.preventDefault(); openEditor(td, e.key); return true; }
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
      if (engineB && engineB.saved && !s.dirty) engineB.saved();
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
    var host = builderView() ? view.querySelector('#rota-body .builder-host') : null, box = host || panelEl().querySelector('.rp-frame'), mine = seq;
    engineIn = host ? 'body' : 'panel';
    var pr = engine = new Promise(function (res, rej) {
      var f = document.createElement('iframe'); f.title = host ? 'Rota Builder' : 'Rota setup'; f.src = '/rota/builder.html'; if (host) f.className = 'builder';
      f.addEventListener('load', function () {
        var B = f.contentWindow && f.contentWindow.Y2KB;
        if (B && B.build && mine === seq) {
          engineB = B;
          if (host) { frame = f; bsig = sigNow(); fit(); try { new ResizeObserver(fit).observe(f.contentDocument.body); } catch (e) { /* older browsers: fit() runs on each render */ } }
          res(B);
        } else rej(new Error('The builder didn’t load. Try again.'));
      });
      box.innerHTML = ''; box.appendChild(f);
    });
    pr.catch(function () { if (engine === pr) { engine = null; engineB = null; } });
    return pr;
  }
  function dropEngine() {
    engine = null; engineB = null; engineIn = ''; frame = null; clearTimeout(checkTimer);
    var p = panelEl(); if (p) { p.querySelector('.rp-frame').innerHTML = ''; p.classList.remove('open'); p.setAttribute('aria-hidden', 'true'); }
    var bh = view && view.querySelector('#rota-body .builder-host'); if (bh) bh.innerHTML = '';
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
    if (editing() && view.querySelector('#rota-body .ov')) gridPaint();   // what each day needs may have changed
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
      s.checks = r.checks; s.report = r.report || null; s.built = true;
      closePanel(); changed();
      Y.toast(r.shifts.length + ' shifts built' + (r.open ? ', ' + r.open + ' couldn’t be filled' : '') + '. Undo brings back what was there.');
    }).catch(function (e) { s.building = false; tools(); Y.toast(e.message || 'Couldn’t build'); });
  }
  // The builder's checks (hours against contract, weekends off, days it couldn't fill) follow the draft once it's loaded
  function queueCheck() {
    clearTimeout(checkTimer);
    if (!engine || !editing() || builderView()) return;
    checkTimer = setTimeout(function () {
      var pr = engine; if (!pr || !editing()) return;
      pr.then(function (B) { if (engine !== pr || !editing()) return; s.report = B.report(teamShifts(), extraFor()); s.checks = s.report.checks; checksPaint(); }).catch(function () {});
    }, 500);
  }
  function teamShifts() { var mine = ownIds(); return s.draft.filter(function (x) { return mine[x.employee_id]; }); }
  // for the Builder, which holds one shift a person a day: the earliest first, so that is the one it shows
  function builderShifts() { return teamShifts().sort(function (a, b) { return a.start_time < b.start_time ? -1 : a.start_time > b.start_time ? 1 : 0; }); }
  // Excel, CSV and Print. The builder makes the file and this page hands it over, straight from the click when the
  // builder is already loaded (it is, moments after Edit rota). If it had to be fetched first, the file is offered
  // as a link to press, because a browser can refuse a download that starts by itself after a wait.
  function exportAs(kind) {
    if (!editing()) return;
    function go(B, late) {
      if (kind === 'print') { B.exportAs('print', teamShifts(), extraFor()); return; }
      var f = B.exportAs(kind, teamShifts(), extraFor());
      if (!f || !f.blob) { Y.toast('Couldn’t make the file. Try again.'); return; }
      var url = URL.createObjectURL(f.blob);
      setTimeout(function () { URL.revokeObjectURL(url); }, 10 * 60000);
      if (late) {
        Y.dialog('<form method="dialog" class="formgrid"><h2>Your file is ready</h2><p><a class="btn primary" data-dl="1" href="' + url + '" download="' + Y.esc(f.name) + '">Download ' + Y.esc(f.name) + '</a></p><div class="actions"><button class="btn" value="close">Close</button></div></form>',
          function (dl) { dl.addEventListener('click', function (e) { if (e.target.closest('[data-dl]')) setTimeout(function () { dl.close(); }, 300); }); });
        return;
      }
      var a = document.createElement('a'); a.href = url; a.download = f.name; a.style.display = 'none';
      document.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); }, 1000);
      Y.toast(f.name + ' downloaded');
    }
    if (engineB) { try { go(engineB, false); } catch (e) { Y.toast(e.message || 'Couldn’t make the file'); } return; }
    Y.toast('Getting the file ready…');
    getEngine().then(function (B) { go(B, true); }).catch(function (e) { Y.toast(e.message); });
  }
  // Under the grid while editing, as the old Builder had it: what to fix first, every warning by person, the staff
  // summary and the budget by week. All of it follows the draft as it changes.
  function checksHtml() {
    if (!editing() || builderView()) return '';   // the Builder shows its own, in place
    var esc = Y.esc, rep = s.report, list = s.checks || [], html = '';
    if (rep && rep.recs && rep.recs.length) {
      var fine = rep.recs.length === 1 && rep.recs[0].sev === 'ok';
      html += '<section class="card fix"><h2>How to fix' + (fine ? '' : ' <span class="chip ' + (rep.recs.some(function (r) { return r.sev === 'bad'; }) ? 'bad' : 'warn') + '">' + rep.recs.length + '</span>') + '</h2>' + rep.recs.map(function (r) {
        var fills = r.fills || [], byDay = {}, order = [];
        fills.forEach(function (f) { if (!byDay[f.date]) { byDay[f.date] = []; order.push(f.date); } byDay[f.date].push(f.len); });
        return '<div class="rec ' + esc(r.sev) + '"><span class="ic" aria-hidden="true">' + (r.sev === 'bad' ? '!' : r.sev === 'ok' ? '✓' : r.sev === 'info' ? 'i' : '›') + '</span><div><b>' + esc(r.title.replace(/ — .*/, '')) + '</b>' + (r.detail ? ' ' + esc(r.detail) : '') +
          (order.length ? '<div class="rec-fills">' + order.slice(0, s.allFills ? 99 : 12).map(function (dt) { return '<button type="button" class="nc" data-fill="' + dt + '" title="See who’s free and add them"><b>' + esc(niceDate(dt)) + '</b> needs ' + esc(byDay[dt].map(function (L) { return L + 'h'; }).join(' + ')) + '</button>'; }).join('') +
            (order.length > 12 && !s.allFills ? '<button type="button" class="link" data-fills-all="1">and ' + (order.length - 12) + ' more days</button>' : '') + '</div>' : '') + '</div></div>';
      }).join('') + '</section>';
    }
    if (list.length) {
      var rank = { bad: 0, warn: 1, info: 2 }, who = {}, order = [], daysOut = [];
      list.forEach(function (c) {
        if (!c.id) { daysOut.push(c); return; }
        if (!who[c.id]) { who[c.id] = { name: c.who, lvl: 2, by: {}, titles: [] }; order.push(c.id); }
        var w = who[c.id]; w.lvl = Math.min(w.lvl, rank[c.level] == null ? 2 : rank[c.level]);
        if (!w.by[c.title]) { w.by[c.title] = []; w.titles.push(c.title); }
        w.by[c.title].push(c.when ? c.when + ' (' + c.text + ')' : c.text);
      });
      order.sort(function (a, b) { return who[a].lvl - who[b].lvl; });
      var n = order.length + (daysOut.length ? 1 : 0);
      html += '<details class="card issues checks"' + (n <= 6 ? ' open' : '') + '><summary><h2>Hours and rules <span class="chip ' + (list.some(function (c) { return c.level === 'bad'; }) ? 'bad' : 'warn') + '">' +
        (order.length ? order.length + (order.length === 1 ? ' person' : ' people') : '') + (order.length && daysOut.length ? ', ' : '') + (daysOut.length ? daysOut.length + (daysOut.length === 1 ? ' day short' : ' days short') : '') + '</span></h2></summary><ul>';
      if (daysOut.length) html += '<li><b>Couldn’t fill</b> ' + esc(daysOut.map(function (c) { return c.when + ' (' + c.text.replace(/^Couldn't fill: /, '') + ')'; }).join(', ')) + '</li>';
      order.forEach(function (id) {
        var w = who[id];
        html += '<li class="lv' + w.lvl + '"><button class="link" type="button" data-person="' + esc(id) + '">' + esc(w.name) + '</button> ' +
          w.titles.map(function (t) { return '<span>' + esc(t + ': ' + w.by[t].join(', ')) + '</span>'; }).join(' ') + '</li>';
      });
      html += '</ul><p class="muted small">From the shop’s setup. Change a contract or a rule under Setup.</p></details>';
    }
    if (rep && rep.people && rep.people.length) {
      var chip = function (bad, text, title) { return bad ? '<span class="chip ' + bad + '"' + (title ? ' title="' + esc(title) + '"' : '') + '>' + text + '</span>' : text; };
      html += '<details class="card sumcard"' + (s.sumOpen ? ' open' : '') + ' data-sum="1"><summary><h2>Staff summary <small class="muted">totals for the ' + rep.weeks + ' weeks</small></h2></summary><div class="sum-wrap"><table class="sum"><thead><tr><th>Staff</th><th>Role</th><th title="Hours a week in their contract (Setup)">Hours a week</th><th>Worked</th><th title="Paid holiday hours in these weeks">Holiday</th><th title="Worked plus holiday">Total paid</th><th title="Average days a week, with the least and most from Setup">Days a week</th><th>Weekend shifts</th><th>Full weekend off</th><th title="Most days in a row">Longest run</th></tr></thead><tbody>' +
        rep.people.map(function (p) {
          return '<tr><td>' + (p.id ? '<button class="link" type="button" data-person="' + esc(p.id) + '">' + esc(p.name) + '</button>' : esc(p.name)) + '</td><td>' + esc(p.role) + '</td><td>' + (p.min === p.max ? Y.num(p.min) : Y.num(p.min) + ' to ' + Y.num(p.max)) + '</td><td>' + chip(p.underMin ? 'warn' : '', Y.num(p.worked) + 'h', 'A week fell below their hours') + '</td><td>' + (p.holiday ? Y.num(p.holiday) + 'h' : '–') + '</td><td><b>' + Y.num(p.paid) + 'h</b></td><td>' +
            chip(p.underDays ? 'warn' : '', Y.num(p.days), 'Below their least days') + ' <small class="muted">(' + p.minDays + ' to ' + p.maxDays + ')</small></td><td>' + p.weekend + '</td><td>' + (p.weekendOff ? '<span class="chip ok">yes</span>' : '<span class="chip bad">no</span>') + '</td><td>' + chip(p.runOver ? 'bad' : '', String(p.run), 'More than ' + rep.maxRun + ' days in a row') + '</td></tr>';
        }).join('') + '</tbody></table></div><p class="muted small">The shop’s own team. People from other shops are counted at their own shop.</p></details>';
    }
    if (rep && rep.budget && rep.budget.length) {
      var set = rep.budget.some(function (b) { return b.budget; });
      html += '<details class="card sumcard"' + (s.budOpen ? ' open' : '') + ' data-bud="1"><summary><h2>Budget' + (rep.budget.some(function (b) { return b.over; }) ? ' <span class="chip bad">over</span>' : '') + ' <small class="muted">hours by week</small></h2></summary><div class="sum-wrap"><table class="sum"><thead><tr><th>Week</th><th title="What the floor needs, from Setup">Needed</th><th title="The team’s hours on this rota">On the rota</th><th title="Hours from people based at other shops">Cover</th><th>Budget</th><th>Against budget</th><th></th></tr></thead><tbody>' +
        rep.budget.map(function (b) {
          var tot = b.scheduled + b.cover, vs = Math.round((b.budget - tot) * 10) / 10;
          return '<tr><td>Week ' + b.week + ' <small class="muted">from ' + esc(niceDate(b.from)) + '</small></td><td>' + Y.num(b.required) + 'h</td><td>' + chip(tot < b.required - 0.01 ? 'warn' : '', Y.num(b.scheduled) + 'h', 'Fewer hours than the floor needs') + '</td><td>' + (b.cover ? Y.num(b.cover) + 'h' : '–') + '</td><td>' + (b.budget ? Y.num(b.budget) + 'h' : '–') + '</td><td>' + (b.budget ? (vs >= 0 ? Y.num(vs) + 'h left' : Y.num(-vs) + 'h over') : '–') + '</td><td>' + (b.budget ? (b.over ? '<span class="chip bad">over</span>' : '<span class="chip ok">ok</span>') : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' + (set ? '' : '<p class="muted small">No weekly hours budget is set. Add one under Setup.</p>') + '</details>';
    }
    return html;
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
    view.querySelector('#rota-checks').onchange = function (e) { if (builderView()) onRule(e); };
    view.querySelector('#rota-checks').onclick = function (e) {
      var f = e.target.closest('[data-fill]'); if (f) { fillOpen(f.getAttribute('data-fill')); return; }
      if (e.target.closest('[data-fills-all]')) { s.allFills = true; checksPaint(); }
    };
    view.querySelector('#rota-checks').addEventListener('toggle', function (e) {
      var t = e.target; if (t.hasAttribute && t.hasAttribute('data-sum')) s.sumOpen = t.open; else if (t.hasAttribute && t.hasAttribute('data-bud')) s.budOpen = t.open;
    }, true);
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
    s.data = null; s.dirty = false; s.draft = null; s.undo = []; s.fresh = false; s.stale = false; s.checks = null; s.report = null; s.built = false; s.building = false; s.del = false; s.moving = null; s.allShort = false; sel = null;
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
    // the builder's own checks (hours against contracts, how to fix, the budget) follow the rota while it's edited: fetched once the grid is up
    if (editing() && !engine && !builderView()) {
      var mine = seq;
      setTimeout(function () { if (mine === seq && editing() && !engine) getEngine().then(queueCheck).catch(function () {}); }, 400);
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
    s.del = false; s.moving = null; sel = null;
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
      var bv = builderView(), swap = isPhone() ? '' : item('editor', bv ? 'Type on a plain grid instead' : 'Back to the Rota Builder', bv ? 'The same rota as one plain grid you type into' : 'Setup, Build, drag and swap, the cover row and How to fix on one screen');
      // in the Builder, Setup, Build, Try another, Delete shifts and the downloads are its own buttons, where they always were
      html += (bv ? '' : '<button class="btn small" type="button" data-act="setup" title="The team, what each day needs and opening hours: what Build works from">Setup</button>' +
        '<button class="btn small" type="button" data-act="build"' + (s.building ? ' disabled' : '') + ' title="Fills the rota from the setup. Undo brings back what was there.">' + (s.building ? 'Building…' : 'Build') + '</button>') +
        '<button class="btn small" type="button" data-act="undo"' + (s.undo.length ? '' : ' disabled') + ' title="Undo the last change (Ctrl+Z)">Undo</button>' +
        '<button class="btn small' + (s.dirty ? ' primary' : '') + '" type="button" data-act="save"' + (s.dirty && !s.saving ? '' : ' disabled') + (pub ? ' title="Everyone on the rota sees the change as soon as it’s saved"' : '') + '>' + (s.saving ? 'Saving…' : s.dirty ? 'Save' : 'Saved') + '</button>' +
        (pub ? '' : '<button class="btn small" type="button" data-act="publish"' + ((p.id || s.dirty) && !s.saving ? '' : ' disabled') + ' title="' + (s.dirty ? 'Saves it, then everyone on the rota can see it' : 'Everyone on the rota can see it') + '">Publish</button>') +
        '<details class="more"><summary class="btn small">More</summary><div class="more-menu">' +
        (s.built && !bv ? item('again', 'Try another build', 'A different way to fill the same rota') : '') +
        (!bv && viewKind() === 'week' ? item('repeat', 'Repeat this week in later weeks', 'Copies the week on screen into every later week of the rota') : '') +
        (bv ? '' : item('del', s.del ? 'Stop deleting' : 'Delete shifts by clicking', 'Turn on, then click any shift to remove it')) +
        item('cover', 'Add cover from another shop') + item('upload', 'Upload a file') + item('clear', 'Clear the rota', 'Takes every shift off this rota. Undo brings them back.') +
        (bv ? '' : '<hr>' + item('xlsx', 'Download Excel') + item('csv', 'Download CSV') + item('print', 'Print')) +
        (swap ? '<hr>' + swap : '') +
        (pub ? '<hr>' + item('publish', 'Unpublish', 'Back to a draft only managers can see') : '') + '</div></details>' +
        (s.del && !bv ? '<button class="btn small danger-text" type="button" data-act="del" title="Clicking a shift removes it while this is on">Stop deleting</button>' : '') +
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
    if (act === 'editor') {
      var to = s.ed = builderView() ? 'grid' : 'builder';
      try { localStorage.setItem('staff.rota.editor', to); } catch (x) { /* private mode: it lasts until the page is left */ }
      closeEditor(); closePanel(); s.del = false; s.moving = null; sel = null; dropEngine(); mount();
    }
    if (act === 'del') { closeEditor(); s.del = !s.del; s.moving = null; tools(); gridPaint(); }
    if (act === 'repeat') repeatWeek(s.week);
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
        if ((JSON.stringify(next) !== was || JSON.stringify(pers) !== wasP) && !pop && view.querySelector('#rota-body .ov, #rota-body .rp-nav, #rota-body .builder-host')) repaint();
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
  /* ---------- what each day needs, who is on, and who could fill it ----------
   * The floor's needs come from the shop's setup (Setup > What the floor needs each day): so many shifts of each
   * length a day, in the normal or the holiday pattern. Until a setup is saved the builder's own starting figures
   * apply (two on a weekday, three at the weekend). Every day of the rota is held against that, so a blank or thin
   * day shows in red with what it is short of, and Who's free lists the people who could take it. */
  var DAYFULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], DAYKEY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  function noop() {}
  function hmOf(x) { x = Math.max(0, Math.min(1439, Math.round(x))); return pad(Math.floor(x / 60)) + ':' + pad(x % 60); }
  function paidMins(x) { return Math.max(0, mins(x.end_time) - mins(x.start_time) - (x.break_minutes || 0)); }
  function setupNow() { return (s.data && s.data.setup) || {}; }
  function lengths() { var l = (setupNow().lengths || []).map(Number).filter(function (x) { return x > 0; }); return (l.length ? l : [8, 6, 4]).sort(function (a, b) { return b - a; }); }
  // Every shop is shut on these two days, every year (Sameer, 16 Dec 2026): nobody is needed and Build leaves them empty
  var SHUT = { '12-25': 'Christmas Day', '01-01': 'New Year’s Day' };
  function shutName(dt) { return SHUT[String(dt).slice(5)] || ''; }
  // The days nobody is needed on this rota: the two every shop is shut, and any this shop was marked closed
  function closedDays() {
    var p = s.data.period, out = (setupNow().closed || []).slice();
    days(p.start_date, p.end_date).forEach(function (dt) { if (shutName(dt) && out.indexOf(dt) < 0) out.push(dt); });
    return out.sort();
  }
  function needs() {
    var st = setupNow(), season = (st.settings && st.settings.season) || 'normal', cov = st.cover && st.cover[season], lens = lengths(), stand = {};
    (st.coverShifts || []).forEach(function (c) { if (c.wholeDay && c.date) stand[c.date] = 1; });
    // days marked closed from Who's free (Christmas Day, a refit): nobody is needed
    (st.closed || []).forEach(function (dt) { stand[dt] = 2; });
    // with no setup yet, a day the shop is shut (its opening hours in the directory) needs nobody
    var g = group(), store = g && Y.state().storesAll.filter(function (x) { return x.id === g.store_id; })[0], oh = store && store.opening_hours, closed = {};
    if (oh && Object.keys(oh).length) DAYKEY.forEach(function (k, i) { if (!oh[k]) closed[i] = 1; });
    return function (dt) {
      var dw = d0(dt).getUTCDay(), c = cov && cov[DAYFULL[dw]], out = [];
      if (shutName(dt)) return { n: 0, hours: 0, lens: [], set: !!cov, stood: true, closed: true, fixed: shutName(dt) };
      if (stand[dt]) return { n: 0, hours: 0, lens: [], set: !!cov, stood: true, closed: stand[dt] === 2 };
      if (c) lens.forEach(function (L) { for (var i = 0; i < (+c[L] || 0); i++) out.push(L); });
      else if (closed[dw]) out = [];
      else out = dw % 6 === 0 ? [8, 8, 8] : [8, 8];
      return { n: out.length, hours: out.reduce(function (a, b) { return a + b; }, 0), lens: out, set: !!cov };
    };
  }
  // One-off cover kept in the setup (Setup > Cover and fixed shifts) for someone who isn't in the directory: date -> [{who, hours}]
  function setupPins() {
    var out = {}, ids = {}; if (!s.data) return out;
    membersOf(group()).forEach(function (m) { ids[m.name] = 1; ids[m.first] = 1; });
    (setupNow().coverShifts || []).forEach(function (c) { if (c.who && c.date && !ids[c.who]) (out[c.date] = out[c.date] || []).push({ who: c.who, hours: +c.hours || 0 }); });
    return out;
  }
  function offMapOf(list) {
    var off = {};
    timeOff(list).forEach(function (x) { days(x.start_date, x.end_date).forEach(function (dt) { var k = x.employee_id + '|' + dt; if (!off[k] || x.kind === 'sick') off[k] = x; }); });
    return off;
  }
  // Every day of the rota: how many are on (and their paid hours) against what the floor needs, and what it's short of
  function coverDays() {
    var d = s.data, p = d.period, nd = needs(), away = awayMap(noop), ids = {}, out = {}, pins = setupPins(), now = shiftsNow();
    now.forEach(function (x) { ids[x.employee_id] = 1; });
    var off = offMapOf(Object.keys(ids).map(function (id) { return { id: id }; }));
    days(p.start_date, p.end_date).forEach(function (dt) { out[dt] = { d: dt, n: 0, mins: 0, need: nd(dt), on: {}, list: [] }; });
    standing(away).forEach(function (sh) {
      var c = out[sh.shift_date]; if (!c || off[sh.employee_id + '|' + sh.shift_date]) return;
      if (!c.on[sh.employee_id]) { c.on[sh.employee_id] = 1; c.n++; }
      c.mins += paidMins(sh); c.list.push(sh);
    });
    Object.keys(pins).forEach(function (dt) { var c = out[dt]; if (c) pins[dt].forEach(function (pn) { c.n++; c.mins += pn.hours * 60; }); });
    // enough people but short on hours only counts once a whole shift's worth is missing (a break here or there isn't a gap)
    var least = Math.min.apply(null, lengths());
    Object.keys(out).forEach(function (dt) {
      var c = out[dt], n = c.need;
      c.short = !n.n ? '' : c.n === 0 ? 'Nobody on' : c.n < n.n ? c.n + ' on, needs ' + n.n : n.set && c.mins / 60 <= n.hours - least ? Y.num(c.mins / 60) + 'h of the ' + n.hours + 'h needed' : '';
      c.more = Math.max(0, n.n - c.n);
    });
    return out;
  }
  // The shop's trading hours that day: the setup's, else the shop's own opening hours
  function dayOps(dt) {
    var dw = d0(dt).getUTCDay(), o = (setupNow().ops || {})[DAYFULL[dw]], g = group(), st = g && Y.state().storesAll.filter(function (x) { return x.id === g.store_id; })[0];
    var h = st && st.opening_hours && st.opening_hours[DAYKEY[dw]], m = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(h || '');
    // a setup still on the builder's starting 09:00 to 17:30 every day was never set: the shop's own hours win
    var all = setupNow().ops, untouched = !all || ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].every(function (dn) { return all[dn] && all[dn].open === '09:00' && all[dn].close === '17:30'; });
    if (m && untouched) return { open: mins(m[1]), close: mins(m[2]) };
    if (o && /^\d{1,2}:\d{2}$/.test(o.open || '') && /^\d{1,2}:\d{2}$/.test(o.close || '')) return { open: mins(o.open), close: mins(o.close) };
    if (m) return { open: mins(m[1]), close: mins(m[2]) };
    // neither is set: the earliest start and latest finish this rota already has on that weekday (any day, failing that)
    var same = s.draft ? s.draft.filter(function (x) { return d0(x.shift_date).getUTCDay() === dw; }) : [], src = same.length ? same : s.draft || [];
    if (!src.length) return null;
    return { open: Math.min.apply(null, src.map(function (x) { return mins(x.start_time); })), close: Math.max.apply(null, src.map(function (x) { return mins(x.end_time); })), own: true };
  }
  // The shift a day is missing: the longest length still needed, opening if nobody opens, closing if nobody closes
  function suggest(dt, len, list) {
    var st = setupNow(), tm = st.timing || {}, pre = tm.preOpen != null ? +tm.preOpen : 15, post = tm.postClose != null ? +tm.postClose : 15, brk = tm.brk != null ? +tm.brk : 30, th = tm.thresh != null ? +tm.thresh : 6;
    var on = list || s.draft.filter(function (x) { return x.shift_date === dt; }), want = needs()(dt).lens.slice();
    on.forEach(function (x) { var h = paidMins(x) / 60, best = -1, gap = 1e9; want.forEach(function (L, i) { if (Math.abs(L - h) < gap) { gap = Math.abs(L - h); best = i; } }); if (best >= 0) want.splice(best, 1); });
    var L = len || want[0] || lengths()[0], span = L * 60 + (L >= th ? brk : 0), op = dayOps(dt), a, b, kind = '';
    if (!op) { var u = usualShifts(1)[0].split('-'); return { start: u[0], end: u[1], brk: breakFor(u[0], u[1]), len: L, kind: '' }; }
    var openIn = op.open - (op.own ? 0 : pre), closeOut = op.close + (op.own ? 0 : post);
    var opener = on.some(function (x) { return mins(x.start_time) <= openIn + 30; }), closer = on.some(function (x) { return mins(x.end_time) >= closeOut - 30; });
    if (!opener) { a = openIn; b = a + span; kind = 'opens'; } else if (!closer) { b = closeOut; a = b - span; kind = 'closes'; } else { a = openIn; b = a + span; if (b > closeOut) { b = closeOut; a = b - span; } }
    if (a < 0) { b -= a; a = 0; } if (b > 1439) { a -= b - 1439; b = 1439; }
    return { start: hmOf(a), end: hmOf(b), brk: L >= th && brk ? brk : null, len: L, kind: kind };
  }
  // Someone's contract as the setup has it (or what the builder would start them on)
  function contractOf(m) {
    var row = (setupNow().staff || []).filter(function (x) { return x.id === m.id; })[0];
    var ft = m.pattern === 'Full-time', pt = m.pattern === 'Part-time';
    var k = { min: ft ? 40 : pt ? 8 : 0, max: ft ? 40 : pt ? 24 : 40, minDays: ft ? 5 : pt ? 1 : 0, maxDays: 5, avail: [1, 1, 1, 1, 1, 1, 1], type: ft ? 'Full-time' : pt ? 'Part-time' : 'Zero-hours' };
    if (row) ['min', 'max', 'minDays', 'maxDays', 'avail', 'type'].forEach(function (f) { if (row[f] !== undefined) k[f] = row[f]; });
    return k;
  }
  // Days the setup says one of the shop's own people can't work: a weekday switched off by their name, or an Unavailable request
  function cantMap() {
    var st = setupNow(), p = s.data.period, out = {}, all = days(p.start_date, p.end_date), byName = {};
    homeOf(group()).forEach(function (m) {
      byName[m.name] = m.id;
      var av = contractOf(m).avail || [];
      all.forEach(function (dt) { if (av[(d0(dt).getUTCDay() + 6) % 7] === 0) out[m.id + '|' + dt] = 'Not available on ' + DAYFULL[d0(dt).getUTCDay()] + 's (Setup, Your team)'; });
    });
    (st.requests || []).forEach(function (r) {
      var id = r.whoId || byName[r.who]; if (!id || !r.date || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return;
      if (r.type === 'Unavailable') days(r.date, r.end && r.end >= r.date ? r.end : r.date).forEach(function (dt) { out[id + '|' + dt] = 'Unavailable (Setup, Holidays and requests)'; });
      else if (r.type === 'PreferredDayOff' && !out[id + '|' + r.date]) out[id + '|' + r.date] = 'Prefers this day off';
    });
    return out;
  }
  // Everything someone is down for, here and at other shops, by day: for hours in the week, runs of days and rest between shifts
  function loadOf() {
    var away = awayMap(noop), ar = around(), here = group() ? Y.storeName(group().store_id) : '', by = {}, ids = {};
    function put(id, dt, x, where) { ((by[id] = by[id] || {})[dt] = by[id][dt] || []).push({ a: mins(x.start_time), b: mins(x.end_time), paid: paidMins(x), here: where }); }
    s.draft.forEach(function (x) { put(x.employee_id, x.shift_date, x, true); ids[x.employee_id] = 1; });
    membersOf(group()).forEach(function (m) { ids[m.id] = 1; });
    function other(src, home) {
      Object.keys(src).forEach(function (k) { var id = k.split('|')[0], pp = person(id); if (!ids[id] || !pp || (pp.location === here) !== home) return; src[k].forEach(function (x) { put(id, x.shift_date, x, false); }); });
    }
    other(away, true); other(ar.map, false);
    return by;
  }
  function weekOf(load, id, dt, off) {
    var mon = monday(dt), h = 0, n = 0, L = load[id] || {};
    for (var i = 0; i < 7; i++) { var x = addDays(mon, i), l = L[x]; if (l && !(off && off[id + '|' + x])) { n++; l.forEach(function (q) { h += q.paid; }); } }
    return { hours: h / 60, days: n };
  }
  function runAt(load, id, dt) { var L = load[id] || {}, n = 1, x; for (x = addDays(dt, -1); L[x]; x = addDays(x, -1)) n++; for (x = addDays(dt, 1); L[x]; x = addDays(x, 1)) n++; return n; }
  // Who could take a shift that day: the shop's own people first (fewest hours against their contract first), then the
  // people from other shops who are free; then, greyed, the ones who can't and why
  function candidates(dt) {
    var g = group(), here = Y.storeName(g.store_id), mem = membersOf(g), away = awayMap(noop), ar = around(), off = offMapOf(mem), cant = cantMap(), load = loadOf();
    var maxRun = +((setupNow().settings || {}).maxConsec) || 5, on = {};
    s.draft.forEach(function (x) { if (x.shift_date === dt) on[x.employee_id] = 1; });
    return mem.filter(function (m) { return !on[m.id] && person(m.id); }).map(function (m) {
      var pp = person(m.id), home = pp.location === here, k = m.id + '|' + dt, o = off[k], c = { m: m, home: home, ok: true, rank: 0, notes: [], warn: '' };
      var el = home ? away[k] || [] : ar.map[k] || [], ws = weekOf(load, m.id, dt, off);
      if (o) { c.ok = false; c.why = offLabel(o); }
      else if (el.length) { c.ok = false; c.why = awayLabel(el[0], pp) + ' ' + Y.shiftTime(el[0].start_time, el[0].end_time) + (el[0].draft ? ' (draft)' : ''); }
      if (home) {
        var kt = contractOf(m), run = runAt(load, m.id, dt);
        c.notes.push(Y.num(ws.hours) + 'h this week' + (kt.min ? ' of ' + kt.min + 'h' : ''));
        c.gap = Math.max(0, kt.min - ws.hours); c.hours = ws.hours;
        if (cant[k]) { c.rank += 6; c.warn = cant[k]; }
        else if (ws.hours + 4 > kt.max) { c.rank += 3; c.warn = 'Already at ' + Y.num(ws.hours) + 'h of ' + kt.max + 'h this week'; }
        else if (ws.days + 1 > kt.maxDays) { c.rank += 3; c.warn = 'Already on ' + ws.days + ' days this week'; }
        if (run > maxRun) { c.rank += 3; c.warn = (c.warn ? c.warn + '. ' : '') + 'Would be ' + run + ' days in a row'; }
      } else {
        var made = c.ok ? ar.made(pp, dt) : 'x';
        c.notes.push((m.cover ? 'Cover, based at ' : 'Based at ') + (pp.location || 'another shop'));
        if (c.ok) c.notes.push(made === 'out' ? 'free that day' : made === 'draft' ? 'free so far (their rota is a draft)' : 'their own rota isn’t made yet');
        if (ws.hours) c.notes.push(Y.num(ws.hours) + 'h this week');
        if (!made) c.rank += 2;
        c.gap = 0; c.hours = ws.hours;
      }
      return c;
    }).sort(function (a, b) { return (b.ok - a.ok) || (b.home - a.home) || (a.rank - b.rank) || (b.gap - a.gap) || (a.hours - b.hours); });
  }
  function shortText(c) { return c.short === 'Nobody on' ? 'nobody on' + (c.need.n ? ', needs ' + c.need.n : '') : c.short; }
  function fillOpen(dt) {
    if (!editing()) return;
    closeEditor();
    var esc = Y.esc, g = group();
    Y.dialog('<form method="dialog" class="formgrid fill-dlg wide"><div class="fill-body"></div><div class="actions"><button class="btn small" type="button" data-x="cover">Someone else from another shop…</button><button class="btn small ghost" type="button" data-x="closed"></button><span class="grow"></span><button class="btn primary" value="close">Done</button></div></form>', function (dl) {
      var box = dl.querySelector('.fill-body');
      function paint() {
        var c = coverDays()[dt], sg = suggest(dt), list = candidates(dt), can = list.filter(function (x) { return x.ok; }), no = list.filter(function (x) { return !x.ok; });
        var on = c.list.slice().sort(function (a, b) { return a.start_time < b.start_time ? -1 : 1; });
        var needTxt = c.need.fixed ? 'Every shop is closed on ' + c.need.fixed + ', so nobody is needed.' : c.need.closed ? 'The shop is marked closed that day, so nobody is needed.' : c.need.stood ? 'The team is stood down that day (Setup, Cover and fixed shifts).' : 'The floor needs ' + c.need.n + (c.need.set ? ' (' + c.need.lens.map(function (L) { return L + 'h'; }).join(' + ') + ', from Setup)' : ' (the starting figure: set your own under Setup, What the floor needs each day)') + '.';
        var row = function (x) {
          var t = suggest(dt, null), label = Y.shiftTime(t.start, t.end);
          return '<div class="fill-row' + (x.ok ? '' : ' no') + '"><span class="who"><b>' + esc(x.m.name) + '</b><small>' + esc(x.ok ? x.notes.join(' · ') : x.why) + (x.ok && x.warn ? ' <em>' + esc(x.warn) + '</em>' : '') + '</small></span>' +
            (x.ok ? '<button class="btn small' + (x.warn ? '' : ' primary') + '" type="button" data-add="' + esc(x.m.id) + '">Add ' + esc(label) + '</button>' : '') + '</div>';
        };
        var mine = can.filter(function (x) { return x.home; }), other = can.filter(function (x) { return !x.home; });
        dl.querySelector('[data-x="closed"]').textContent = c.need.closed ? 'The shop is open that day' : 'The shop is closed that day';
        dl.querySelector('[data-x="closed"]').hidden = !!c.need.fixed;
        box.innerHTML = '<h2>' + esc(niceDate(dt)) + ' at ' + esc(g.name) + '</h2>' +
          '<p class="fill-state ' + (c.short ? 'bad' : 'ok') + '">' + esc(c.short ? c.short + '.' : c.need.closed ? 'Closed.' : c.n + ' on, which covers it.') + ' <span class="muted">' + esc(needTxt) + '</span></p>' +
          (on.length ? '<p class="muted small">On so far: ' + on.map(function (x) { var pp = person(x.employee_id); return esc((pp ? Y.first(pp) : 'Someone') + ' ' + Y.shiftTime(x.start_time, x.end_time)); }).join(', ') + '</p>' : '') +
          '<p class="muted small">Adds ' + (/^(8|11|18)/.test(String(sg.len)) ? 'an ' : 'a ') + sg.len + 'h shift' + (sg.kind ? ' that ' + sg.kind : '') + ', ' + esc(Y.shiftTime(sg.start, sg.end)) + '. Click the day on the rota afterwards to change the times.</p>' +
          '<h3>Your team</h3>' + (mine.length ? mine.map(row).join('') : '<p class="muted small">Nobody else on the team is free that day.</p>') +
          (other.length ? '<h3>From other shops</h3>' + other.map(row).join('') : '') +
          (no.length ? '<details class="fill-no"><summary>Can’t that day (' + no.length + ')</summary>' + no.map(row).join('') + '</details>' : '');
      }
      paint();
      dl.addEventListener('click', function (e) {
        var add = e.target.closest('[data-add]'), x = e.target.closest('[data-x="cover"]');
        if (e.target.closest('[data-x="closed"]')) {
          // kept with the shop's setup, so Build leaves the day alone too
          var st = JSON.parse(JSON.stringify(setupNow())), list = (st.closed || []).filter(function (q) { return q !== dt; });
          if (list.length === (st.closed || []).length) list.push(dt);
          st.closed = list.sort(); s.data.setup = st; Y.rotaHost.saveSetup(st);
          clearTimeout(setupTimer); setupTimer = null; putSetup(s.groupId, st);
          gridPaint(); queueCheck(); paint(); return;
        }
        if (add) {
          var t = suggest(dt, null), id = add.getAttribute('data-add');
          pushUndo(); s.draft.push({ employee_id: id, shift_date: dt, start_time: t.start, end_time: t.end, break_minutes: t.brk, note: null });
          changed(); paint();
        }
        if (x) { dl.close(); coverForm(null, dt); }
      });
    });
  }

  /* ---------- the Planner's checks: tick the rules this rota keeps to ----------
   * Days in a row, hours in a week, rest between shifts and a full weekend off, for everyone on the rota and counting
   * what they are down for at other shops. They only warn. Kept with the shop's setup. */
  var RULES = { run: { on: true, val: 5 }, wk: { on: true, val: 48 }, rest: { on: true, val: 11 }, wknd: { on: false } };
  function rulesNow() {
    var saved = (setupNow().planner || {}).checks || {}, out = {}, st = setupNow();
    Object.keys(RULES).forEach(function (k) { out[k] = { on: saved[k] ? !!saved[k].on : RULES[k].on, val: saved[k] && +saved[k].val > 0 ? +saved[k].val : RULES[k].val }; });
    if (!saved.run && st.settings && +st.settings.maxConsec > 0) out.run.val = +st.settings.maxConsec;
    return out;
  }
  function ruleChecks(mem, off) {
    var R = rulesNow(), p = s.data.period, all = days(p.start_date, p.end_date), load = loadOf(), cells = {}, issues = [];
    function flag(id, dt, text) { (cells[id + '|' + dt] = cells[id + '|' + dt] || []).push(text); }
    mem.forEach(function (m) {
      var L = load[m.id] || {}, name = m.name, work = function (dt) { return L[dt] && !off[m.id + '|' + dt]; };
      if (R.run.on) {
        var run = 0, start = '';
        all.concat(['']).forEach(function (dt) {
          if (dt && work(dt)) { if (!run) start = dt; run++; if (run > R.run.val) flag(m.id, dt, run + ' days in a row (limit ' + R.run.val + ')'); return; }
          if (run > R.run.val) issues.push({ d: addDays(start, R.run.val), who: name, pid: m.id, text: 'works ' + run + ' days in a row from ' + niceDate(start) + ' (limit ' + R.run.val + ')' });
          run = 0;
        });
      }
      if (R.wk.on) for (var w = p.start_date; w <= p.end_date; w = addDays(w, 7)) { var ws = weekOf(load, m.id, w, off); if (ws.hours > R.wk.val + 0.01) issues.push({ d: w, who: name, pid: m.id, text: 'has ' + Y.num(ws.hours) + 'h in the week of ' + niceDate(w) + ' (limit ' + R.wk.val + 'h)' }); }
      if (R.rest.on) all.forEach(function (dt) {
        var nx = addDays(dt, 1); if (!work(dt) || !work(nx)) return;
        var end = Math.max.apply(null, L[dt].map(function (q) { return q.b; })), st = Math.min.apply(null, L[nx].map(function (q) { return q.a; })), rest = (1440 - end + st) / 60;
        if (rest < R.rest.val) { var t = 'Only ' + Y.num(Math.round(rest * 10) / 10) + 'h rest between ' + niceDate(dt) + ' and ' + niceDate(nx) + ' (at least ' + R.rest.val + 'h)'; flag(m.id, dt, t); flag(m.id, nx, t); issues.push({ d: nx, who: name, pid: m.id, text: t.charAt(0).toLowerCase() + t.slice(1) }); }
      });
      if (R.wknd.on) {
        var total = 0, offs = 0;
        all.forEach(function (dt) { if (d0(dt).getUTCDay() === 6 && addDays(dt, 1) <= p.end_date) { total++; if (!work(dt) && !work(addDays(dt, 1))) offs++; } });
        if (total && !offs && Object.keys(L).length > 1) issues.push({ d: p.start_date, who: name, pid: m.id, text: 'has no full weekend off on this rota' });
      }
    });
    return { cells: cells, issues: issues };
  }
  function rulesHtml() {
    var R = rulesNow(), box = function (k, label, num) { return '<label class="rule' + (R[k].on ? '' : ' off') + '"><input type="checkbox" data-rule="' + k + '"' + (R[k].on ? ' checked' : '') + '>' + label + (num ? ' <input type="number" min="1" max="80" data-rule-val="' + k + '" value="' + R[k].val + '" aria-label="' + label + '">' : '') + '</label>'; };
    return '<div class="rules-row"><b>Rules to check</b>' + box('run', 'Most days in a row', 1) + box('wk', 'Most hours a week', 1) + box('rest', 'Least rest between shifts (h)', 1) + box('wknd', 'A full weekend off') + '<span class="muted small">They only warn, and never stop a save.</span></div>';
  }
  function onRule(e) {
    var k = e.target.getAttribute('data-rule') || e.target.getAttribute('data-rule-val'); if (!k || !editing()) return;
    var st = JSON.parse(JSON.stringify(setupNow())), R = rulesNow();
    if (e.target.hasAttribute('data-rule')) R[k].on = e.target.checked; else R[k].val = Math.max(1, +e.target.value || R[k].val);
    st.planner = Object.assign({}, st.planner, { checks: R });
    s.data.setup = st; Y.rotaHost.saveSetup(st);
    // a tick is saved there and then, not a moment later
    clearTimeout(setupTimer); setupTimer = null; putSetup(s.groupId, st);
    gridPaint();
  }

  /* ---------- several days at once ----------
   * Drag across empty days, or hold Shift and click or use the arrows, to pick a block; what you type next (or Delete,
   * or a pasted copy) goes into every day picked. The typing box can also fill that person's week. */
  var sel = null, selDrag = null, skipClick = false, clip = null;
  function matrix(td) {
    var rows = Array.prototype.filter.call(td.closest('tbody').children, function (tr) { return !tr.classList.contains('also') && !tr.classList.contains('foot'); });
    return rows.map(function (tr) { return Array.prototype.slice.call(tr.children); });
  }
  function whereIn(mx, td) { for (var r = 0; r < mx.length; r++) { var c = mx[r].indexOf(td); if (c >= 0) return [r, c]; } return null; }
  function selCells() {
    if (!sel) return [];
    var a = cellEl(sel.a), b = cellEl(sel.b); if (!a) return [];
    if (!b || a.closest('table') !== b.closest('table')) return [a];
    var mx = matrix(a), pa = whereIn(mx, a), pb = whereIn(mx, b), out = []; if (!pa || !pb) return [a];
    for (var r = Math.min(pa[0], pb[0]); r <= Math.max(pa[0], pb[0]); r++) for (var c = Math.min(pa[1], pb[1]); c <= Math.max(pa[1], pb[1]); c++) { var td = mx[r][c]; if (td && td.hasAttribute('data-edit')) out.push(td); }
    return out;
  }
  function selKeys() { return selCells().map(function (td) { return td.getAttribute('data-edit'); }); }
  function selPaint() {
    if (!view) return;
    Array.prototype.forEach.call(view.querySelectorAll('#rota-body td.sel'), function (td) { td.classList.remove('sel'); });
    var cells = selCells(); if (cells.length > 1) cells.forEach(function (td) { td.classList.add('sel'); });
  }
  function selSet(a, b) { sel = a ? { a: a, b: b || a } : null; selPaint(); }
  // What was typed, for one day: a plain number of hours ("8") becomes that day's usual shift of that length
  function shiftsFor(list, pid, dt) {
    return list.map(function (t) {
      if (!t.len) return t;
      var g = suggest(dt, t.len, s.draft.filter(function (x) { return x.shift_date === dt && x.employee_id !== pid; }));
      return { start: g.start, end: g.end, brk: g.brk };
    });
  }
  // The same thing into every day given; one Undo takes it all back. Returns how many days changed.
  function setCells(keys, list) {
    var before = JSON.stringify(s.draft), n = 0, was = s.undo.length;
    keys.forEach(function (k) { var kk = k.split('|'); if (setCell(kk[0], kk[1], shiftsFor(list, kk[0], kk[1]))) n++; });
    if (n) { s.undo.length = was; s.undo.push(before); if (s.undo.length > 60) s.undo.shift(); }
    return n;
  }
  function weekKeys(td, weekdays) {
    var kk = td.getAttribute('data-edit').split('|'), mon = monday(kk[1]);
    return Array.prototype.filter.call(td.parentNode.querySelectorAll('td[data-edit]'), function (x) {
      var dt = x.getAttribute('data-edit').split('|')[1], i = Math.round((d0(dt) - d0(mon)) / 864e5);
      return i >= 0 && i < (weekdays ? 5 : 7);
    }).map(function (x) { return x.getAttribute('data-edit'); });
  }
  function copySel() {
    var cells = selCells(); if (!cells.length) { var f = document.activeElement; if (f && f.matches && f.matches('td[data-edit]')) cells = [f]; }
    if (!cells.length) return false;
    var mx = matrix(cells[0]), pos = cells.map(function (td) { return whereIn(mx, td); }), r0 = Math.min.apply(null, pos.map(function (q) { return q[0]; })), c0 = Math.min.apply(null, pos.map(function (q) { return q[1]; }));
    var rows = [];
    cells.forEach(function (td, i) { var kk = td.getAttribute('data-edit').split('|'), r = pos[i][0] - r0, c = pos[i][1] - c0; (rows[r] = rows[r] || [])[c] = at(kk[0], kk[1]).map(function (x) { return { start: x.start_time, end: x.end_time, brk: x.break_minutes }; }); });
    clip = rows; Y.toast(cells.length === 1 ? 'Copied. Pick a day (or several) and press Ctrl+V.' : cells.length + ' days copied. Pick where they go and press Ctrl+V.');
    return true;
  }
  function pasteSel(td) {
    if (!clip || !td) return false;
    var cells = selCells(); if (cells.length < 2) cells = [td];
    var mx = matrix(cells[0]), pos = cells.map(function (x) { return whereIn(mx, x); }), r0 = Math.min.apply(null, pos.map(function (q) { return q[0]; })), c0 = Math.min.apply(null, pos.map(function (q) { return q[1]; }));
    var R = clip.length, C = Math.max.apply(null, clip.map(function (r) { return (r || []).length; })), targets = [];
    if (cells.length > 1) cells.forEach(function (x, i) { targets.push([x, pos[i][0] - r0, pos[i][1] - c0]); });
    else for (var r = 0; r < R; r++) for (var c = 0; c < C; c++) { var x = (mx[r0 + r] || [])[c0 + c]; if (x && x.hasAttribute('data-edit')) targets.push([x, r, c]); }
    var before = JSON.stringify(s.draft), n = 0, was = s.undo.length;
    targets.forEach(function (q) { var src = (clip[q[1] % R] || [])[q[2] % C]; if (!src) return; var kk = q[0].getAttribute('data-edit').split('|'); if (setCell(kk[0], kk[1], src)) n++; });
    if (n) { s.undo.length = was; s.undo.push(before); changed(td.getAttribute('data-edit')); Y.toast('Pasted into ' + n + (n === 1 ? ' day' : ' days')); }
    return true;
  }
  // This week again in every later week of the rota (approved time off is left alone). One Undo takes it back.
  function repeatWeek(mon) {
    var p = s.data.period, later = []; for (var w = addDays(mon, 7); w <= p.end_date; w = addDays(w, 7)) later.push(w);
    var src = s.draft.filter(function (x) { return x.shift_date >= mon && x.shift_date <= addDays(mon, 6); });
    if (!later.length) { Y.toast('This is the last week of the rota'); return; }
    if (!src.length) { Y.toast('There is nothing in the week of ' + niceDate(mon) + ' to repeat'); return; }
    var busy = s.draft.filter(function (x) { return x.shift_date > addDays(mon, 6); }).length;
    if (busy && !window.confirm('Replace the ' + busy + ' shifts already in the later weeks with a copy of the week of ' + niceDate(mon) + '?')) return;
    var ids = {}; src.forEach(function (x) { ids[x.employee_id] = 1; });
    var off = offMapOf(Object.keys(ids).map(function (id) { return { id: id }; })), add = [];
    later.forEach(function (w, i) { src.forEach(function (x) { var dt = addDays(x.shift_date, 7 * (i + 1)); if (dt <= p.end_date && !off[x.employee_id + '|' + dt]) add.push(Object.assign(plain(x), { shift_date: dt })); }); });
    closeEditor(); pushUndo();
    s.draft = s.draft.filter(function (x) { return x.shift_date <= addDays(mon, 6); }).concat(add);
    changed(); Y.toast('Week of ' + niceDate(mon) + ' repeated in ' + later.length + (later.length === 1 ? ' later week' : ' later weeks') + '. Undo brings back what was there.');
  }
  // Double-click a shift: the next length the shop uses (4h, 6h, 8h and round again), from the same start
  function cycleLen(key) {
    var kk = key.split('|'), cur = at(kk[0], kk[1]); if (cur.length !== 1) return;
    var lens = lengths().slice().sort(function (a, b) { return a - b; }), h = paidMins(cur[0]) / 60, next = lens.filter(function (L) { return L > h + 0.01; })[0] || lens[0];
    var tm = setupNow().timing || {}, brk = tm.brk != null ? +tm.brk : 30, th = tm.thresh != null ? +tm.thresh : 6, b0 = next >= th && brk ? brk : 0;
    var a = mins(cur[0].start_time), b = a + next * 60 + b0; if (b > 1439) { a -= b - 1439; b = 1439; }
    closeEditor();
    if (setCell(kk[0], kk[1], [{ start: hmOf(a), end: hmOf(b), brk: b0 || null }])) { changed(key); Y.toast(next + 'h: ' + Y.shiftTime(hmOf(a), hmOf(b))); }
  }
  // How the grid is laid out: a week with times, every week of the rota one under another (while editing), or the month in small
  function editPref() { var v = ''; try { v = localStorage.getItem('staff.rota.edit') || ''; } catch (e) { /* private mode */ } return v === 'week' || v === 'month' || v === 'all' ? v : isPhone() ? 'week' : 'all'; }
  function viewKind() {
    if (editing() && canEdit() && !office()) { var v = editPref(); return v === 'month' && isPhone() ? 'week' : v; }
    return gridMonth() ? 'month' : 'week';
  }
  /* ---------- Edit rota: the Builder itself ----------
   * The editing screen is the Rota Builder as it always was (setup cards, Build, the weeks one under another with
   * shifts coloured by length, drag and swap, the cover row, How to fix, summary, budget, warnings, downloads).
   * This page keeps the draft, the people from other shops, Save and Publish around it. The same rota can be typed
   * on the plain grid instead (More), which is also what a phone gets. */
  function edKind() { var v = s.ed || ''; if (!v) try { v = localStorage.getItem('staff.rota.editor') || ''; } catch (e) { /* private mode */ } return v === 'grid' || v === 'builder' ? v : isPhone() ? 'grid' : 'builder'; }
  function builderView() { return editing() && canEdit() && !office() && edKind() === 'builder'; }
  function sigNow() { return s.draft ? sorted(teamShifts()) + JSON.stringify(extraFor()) : ''; }
  // The Planner's rules, under the Builder: tick what this rota keeps to, and who breaks one
  function rulesPaint() {
    var el = view && view.querySelector('#rota-checks'); if (!el || !builderView()) return;
    var g = group(), mem = membersOf(g), inMem = {}; mem.forEach(function (m) { inMem[m.id] = 1; });
    s.draft.forEach(function (sh) { var pp = person(sh.employee_id); if (pp && !inMem[pp.id]) { inMem[pp.id] = 1; mem.push({ id: pp.id, first: Y.first(pp), name: Y.first(pp), manager: false }); } });
    var issues = ruleChecks(mem, offMapOf(mem)).issues.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : 0; });
    el.innerHTML = '<div class="builder-rules">' + rulesHtml() + (Y.overview ? Y.overview.issues(issues) : '') + '</div>';
  }
  function fit() {
    if (!frame || !frame.contentDocument || !frame.contentDocument.body) return;
    var h = Math.ceil(frame.contentDocument.body.getBoundingClientRect().height) + 24;
    if (Math.abs(h - (parseFloat(frame.style.height) || 0)) > 1) frame.style.height = Math.max(400, h) + 'px';
  }
  // The days that need cover, for the whole rota, where they can't be missed (above the grid or the Builder)
  function stripHtml() {
    var d = s.data; if (!d || !canEdit() || office() || !group()) return '';
    var cov = coverDays(), p = d.period, t = Y.today(), ed = editing(), started = shiftsNow().length > 0;
    var shorts = started ? days(p.start_date, p.end_date).filter(function (dt) { return cov[dt] && cov[dt].short && (ed || dt >= t); }) : [];
    if (!shorts.length) return '';
    return '<div class="need-cover" role="status"><b>' + shorts.length + (shorts.length === 1 ? ' day needs cover' : ' days need cover') + '</b>' + shorts.slice(0, s.allShort ? 99 : 8).map(function (dt) {
      return '<button type="button" class="nc" data-fill="' + dt + '" title="See who’s free and add them"><b>' + Y.esc(niceDate(dt)) + '</b> ' + Y.esc(shortText(cov[dt])) + '</button>';
    }).join('') + (shorts.length > 8 && !s.allShort ? '<button type="button" class="link" data-short-all="1">and ' + (shorts.length - 8) + ' more</button>' : '') + '<span class="muted small">Click a day to see who’s free.</span></div>';
  }
  function stripPaint() { var el = view && view.querySelector('#bh-strip'); if (el) el.innerHTML = stripHtml(); }
  // what this page changed (who's free, cover, an upload, undo) goes into the Builder; what the Builder changed is already there
  function syncBuilder() {
    var pr = engine; if (!pr || engineIn !== 'body') return;
    pr.then(function (B) {
      if (engine !== pr || !builderView()) return;
      var sig = sigNow(), c = backCover; if (sig === bsig && c == null) return;
      bsig = sig; backCover = null; B.load(builderShifts(), extraFor(), s.dirty, c ? JSON.parse(c) : null); fit();
    }).catch(function () {});
  }
  function builderPaint() {
    var body = view.querySelector('#rota-body'); closeEditor();
    body.onkeydown = body.onchange = body.ondragstart = body.ondragover = body.ondragleave = body.ondrop = body.ondragend = body.onmousedown = body.onmouseover = body.ondblclick = null;
    if (engineIn !== 'body' || !body.querySelector('.builder-host iframe')) {
      dropEngine();
      body.innerHTML = '<div id="bh-strip"></div><div class="builder-host"></div>';
      getEngine().catch(function (e) { Y.toast(e.message); });
    } else syncBuilder();
    stripPaint(); rulesPaint();
    awayMap(gridPaint);   // where this team and the people from other shops are down elsewhere (fetched once if the server didn't send it)
    body.onclick = function (e) {
      var f = e.target.closest('[data-fill]');
      if (f) fillOpen(f.getAttribute('data-fill'));
      else if (e.target.closest('[data-short-all]')) { s.allShort = true; stripPaint(); }
    };
  }
  function gridPaint() {
    if (builderView()) { builderPaint(); return; }
    if (engineIn === 'body') dropEngine();
    backCover = null;
    var d = s.data, p = d.period, g = group(), mem = membersOf(g), t = Y.today(), edit = canEdit(), isOff = office();
    var ed = editing() && edit && !isOff, kind = viewKind(), month = kind === 'month', allw = kind === 'all', now0 = shiftsNow();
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
    var off = offMapOf(mem);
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
    // what each day needs against who is on (whoever can change the rota sees it); the Planner's checks and the
    // days the setup says someone can't work show while it's being edited
    var cov = !isOff && edit && g ? coverDays() : null, started = now0.length > 0, pins = !isOff && g ? setupPins() : {};
    var rules = ed ? ruleChecks(mem, off) : { cells: {}, issues: [] }, cant = ed ? cantMap() : {};
    var shortOn = function (dt) { var c = cov && cov[dt]; return c && c.short && started && (ed || dt >= t) ? c : null; };
    function rowsFor(dates, fold) {
      return mem.map(function (m) {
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
          if (!o) cell.away.forEach(function (x) { elsewhereMin += paidMins(x); });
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
          if (!o) list.forEach(function (x) { total += paidMins(x); });
          // the setup says they can't work that day: marked on an empty day, flagged if they are down anyway
          if (cant[k] && !o) { if (list.length) { if (!/^Prefers/.test(cant[k])) cell.flags.push(cant[k]); } else if (!cell.away.length) cell.cant = cant[k]; }
          if (rules.cells[k] && list.length && !o) cell.flags = cell.flags.concat(rules.cells[k]);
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
        if (fold && !isOff && !any && !ed) quiet.push(row);
        return row;
      });
    }
    function tableFor(dates, wk) {
      var rows = rowsFor(dates, true), shown = rows.filter(function (r) { return quiet.indexOf(r) < 0; });
      var foot = dates.map(function (dt, i) {
        var inn = 0, out = 0, mgr = false, anyOn = false;
        rows.forEach(function (r) { var c = r.cells[i]; if (c.working) { inn++; if (c.shifts.length && r.m.manager) mgr = true; } if (c.shifts.length) anyOn = true; if (c.off && (!r.m.extra || c.shifts.length)) out++; });   // someone from another shop on holiday isn't this shop's person off
        (pins[dt] || []).forEach(function () { inn++; anyOn = true; });
        var f = [], sh = shortOn(dt);
        if (sh) f.push(sh.short);
        if (!isOff && out > (pol.max_off_store || 1)) f.push(out + ' off at once');
        if (!isOff && d0(dt).getUTCDay() % 6 === 0 && anyOn && !mgr) f.push('No manager on');
        // while editing, the days that need cover are listed for the whole rota above the grid, not once a week here
        f.forEach(function (x) { if (!(ed && sh && x === sh.short)) issues.push({ d: dt, who: '', text: x }); });
        return { inn: inn, out: out, flags: f, short: sh, need: cov && cov[dt] ? cov[dt].need : null };
      });
      var html = '<div class="ov-wrap' + (month ? ' month' : ' week') + '"><table class="ov one' + (edit && isOff ? ' editing' : '') + (ed ? ' typing' : '') + (ed && s.del ? ' deleting' : '') + '"><thead>' + O.head(dates, !month, t, wk || (g ? g.name : ''), '<th class="tot">Hours</th>') + '</thead><tbody>';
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
      // one-off cover kept in the setup for someone who isn't in the directory
      var names = []; dates.forEach(function (dt) { (pins[dt] || []).forEach(function (pn) { if (names.indexOf(pn.who) < 0) names.push(pn.who); }); });
      names.forEach(function (nm) {
        var tot = 0;
        if (!cut) { cut = true; html += O.divider(dates.length + 2); }
        html += '<tr class="setup-cover"><td class="nm"><b>' + Y.esc(nm) + '</b>' + (month ? '' : '<small>Cover, from Setup</small>') + '</td>' + dates.map(function (dt) {
          var pn = (pins[dt] || []).filter(function (x) { return x.who === nm; })[0]; if (pn) tot += pn.hours;
          return '<td class="' + (d0(dt).getUTCDay() % 6 === 0 ? 'we' : '') + (pn ? ' in' : '') + '"' + (pn ? ' title="One-off cover from Setup, Cover and fixed shifts"' : '') + '>' + (pn ? '<span>' + (month ? pn.hours : Y.num(pn.hours) + 'h cover') + '</span>' : '') + '</td>';
        }).join('') + '<td class="tot">' + (tot ? Y.num(tot) + 'h' : '') + '</td></tr>';
      });
      var hrs = shown.reduce(function (n, r) { return n + r.total; }, 0), showNeed = !!cov && (ed || started);
      html += '<tr class="foot"><td class="nm">' + (showNeed ? 'On / needed' : 'In') + '</td>' + foot.map(function (f, i) {
        var dt = dates[i], nd = showNeed && f.need && f.need.n ? f.need.n : 0, can = !!cov && (ed || !!f.short);
        var line = f.short ? (f.inn === 0 ? 'Nobody on' : 'Needs ' + (nd - f.inn > 0 ? nd - f.inn + ' more' : 'more hours')) : f.need && f.need.closed ? 'Closed' : f.out ? f.out + ' off' : '';
        return '<td class="' + (d0(dt).getUTCDay() % 6 === 0 ? 'we' : '') + (f.flags.length ? ' flag' : '') + (f.short ? ' short' : '') + '"' + (f.flags.length ? ' title="' + Y.esc(f.flags.join('. ')) + (f.short ? '. Click to see who’s free' : '') + '"' : can ? ' title="Who’s free that day"' : '') +
          (can ? ' data-fill="' + dt + '" tabindex="0" role="button"' : '') + '>' + (f.inn || (nd ? '0' : '–')) + (nd ? '<i>/' + nd + '</i>' : '') + (line && !month ? '<small>' + Y.esc(line) + '</small>' : '') + '</td>';
      }).join('') + '<td class="tot">' + (hrs ? Y.num(hrs / 60) + 'h' : '') + '</td></tr></tbody></table></div>';
      return html;
    }
    var label = month || allw ? Y.esc(monthLabel(s.month)) : '<span class="wk-of">Week of </span>' + Y.esc(Y.niceDay(all[wi * 7]));
    var seg = function (v, text) { return '<button type="button" data-gm="' + v + '" aria-pressed="' + (kind === v) + '">' + text + '</button>'; };
    var html = '<div class="ov-bar"><div class="seg" role="group" aria-label="Show">' + seg('week', 'Week') + (ed ? seg('all', 'All weeks') : '') + (ed && isPhone() ? '' : seg('month', 'Month')) + '</div>' +
      '<div class="monthnav"><button class="btn small ghost" type="button" data-gnav="-1" aria-label="Back">‹</button><b>' + label + '</b><button class="btn small ghost" type="button" data-gnav="1" aria-label="Forward">›</button></div>' +
      '<button class="btn small" type="button" data-gnav="0">Today</button><span class="grow"></span><span class="muted small">' +
      (ed ? (s.del ? 'Delete is on: click a shift to remove it.' : s.moving ? 'Now click the day to move it to.' : 'Click a day and type its times, like 9-5. Drag over days or Shift+click to fill several at once.') : edit && isOff ? 'Tap a day to change just that day. It saves straight away.' : isOff ? 'Set hours each week. A day that’s different is marked.' : 'Click a name for their profile') + '</span></div>';
    if (!mem.length) { body.innerHTML = html + '<p class="muted">Nobody is on this ' + (isOff ? 'team' : 'rota') + ' yet. Add people in Admin, Teams and rotas.</p>'; body.onclick = onGrid; return; }
    // the days that need cover, for the whole rota, where they can't be missed
    var shorts = cov && started ? all.filter(function (dt) { return shortOn(dt); }) : [];
    if (shorts.length) {
      html += '<div class="need-cover" role="status"><b>' + shorts.length + (shorts.length === 1 ? ' day needs cover' : ' days need cover') + '</b>' + shorts.slice(0, s.allShort ? 99 : 8).map(function (dt) {
        return '<button type="button" class="nc" data-fill="' + dt + '" title="See who’s free and add them"><b>' + Y.esc(niceDate(dt)) + '</b> ' + Y.esc(shortText(cov[dt])) + '</button>';
      }).join('') + (shorts.length > 8 && !s.allShort ? '<button type="button" class="link" data-short-all="1">and ' + (shorts.length - 8) + ' more</button>' : '') + '<span class="muted small">Click a day to see who’s free.</span></div>';
    }
    if (allw) {
      for (var w = 0; w < nWeeks; w++) {
        var wd = all.slice(w * 7, w * 7 + 7);
        html += '<div class="wk-block"><div class="wk-label"><b>Week ' + (w + 1) + '</b> <span class="muted">from ' + Y.esc(niceDate(wd[0])) + '</span>' + (w < nWeeks - 1 ? '<button class="btn small ghost" type="button" data-repeat="' + wd[0] + '" title="Copies this week into every later week of the rota. Undo brings back what was there.">Repeat in later weeks</button>' : '') + '</div>' + tableFor(wd) + '</div>';
      }
    } else html += tableFor(month ? all : all.slice(wi * 7, wi * 7 + 7));
    if (quiet.length) {
      var ql = function (list) { return list.map(function (r) { return '<button class="link" type="button" data-person="' + Y.esc(r.m.id) + '">' + Y.esc(r.m.name) + '</button>'; }).join(', '); };
      var q1 = quiet.filter(function (r) { return !r.m.extra; }), q2 = quiet.filter(function (r) { return r.m.extra; });
      html += '<p class="muted small quiet">Nothing ' + (month ? 'on this rota' : 'this week') + ': ' + [q1.length ? ql(q1) : '', q2.length ? 'from other shops, ' + ql(q2) : ''].filter(Boolean).join(' · ') + '</p>';
    }
    if (ar) html += '<p class="muted small legend-line avail-key"><b>From other shops:</b> <span class="key free">Free</span> not down anywhere that day <span class="key away">At …</span> already down at another shop (faded while that rota is a draft) <span class="key unk">–</span> their own shop’s rota isn’t made yet</p>';
    issues = issues.concat(rules.issues);
    html += O.legend() + (ed ? rulesHtml() : '') + O.issues(issues.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : 0; }));
    if (ed && !now0.length && mem.length) html = '<p class="muted small start-note">Nothing on this rota yet. Type the first shift into any day, press <b>Build</b> to have it filled from the setup, or use Upload under More.</p>' + html;
    body.innerHTML = (isPhone() && !isOff && !ed ? phoneSeg() : '') + html;
    var now = body.querySelector('.ov thead th.now'), wr = body.querySelector('.ov-wrap');
    if (wr && keepLeft != null) wr.scrollLeft = keepLeft;
    else if (now && month) wr.scrollLeft = Math.max(0, now.offsetLeft - 200);
    body.onclick = function (e) {
      if (e.target.closest('[data-rp]')) { onPhone(e); return; }
      onGrid(e, plan, chg, asked);
    };
    body.onkeydown = function (e) {
      if (ed && onGridKey(e)) return;
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('td[tabindex]')) { e.preventDefault(); onGrid({ target: e.target }, plan, chg, asked); }
    };
    body.onchange = ed ? onRule : null;
    body.ondragstart = body.ondragover = body.ondragleave = body.ondrop = body.ondragend = body.onmousedown = body.onmouseover = body.ondblclick = null;
    if (ed) {
      var lit = null, unlit = function () { if (lit) lit.classList.remove('drop'); lit = null; };
      body.ondragstart = function (e) { var td = e.target.closest && e.target.closest('td[data-edit][draggable]'); if (!td) return; closeEditor(); drag = td.getAttribute('data-edit'); e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', drag); } catch (x) { /* older browsers */ } };
      body.ondragover = function (e) { var td = drag && e.target.closest && e.target.closest('td[data-edit]'); if (!td) { unlit(); return; } e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (lit !== td) { unlit(); lit = td; td.classList.add('drop'); } };
      body.ondragleave = function (e) { if (lit && !lit.contains(e.relatedTarget)) unlit(); };
      body.ondragend = function () { drag = null; unlit(); };
      body.ondrop = function (e) { var td = drag && e.target.closest && e.target.closest('td[data-edit]'), from = drag; drag = null; unlit(); if (td) { e.preventDefault(); moveShift(from, td.getAttribute('data-edit')); } };
      // picking several days: Shift+click from the day picked before, or drag across from an empty day
      body.onmousedown = function (e) {
        var td = e.target.closest && e.target.closest('td[data-edit]'); if (!td || e.button) return;
        var k = td.getAttribute('data-edit');
        if (e.shiftKey && sel) { e.preventDefault(); closeEditor(); selSet(sel.a, k); skipClick = true; var a = cellEl(sel.a); if (a) a.focus({ preventScroll: true }); return; }
        selSet(k); selDrag = td.hasAttribute('draggable') ? null : k;
      };
      body.onmouseover = function (e) {
        if (!selDrag || !(e.buttons & 1)) { selDrag = null; return; }
        var td = e.target.closest && e.target.closest('td[data-edit]'); if (!td) return;
        var k = td.getAttribute('data-edit'); if (k === sel.b) return;
        closeEditor(); selSet(selDrag, k); skipClick = k !== selDrag;
      };
      body.ondblclick = function (e) { var td = e.target.closest && e.target.closest('td[data-edit][draggable]'); if (td) { e.preventDefault(); cycleLen(td.getAttribute('data-edit')); } };
      selPaint();
    }
    checksPaint();
  }
  function onGrid(e, plan, chg, asked) {
    var m = e.target.closest('[data-gm]');
    if (m) {
      closeEditor();
      var v = m.getAttribute('data-gm');
      if (editing()) { try { localStorage.setItem('staff.rota.edit', v); } catch (x) { /* private mode */ } }
      if (v !== 'all') Y.overview.setPref(v);
      gridPaint(); return;
    }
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
      if (viewKind() !== 'week') { if (!leave()) return; s.month = shiftMonth(s.month, k); s.week = ''; load(); return; }
      var w = addDays(s.week, 7 * k);
      if (w < p.start_date || w > p.end_date) { if (!leave()) return; s.month = shiftMonth(s.month, k); s.week = w; load(); } else { closeEditor(); s.week = w; gridPaint(); }
      return;
    }
    if (!plan) return;
    var fl = e.target.closest('[data-fill]');
    if (fl && canEdit()) {   // a day's cover: who's free. From the rota as it's read, this goes into editing first
      if (!editing()) { if (!s.fresh) return; setMode('edit'); }
      if (editing()) fillOpen(fl.getAttribute('data-fill'));
      return;
    }
    if (e.target.closest('[data-short-all]')) { s.allShort = true; gridPaint(); return; }
    var rp = e.target.closest('[data-repeat]');
    if (rp && editing()) { repeatWeek(rp.getAttribute('data-repeat')); return; }
    var ce = e.target.closest('td[data-edit]');
    if (ce && editing()) {
      var ck = ce.getAttribute('data-edit'), ckk = ck.split('|');
      if (skipClick) { skipClick = false; return; }
      if (s.moving) { var from = s.moving; s.moving = null; if (from !== ck) moveShift(from, ck); else gridPaint(); return; }
      if (s.del) { if (setCell(ckk[0], ckk[1], [])) changed(ck); return; }
      openEditor(ce); return;
    }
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
  function coverForm(sh, onDay, whoId) {
    var d = s.data, p = d.period, g = group(), here = Y.storeName(g.store_id), esc = Y.esc, t = Y.today();
    var people = Y.state().employees.filter(function (e) { return e.active !== false && e.full_name && e.location !== here; });
    var places = {}; people.forEach(function (e) { (places[e.location || 'Other'] = places[e.location || 'Other'] || []).push(e); });
    // the usual shift here: the times used most on this rota
    var seen = {}, best = null; shiftsNow().forEach(function (x) { var k = hm5(x.start_time) + '|' + hm5(x.end_time) + '|' + (x.break_minutes || 0); seen[k] = (seen[k] || 0) + 1; if (!best || seen[k] > seen[best]) best = k; });
    var usual = (best || '11:00|19:00|30').split('|');
    var day = sh ? sh.shift_date : onDay && onDay >= p.start_date && onDay <= p.end_date ? onDay : (t >= p.start_date && t <= p.end_date ? t : s.week && s.week >= p.start_date && s.week <= p.end_date ? s.week : p.start_date);
    var who = sh ? person(sh.employee_id) : null;
    Y.dialog('<form method="dialog" class="formgrid"><h2>' + (sh ? esc(Y.first(who) + ' at ' + g.name) : 'Add cover at ' + esc(g.name)) + '</h2>' +
      (sh ? '<p class="muted small">' + esc(Y.name(who)) + (who && who.location ? ', based at ' + esc(who.location) : '') + '</p>'
        : '<label>Who<select name="who" required><option value="">Pick someone from another shop</option>' + Object.keys(places).sort().map(function (pl) {
          return '<optgroup label="' + esc(pl) + '">' + places[pl].sort(Y.byName).map(function (e) { return '<option value="' + esc(e.id) + '"' + (e.id === whoId ? ' selected' : '') + '>' + esc(Y.name(e)) + (e.job_title ? ' · ' + esc(e.job_title) : '') + '</option>'; }).join('') + '</optgroup>';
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
      // without the shift being changed (a saved one by its id, one still in the draft by who and when)
      var isSh = function (x) { return !!sh && (sh.id ? x.id === sh.id : x.employee_id === sh.employee_id && x.shift_date === sh.shift_date); };
      var rest = function (id, dt) { return shiftsNow().filter(function (x) { return !isSh(x) && !(x.employee_id === id && x.shift_date === dt); }).map(plain); };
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
