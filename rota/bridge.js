/* Connects the Rota Builder (builder.js) to the staff app around it.
 * The app page (js/tabs/rota.js) provides Y2K.rotaHost: the rota's team from the directory, its saved
 * shifts and setup, and save/publish calls. Nothing is kept in this browser's storage. */
(function () {
  'use strict';
  var host = window.parent && window.parent.Y2K && window.parent.Y2K.rotaHost;
  var ctx = null, loading = true, dirty = false;
  // hosted = this page is the rota's editing screen inside the Rota tab: the tab keeps the draft (with the people from
  // other shops), the one Save and Publish, and the undo; quiet = the tab is loading its draft in, nothing to send back
  var hosted = false, quiet = false, preCover = null, others = [];
  // messages show in the app, not inside the frame
  if (host) window.toast = function (msg, err) { host.toast(msg, err); };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function mins(t) { var p = String(t).split(':'); return +p[0] * 60 + +p[1]; }
  function hm(x) { return pad(Math.floor(x / 60)) + ':' + pad(x % 60); }
  function q4(x) { return Math.round(x * 4) / 4; }

  // "10-6", "9:30-17:30", "0930-1730", "10am-6pm", "9-5:30" -> {s, e} in minutes; a plain number -> hours
  function parseShift(str) {
    var t = String(str || '').toLowerCase().replace(/\(.*$/, '').replace(/[*?]/g, '').trim().replace(/[–—]/g, '-').replace(/\s+/g, '').replace(/\bto\b/g, '-');
    if (/^\d{1,2}(\.\d+)?h?$/.test(t)) return { len: +t.replace('h', '') };
    var m = /^(\d{1,2})(?:[:.]?(\d{2}))?(am|pm)?-(\d{1,2})(?:[:.]?(\d{2}))?(am|pm)?$/.exec(t);
    if (!m) return null;
    function to24(h, mi, ap) { h = +h; mi = +(mi || 0); if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; return h * 60 + mi; }
    var a = to24(m[1], m[2], m[3]), b = to24(m[4], m[5], m[6]);
    if (!m[6] && b <= a && b < 12 * 60) b += 12 * 60;
    if (a >= b || b > 24 * 60 - 1 || +(m[2] || 0) > 59 || +(m[5] || 0) > 59) return null;
    return { s: a, e: b };
  }
  // paid hours for a clock span, using the builder's unpaid-break rule
  function paidFor(span) {
    var brk = (timing && timing.brk) || 0, th = (timing && timing.thresh) || 0;
    var paid = span / 60;
    if (brk && paid - brk / 60 >= th) paid -= brk / 60;
    return q4(paid);
  }

  function setDirty(v) {
    dirty = v;
    var b = $('saveRota'); if (b) { b.disabled = !v; b.textContent = v ? 'Save rota' : 'Saved'; }
    if (host) host.dirty(v);
  }

  /* ---- setup: saved per rota in the staff app, never in this browser ---- */
  function setupOut() {
    var cfg = currentCfg();
    var idOf = {}; staff.forEach(function (p) { idOf[p.name] = p.id; });
    cfg.staff = staff.map(function (p) { return Object.assign({}, p); });
    // holidays and sick days booked in the Holiday tab are shown, not kept in the setup
    cfg.requests = requests.filter(function (r) { return !r.booked; }).map(function (r) { return Object.assign({}, r, { whoId: idOf[r.who] || null }); });
    cfg.coverShifts = coverShifts.map(function (c) { return Object.assign({}, c); });
    delete cfg.settings.store; delete cfg.settings.startDate; delete cfg.settings.weeks;
    // keep what the Planner saved for this rota
    var old = ctx.setup || {};
    if (old.planner) cfg.planner = old.planner;
    if (old.tool) cfg.tool = old.tool;
    return cfg;
  }
  window.saveState = function () {
    if (loading || !ctx || ctx.readonly || !host) return;
    host.saveSetup(setupOut());
  };
  window.loadState = function () { return false; };

  // Default settings for someone from the directory, before the manager changes them.
  function defaultsFor(m) {
    var ft = m.pattern === 'Full-time', pt = m.pattern === 'Part-time';
    return {
      id: m.id, name: m.name, role: m.manager ? 'Manager' : 'Sales Assistant',
      type: ft ? 'Full-time' : pt ? 'Part-time' : 'Zero-hours',
      min: ft ? 40 : pt ? 8 : 0, max: ft ? 40 : pt ? 24 : 40,
      minDays: ft ? 5 : pt ? 1 : 0, maxDays: 5, priority: false, avail: [1, 1, 1, 1, 1, 1, 1]
    };
  }
  var KEEP = ['role', 'type', 'min', 'max', 'minDays', 'maxDays', 'priority', 'avail'];
  function key(x) { return String(x || '').toLowerCase().replace(/[^a-z]/g, ''); }
  // Team = the directory's people for this rota. Saved settings are matched by id, or by name for an imported file.
  function mergeStaff(saved) {
    saved = saved || [];
    return ctx.members.map(function (m) {
      var s = saved.filter(function (x) { return x.id && x.id === m.id; })[0] ||
        saved.filter(function (x) { return !x.id && (key(x.name) === key(m.name) || key(x.name) === key(m.first)); })[0];
      var p = defaultsFor(m);
      if (s) KEEP.forEach(function (k) { if (s[k] !== undefined) p[k] = Array.isArray(s[k]) ? s[k].slice() : s[k]; });
      return p;
    });
  }
  function remapRequests(list) {
    var byId = {}, byKey = {};
    staff.forEach(function (p) { byId[p.id] = p.name; byKey[key(p.name)] = p.name; });
    ctx.members.forEach(function (m) { byKey[key(m.first)] = byKey[key(m.first)] || m.name; });
    return (list || []).map(function (r) {
      var who = (r.whoId && byId[r.whoId]) || byKey[key(r.who)];
      return who ? Object.assign({}, r, { who: who }) : null;
    }).filter(Boolean);
  }

  // Holidays (Holiday) and other leave or sick days (Unavailable) from Time off, as the Builder's own requests.
  function addBooked() {
    var nameOf = {}; staff.forEach(function (p) { nameOf[p.id] = p.name; });
    (ctx.timeOff || []).forEach(function (x) {
      var who = nameOf[x.employee_id]; if (!who) return;
      requests.push({ who: who, type: x.kind === 'sick' || (x.type && x.type !== 'holiday') ? 'Unavailable' : 'Holiday', date: x.start_date, end: x.end_date === x.start_date ? '' : x.end_date, booked: true });
    });
  }
  function weeksOf(p) { return Math.max(1, Math.min(6, Math.round((Date.parse(p.end_date) - Date.parse(p.start_date)) / 864e5 / 7 + 1 / 7))); }
  function showButtons(on) {
    ['regenerate', 'printBtn', 'csvBtn', 'xlsxBtn', 'undoBtn', 'delMode'].forEach(function (id) { var b = $(id); if (b) b.style.display = on ? '' : 'none'; });
  }

  // Put saved (or uploaded) shifts on the grid. Each keeps its own times.
  function loadShifts(list) {
    readTiming();
    var M = buildModel(), forced = planWeekendOff(M), ST = newState(), skipped = 0;
    seedAway(M, ST);
    var byId = {}; staff.forEach(function (p) { if (p.id) byId[p.id] = p; });
    (list || []).forEach(function (sh) {
      var p = byId[sh.employee_id]; if (!p) { skipped++; return; }
      var o = Math.round((parseISO(sh.shift_date) - M.settings.start) / 864e5);
      if (o < 0 || o >= M.settings.N || ST.assign[p.name].has(o)) { skipped++; return; }
      var a = mins(sh.start_time), b = mins(sh.end_time);
      var len = sh.break_minutes != null ? q4((b - a - sh.break_minutes) / 60) : paidFor(b - a);
      addAssign(ST, p.name, o, len);
      var sl = ST.assign[p.name].get(o);
      sl.tm = [hm(a), hm(b)];
      if (sh.note) sl.note = sh.note;
    });
    openSlots(M, ST);
    var W = buildWarnings(M, ST, forced);
    lastRota = { M: M, ST: ST, forced: forced, W: W };
    var del = hosted && delModeOn;
    undoStack = []; updateUndoBtn(); delModeOn = del; $('delMode').classList.toggle('on', del);
    renderResults(M, ST, forced, W);
    showButtons(true);
    return skipped;
  }

  // What the floor needs and nobody is down for, worked out from who is on right now. Build makes this list as it goes,
  // but a shift typed, dragged, added or removed by hand has to change it too, or a day keeps asking for cover it
  // already has. Each person on a day (the team, and cover from outside) takes the needed shift closest to theirs in
  // length; what's left over is open. A shift a little short of the length it fills (an 8h need met by 11 to 7 with
  // a break) still fills it.
  function openSlots(M, ST) {
    var s = M.settings; ST.unfilled = [];
    for (var o = 0; o < s.N; o++) {
      if (M.standDown.has(o)) continue;
      var c = cover[s.season][DAYFULL[o % 7]] || {}, left = [], on = [];
      LENGTHS.forEach(function (L) { for (var k = 0; k < (c[L] || 0); k++) left.push(L); });
      (M.pins[o] || []).forEach(function (pn) { if (!pn.internal) on.push(pn.hours); });
      staff.forEach(function (p) { var sl = ST.assign[p.name] && ST.assign[p.name].get(o); if (sl) on.push(sl.len); });
      on.sort(function (x, y) { return y - x; }).forEach(function (len) {
        var best = -1, gap = 1e9;
        left.forEach(function (L, i) { var g = Math.abs(L - len); if (g < gap) { gap = g; best = i; } });
        if (best >= 0) left.splice(best, 1);
      });
      left.forEach(function (L) { ST.unfilled.push(slotAt(o, L)); });
    }
    ST.unfilled.sort(function (a, b) { return a.o - b.o || b.len - a.len; });
  }

  // Everything the old results page showed under the grid, as plain data for the rota page: what to fix (with the
  // dated shifts that need someone), every warning, the staff summary and the budget by week
  function reportOut() {
    var L = lastRota, M = L.M, ST = L.ST, s = M.settings, r1 = function (x) { return Math.round(x * 10) / 10; };
    var recs = buildRecommendations(M, ST, L.forced, L.W).map(function (r) {
      return { sev: r.sev, title: String(r.title).replace(/ — /g, ': '),
        detail: String(r.detail || '').replace(" Type who's covering each one below — they drop straight onto the rota.", '').replace('Use Cover shifts for one-off help', 'Use Add cover for one-off help').replace(/ — /g, ', ').replace('Tick “Guarantee everyone a weekend off” and rebuild', 'Tick “Guarantee everyone a weekend off” in Setup and build again').replace(/ Use the ★ star to protect who's filled first\./, ' Tick Priority by a name in Setup to fill them first.').replace(/, or ★-star anyone you want protected first\./, ', or tick Priority in Setup for anyone you want filled first.'),
        fills: (r.fills || []).map(function (f) { return { date: iso(addDays(s.start, f.o)), len: f.len }; }) };
    });
    var people = staff.map(function (p) {
      var tot = 0, totDays = 0, underMin = false, underDays = false;
      for (var w = 0; w < s.weeks; w++) {
        var wk = ST.wkHours[p.name][w] || 0, dw = ST.wkDays[p.name][w] || 0; tot += wk; totDays += dw;
        if (isContracted(p) && wk + holWeekHrs(p, w, M) < p.min - 0.1) underMin = true;
        if (isContracted(p) && dw < (p.minDays || 0) && holsInWeek(p.name, w, M.holiday) === 0) underDays = true;
      }
      var hol = holPeriodHrs(p, M), run = longestRun(p.name, ST, s.N);
      return { id: p.id, name: p.name, role: p.role, type: p.type, min: p.min, max: p.max, minDays: p.minDays, maxDays: p.maxDays, worked: r1(tot), holiday: hol, paid: r1(tot + hol),
        days: r1(totDays / s.weeks), weekend: ST.weekend[p.name], weekendOff: fullWeekendOff(p, ST, M), run: run, underMin: underMin, underDays: underDays, runOver: run > s.maxConsec };
    });
    var budget = [];
    for (var w = 0; w < s.weeks; w++) {
      var req = 0, sched = 0, cov = 0;
      for (var di = 0; di < 7; di++) {
        var o = w * 7 + di, c = cover[s.season][DAYFULL[di]] || {};
        if (!M.standDown.has(o)) req += LENGTHS.reduce(function (a, len) { return a + len * (c[len] || 0); }, 0);
        (M.pins[o] || []).forEach(function (pn) { if (!pn.internal) cov += pn.hours; });
      }
      staff.forEach(function (p) { sched += ST.wkHours[p.name][w] || 0; });
      Object.keys(M.away || {}).forEach(function (nm) { M.away[nm].forEach(function (a, o2) { if (Math.floor(o2 / 7) === w) sched -= a.hours; }); });
      budget.push({ week: w + 1, from: iso(addDays(s.start, w * 7)), required: r1(req), scheduled: r1(sched), cover: r1(cov), budget: s.budget || 0, over: !!s.budget && sched + cov > s.budget });
    }
    return { checks: checksOut(L.W), recs: recs, people: people, budget: budget, open: ST.unfilled.length, weeks: s.weeks, maxRun: s.maxConsec };
  }

  // Shifts to save, with the times shown on the grid.
  function collect() {
    var M = lastRota.M, ST = lastRota.ST, out = [], ext = 0;
    for (var o = 0; o < M.settings.N; o++) {
      var map = dayTimes(DAYFULL[o % 7], workedOn(M, ST, o));
      staff.forEach(function (p) {
        var sl = ST.assign[p.name] && ST.assign[p.name].get(o); if (!sl || !p.id) return;
        var tm = sl.tm || map[p.name]; if (!tm || !tm[0]) return;
        var a = mins(tm[0]), b = mins(tm[1]); if (b <= a) return;
        var brk = Math.max(0, Math.round(b - a - sl.len * 60));
        out.push({ employee_id: p.id, shift_date: iso(addDays(M.settings.start, o)), start_time: tm[0], end_time: tm[1], break_minutes: brk || null, note: sl.note || null });
      });
      (M.pins[o] || []).forEach(function (pin) { if (!pin.internal) ext++; });
    }
    return { shifts: out, external: ext, start: iso(M.settings.start), end: iso(addDays(M.settings.start, M.settings.N - 1)) };
  }

  function save() {
    if (!lastRota || !host) return false;
    var c = collect(), b = $('saveRota');
    b.disabled = true; b.textContent = 'Saving…';
    host.save({ start_date: c.start, end_date: c.end, shifts: c.shifts, setup: setupOut() }).then(function () {
      setDirty(false);
      toast(c.shifts.length + ' shifts saved' + (c.external ? '. ' + c.external + ' cover shift' + (c.external === 1 ? '' : 's') + ' for people outside this rota stay in the setup only' : ''));
    }).catch(function (e) { setDirty(true); toast(e.message || 'Couldn’t save', true); });
    return true;
  }

  // Click (or double-click) an empty day: type "10-6", "9:30-17:30" or just hours ("8"). The same box changes the
  // times of a shift that's already there (click the shift, then type or press Enter), fills the rest of that
  // person's week in one go, and "h" opens Add time off for the day.
  function typeShift(person, o, retime, seedText) {
    if (!lastRota || document.body.classList.contains('readonly')) return;
    var old = document.querySelector('.typein'); if (old) old.remove();
    var td = document.querySelector('#results td.cell[data-person="' + CSS.escape(person) + '"][data-o="' + o + '"]'); if (!td) return;
    var cur = lastRota.ST.assign[person] && lastRota.ST.assign[person].get(o);
    if (cur && !retime) return;
    var r = td.getBoundingClientRect(), box = document.createElement('div');
    box.className = 'typein';
    box.innerHTML = '<div><input placeholder="10-6 or 8" aria-label="Shift for ' + person.replace(/"/g, '') + '"><small>Enter to ' + (cur ? 'change' : 'add') + ' · Esc to close' + (hosted && !cur ? ' · h for time off' : '') + '</small>' +
      (hosted && !cur ? '<span class="tf"><button type="button" data-days="5" title="Puts this shift on every weekday that week they are free">Same Mon to Fri</button><button type="button" data-days="7" title="Puts this shift on every day that week they are free">Whole week</button></span>' : '') + '</div>';
    box.style.left = Math.max(4, Math.min(window.scrollX + r.left, window.scrollX + document.documentElement.clientWidth - 250)) + 'px';
    box.style.top = (window.scrollY + r.bottom + 4) + 'px';
    document.body.appendChild(box);
    var inp = box.querySelector('input');
    if (seedText) inp.value = seedText;
    else if (cur) { var t0 = cur.tm || dayTimes(DAYFULL[o % 7], workedOn(lastRota.M, lastRota.ST, o))[person]; if (t0 && t0[0]) inp.value = t0[0] + '-' + t0[1]; }
    inp.focus(); if (cur && !seedText) inp.select();
    function close() { box.remove(); }
    function put(ST, who, at, v) {
      if (v.len) addAssign(ST, who, at, q4(v.len));
      else { addAssign(ST, who, at, paidFor(v.e - v.s)); ST.assign[who].get(at).tm = [hm(v.s), hm(v.e)]; }
    }
    function commit(span) {
      var txt = inp.value.trim().toLowerCase(), M = lastRota.M, ST = lastRota.ST;
      if (hosted && !cur && /^(h|hol|holiday|off)$/.test(txt)) {
        var pp = staff.filter(function (x) { return x.name === person; })[0];
        close(); if (pp && pp.id) host.timeOff(pp.id, iso(addDays(M.settings.start, o))); return;
      }
      var v = parseShift(inp.value); if (!v) { toast('Type a shift like 10-6, 9:30-17:30 or 8', true); return; }
      if (cur) {
        snapshot(); removeAssign(ST, person, o); put(ST, person, o, v);
        close(); refreshResults(); toast(person + ': shift changed'); return;
      }
      var list = [o];
      if (span) { list = []; var w0 = Math.floor(o / 7) * 7; for (var i = 0; i < span; i++) list.push(w0 + i); }
      var ok = list.filter(function (x) { return x < M.settings.N && !ST.assign[person].has(x) && !placementError(person, x, M); });
      if (!ok.length) { toast(span ? person + ' has no free days left that week' : placementError(person, o, M) || 'Already has a shift that day', true); return; }
      snapshot();
      ok.forEach(function (x) { put(ST, person, x, v); });
      close(); refreshResults(); toast(person + ': ' + (ok.length === 1 ? 'shift added' : ok.length + ' shifts added'));
    }
    inp.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Escape') return close();
      if (e.key === 'Enter') commit(0);
    });
    box.addEventListener('mousedown', function (e) { if (e.target.closest('button')) e.preventDefault(); });   // the box keeps the typing
    box.addEventListener('click', function (e) { var b = e.target.closest('button[data-days]'); if (b) commit(+b.getAttribute('data-days')); });
    inp.addEventListener('blur', function () { setTimeout(close, 150); });
  }

  // The builder's warnings as plain rows for the rota page: who (or which day), what, and how much
  function checksOut(W) {
    return (W || []).map(function (w) {
      var parts = String(w[2]).split(' — '), p = staff.filter(function (x) { return x.name === parts[0]; })[0];
      return { level: w[0], title: w[1], who: p ? p.name : '', id: p ? p.id : null, when: p ? (parts[1] || '').replace(/^Wk of 0?/, 'week of ') : w[2], text: String(w[3]).replace(/(\d+) day\(s\)/g, function (m, n) { return n + (n === '1' ? ' day' : ' days'); }) };
    });
  }

  function setExtra(extra) {
    var nameOf = {}; staff.forEach(function (p) { nameOf[p.id] = p.name; });
    rotaClosed = (extra && extra.closed) || [];
    others = (extra && extra.others) || [];
    rotaCover = ((extra && extra.cover) || []).map(function (c) { return { who: c.who, date: c.date, hours: c.hours, wholeDay: false, tm: c.tm, id: c.id || null }; });
    rotaAway = ((extra && extra.away) || []).map(function (a) { return { who: nameOf[a.employee_id], date: a.date, hours: a.hours, label: a.label, tm: a.tm }; }).filter(function (a) { return a.who; });
  }

  window.Y2KB = {
    rendered: function () {
      if (hosted) {
        // whatever was built, dragged, typed or deleted here goes into the rota page's draft
        if (!loading && !quiet && lastRota) {
          var c = collect(), was = preCover;
          host.changed(c.shifts, was && was !== JSON.stringify(coverShifts) ? was : null, c.start, c.end);
          setDirty(host.isDirty());
        }
        preCover = null; updateUndoBtn();
      } else if (!loading) setDirty(true);
      if (host) host.resize();
    },
    typeShift: typeShift,
    openSlots: openSlots,
    save: save,
    hosted: false,
    // the people from other shops on this rota (their shifts here, and where else they are), for the rows under the team
    others: function () { return others; },
    // a name typed under "who's covering?" that isn't on this shop's team: the rota page puts them on as real cover
    coverFor: function (o, who) { host.coverByName(iso(addDays(lastRota.M.settings.start, o)), who); },
    // the rota page's draft changed from its side (who's free, cover, an upload, undo): show it here
    load: function (shifts, extra, isDirty, coverList) {
      quiet = true;
      try {
        if (coverList) { coverShifts = coverList; renderCoverShifts(); }
        setExtra(extra); loadShifts(shifts);
        var r = $('results'); if (r) r.classList.toggle('delmode', delModeOn);
      } finally { quiet = false; }
      if (coverList) window.saveState();
      setDirty(!!isDirty); updateUndoBtn(); host.resize();
    },
    saved: function () { setDirty(false); },
    afterImport: function () { staff = mergeStaff(staff); requests = remapRequests(requests); },
    /* For the rota page, which keeps the rota itself and uses this page as the engine behind it. */
    // Build the rota from the setup (again = another way to fill it): the shifts with their times, and the checks
    // extra = what the rota page knows and the setup doesn't: cover (people from other shops already on this rota,
    // who count toward the day) and away (this team's days at another shop, which Build leaves free)
    build: function (again, extra) {
      if (!staff.length) return { error: 'Nobody is based at this shop yet, so there is no one to build for. People from other shops are put on by hand.' };
      setExtra(extra); readTiming();
      var M = buildModel(), forced = planWeekendOff(M), ST = again ? solveBest(M, forced, Date.now() >>> 0) : solve(M, forced), W = buildWarnings(M, ST, forced);
      lastRota = { M: M, ST: ST, forced: forced, W: W };
      undoStack = []; updateUndoBtn();
      renderResults(M, ST, forced, W);
      return { shifts: collect().shifts, checks: checksOut(W), open: ST.unfilled.length, report: reportOut() };
    },
    // The checks for shifts as they stand now (typed or moved by hand on the rota page)
    check: function (shifts, extra) { setExtra(extra); loadShifts(shifts); return checksOut(lastRota.W); },
    report: function (shifts, extra) { setExtra(extra); loadShifts(shifts); return reportOut(); },
    exportAs: function (kind, shifts, extra) {
      setExtra(extra); loadShifts(shifts);
      // Excel and CSV come back as a file for the rota page to hand over: a download started from inside this
      // hidden frame, a moment after the click, is one some browsers (Safari, iPhone, iPad) quietly refuse
      if (kind === 'xlsx' || kind === 'csv') {
        var got = null; fileSink = function (f) { got = f; };
        try { $(kind + 'Btn').onclick(); } finally { fileSink = null; }
        return got;
      }
      else { document.body.classList.add('printing'); window.print(); setTimeout(function () { document.body.classList.remove('printing'); }, 500); }
    }
  };

  function init() {
    if (!host) { document.body.innerHTML = '<p style="padding:20px">Open this from the Rota tab.</p>'; return; }
    ctx = host.context();
    seed();
    if (ctx.setup) applyConfig(JSON.parse(JSON.stringify(ctx.setup)));
    // The day's times come from the shop's opening hours in the directory until someone sets their own here. A setup
    // that still holds the builder's starting 09:00 to 17:30 on every day was never set, so it counts as not set
    // (that is how rotas for a shop that opens at 11 were being built from 08:45).
    var so = ctx.setup && ctx.setup.ops;
    var untouched = !so || DAYFULL.every(function (d) { return so[d] && so[d].open === '09:00' && so[d].close === '17:30'; });
    if (ctx.opening && untouched) {
      var KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
      DAYFULL.forEach(function (d, i) { var m = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(ctx.opening[KEYS[i]] || ''); if (m) { ops[d] = Object.assign({ closers: 1, early: '', earlyWho: 'None' }, ops[d], { open: m[1], close: m[2] }); } });
    }
    staff = mergeStaff(ctx.setup && ctx.setup.staff);
    requests = remapRequests(ctx.setup && ctx.setup.requests);
    addBooked();
    coverShifts = (ctx.setup && ctx.setup.coverShifts) || [];
    $('store').value = ctx.group.name;
    $('startDate').value = ctx.period.start_date;
    $('weeks').value = weeksOf(ctx.period);
    if (ctx.readonly) document.body.classList.add('readonly');
    // the rota page sets the shop and the dates
    ['store', 'startDate', 'weeks'].forEach(function (id) { var el = $(id).closest('.param'); if (el) el.classList.add('fixed'); });
    if (ctx.panel) document.body.classList.add('panel');
    else if (!ctx.readonly) { hosted = window.Y2KB.hosted = true; document.body.classList.add('hosted'); hostedInit(); }
    renderAll();
    $('addStaff').style.display = 'none';
    if (ctx.extra) setExtra(ctx.extra);
    loadShifts(ctx.shifts);
    if (!ctx.shifts.length) {
      var n = document.createElement('div'); n.className = 'emptynote';
      n.textContent = ctx.readonly ? 'Nothing on this rota yet. Press Edit rota to build it.'
        : hosted ? 'Nothing on this rota yet. Check the team and what each day needs in the setup above, then press Build rota. Or click any day below and type a shift, or use Upload a file under More.'
        : 'Nothing saved for these weeks yet. Open “Set up and build”, check the team and what each day needs, then press Build rota. Or use Upload above.';
      $('results').prepend(n);
    }
    $('setup').open = !!ctx.panel || (!ctx.readonly && !ctx.shifts.length && !(ctx.setup && ctx.setup.settings));
    $('saveRota').onclick = save;
    $('results').addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a.plink');
      if (a) { e.preventDefault(); host.showPerson(a.getAttribute('data-pid')); }
    });
    $('setup').addEventListener('toggle', function () { host.resize(); });
    loading = false; setDirty(hosted ? host.isDirty() : false); updateUndoBtn(); host.resize();
  }

  /* What changes when this page is the editing screen of the Rota tab */
  function hostedInit() {
    // one undo, kept by the rota page, so it also reverses a build, a repeat, cover from another shop or an upload
    window.updateUndoBtn = function () { var b = $('undoBtn'); if (b) b.disabled = !host.canUndo(); };
    $('undoBtn').onclick = function () { host.undo(); };
    var snap0 = window.snapshot;
    window.snapshot = function () { preCover = JSON.stringify(coverShifts); snap0(); };
    function unpick() { picked = null; Array.prototype.forEach.call(document.querySelectorAll('#results td.picked'), function (x) { x.classList.remove('picked'); }); }
    document.addEventListener('keydown', function (e) {
      var t = e.target, typing = t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'z') { if (typing) return; e.preventDefault(); e.stopPropagation(); host.undo(); return; }
      if (typing || e.ctrlKey || e.metaKey || e.altKey || !picked || !lastRota) return;
      // a shift that's been clicked: type its new times, or Delete takes it off
      var p = picked;
      if (e.key === 'Escape') { unpick(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); unpick(); deleteShift(p.person, p.o, false); return; }
      if (e.key === 'Enter' || /^[0-9]$/.test(e.key)) { e.preventDefault(); unpick(); typeShift(p.person, p.o, true, e.key === 'Enter' ? '' : e.key); }
    }, true);
    $('results').addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[data-whofree]');
      if (t) { host.whoFree(t.getAttribute('data-whofree')); return; }
      t = e.target.closest('[data-more-fills]');
      if (t) { window.Y2KB.allFills = true; Array.prototype.forEach.call(document.querySelectorAll('#results .fillrow.hid'), function (x) { x.classList.remove('hid'); }); t.parentElement.remove(); host.resize(); return; }
      t = e.target.closest('[data-repeat-week]');
      if (t) { host.repeatWeek(t.getAttribute('data-repeat-week')); return; }
      t = e.target.closest('td[data-other]');
      if (t && !e.target.closest('a.plink')) host.coverOpen(t.getAttribute('data-other'), t.getAttribute('data-date'), delModeOn);
    });
  }
  init();
})();
