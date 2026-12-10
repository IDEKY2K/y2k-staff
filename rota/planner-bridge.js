/* Connects the Rota Planner (planner.js) to the staff app around it, like bridge.js does for the Builder.
 * Shifts with times save as rota shifts. Days with no times (H, a plain "8", a note) save with the rota's
 * setup so they come back next time. Checks and the break setting save with the setup too. */
(function () {
  'use strict';
  var host = window.parent && window.parent.Y2K && window.parent.Y2K.rotaHost;
  var ctx = null, loading = true, orig = {}, booked = {};
  // messages show in the app, not inside the frame
  if (host) window.toast = function (msg) { host.toast(msg); };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hm(x) { return pad(Math.floor(x / 60)) + ':' + pad(x % 60); }
  function mins(t) { var p = String(t).split(':'); return +p[0] * 60 + +p[1]; }
  function weeksOf(p) { return Math.max(1, Math.min(6, Math.round((Date.parse(p.end_date) - Date.parse(p.start_date)) / 864e5 / 7 + 1 / 7))); }
  function dateAt(o) { return iso(addDays(parseISO(S.start), o)); }

  function setDirty(v) {
    var b = $('saveRota'); if (b) { b.disabled = !v; b.textContent = v ? 'Save rota' : 'Saved'; }
    if (host) host.dirty(v);
  }

  // A cell's clock times, or null. "1-9" with no am/pm means 13:00 to 21:00 (nobody starts at 1am).
  function times(v) {
    var sh = parseShift(v); if (!sh) return null;
    var a = sh.start, b = sh.end;
    if (a < 6 * 60 && b + 12 * 60 <= 24 * 60 && !/am/i.test(v)) { a += 12 * 60; b += 12 * 60; }
    if (b > 24 * 60 - 1) return null;
    return { a: a, b: b };
  }

  function plannerOut(extra) {
    return { checks: JSON.parse(JSON.stringify(S.checks)), brk: S.brk, extra: extra };
  }
  // Untimed days from other months stay as they were; this rota's dates are replaced.
  function mergedExtra(start, end, mine) {
    var keepFrom = iso(addDays(new Date(), -400));
    var old = (ctx.setup && ctx.setup.planner && ctx.setup.planner.extra) || [];
    return old.filter(function (x) { return (x.d < start || x.d > end) && x.d >= keepFrom; }).concat(mine);
  }

  function collect() {
    var out = [], extra = [], n = N(), end = dateAt(n - 1);
    S.staff.forEach(function (p) {
      if (!p.id) return;
      for (var o = 0; o < n; o++) {
        var v = (p.shifts[o] || '').trim(); if (!v) continue;
        var d = dateAt(o), t = times(v), was = orig[p.id + '|' + d];
        if (booked[p.id + '|' + d] === v) continue;   // from the Holiday tab, not part of the rota
        if (!t) { extra.push({ e: p.id, d: d, t: v.slice(0, 40) }); continue; }
        var span = t.b - t.a, keep = was && was.text === v;
        var brk = keep && was.brk != null ? was.brk : breakMins(span / 60, S.brk || 0);
        out.push({ employee_id: p.id, shift_date: d, start_time: hm(t.a), end_time: hm(t.b), break_minutes: brk || null, note: keep ? was.note || null : null });
      }
    });
    return { shifts: out, extra: extra, start: S.start, end: end };
  }

  function save() {
    if (!host) return false;
    var c = collect(), b = $('saveRota');
    var setup = Object.assign({}, ctx.setup || {}, { planner: plannerOut(mergedExtra(c.start, c.end, c.extra)) });
    b.disabled = true; b.textContent = 'Saving…';
    host.save({ start_date: c.start, end_date: c.end, shifts: c.shifts, setup: setup }).then(function () {
      ctx.setup = setup; remember(c.shifts);
      setDirty(false);
      toast(c.shifts.length + ' shifts saved' + (c.extra.length ? ', plus ' + c.extra.length + ' day' + (c.extra.length === 1 ? '' : 's') + ' with no times' : ''));
    }).catch(function (e) { setDirty(true); toast(e.message || 'Couldn’t save'); });
    return true;
  }

  // What each saved shift looked like, so an untouched cell keeps its own break and note.
  function remember(list) {
    orig = {};
    (list || []).forEach(function (sh) {
      var a = String(sh.start_time).slice(0, 5), b = String(sh.end_time).slice(0, 5);
      orig[sh.employee_id + '|' + sh.shift_date] = { text: a + '-' + b, brk: sh.break_minutes, note: sh.note };
    });
  }

  // Fill the grid: timed shifts, then untimed days (holiday etc.) for these dates.
  function fill(shifts, extra) {
    resize();
    var row = {}; S.staff.forEach(function (p) { p.shifts = Array(N()).fill(''); if (p.id) row[p.id] = p; });
    var start = parseISO(S.start), skipped = 0;
    function off(d) { return Math.round((parseISO(d) - start) / 864e5); }
    (shifts || []).forEach(function (sh) {
      var p = row[sh.employee_id], o = off(sh.shift_date);
      if (!p || o < 0 || o >= N()) { skipped++; return; }
      p.shifts[o] = String(sh.start_time).slice(0, 5) + '-' + String(sh.end_time).slice(0, 5);
    });
    (extra || []).forEach(function (x) {
      var p = row[x.e], o = off(x.d);
      if (p && o >= 0 && o < N() && !p.shifts[o]) p.shifts[o] = x.t;
    });
    return skipped;
  }

  // Holidays, other leave and sick days from Time off show in empty cells as H / Leave / Sick.
  function markBooked() {
    booked = {};
    var row = {}; S.staff.forEach(function (p) { if (p.id) row[p.id] = p; });
    var start = parseISO(S.start);
    (ctx.timeOff || []).forEach(function (x) {
      var p = row[x.employee_id]; if (!p) return;
      for (var d = parseISO(x.start_date); d <= parseISO(x.end_date); d = addDays(d, 1)) {
        var o = Math.round((d - start) / 864e5), k = p.id + '|' + iso(d), v = x.kind === 'sick' ? 'Sick' : !x.type || x.type === 'holiday' ? 'H' : 'Leave';
        if (o >= 0 && o < N() && !p.shifts[o]) { p.shifts[o] = v; booked[k] = v; }
      }
    });
  }

  window.Y2KP = {
    save: save,
    changed: function () { if (!loading) setDirty(true); if (host) host.resize(); },
    // from an upload on the app page
    importShifts: function (d) {
      loading = true;
      S.start = d.start; S.weeks = d.weeks;
      var hol = (d.holidays || []).map(function (h) { return { e: h.employee_id, d: h.date, t: 'H' }; });
      var skipped = fill(d.shifts, hol);
      orig = {}; remember(d.shifts);
      syncControls(); buildGrid();
      loading = false; setDirty(true);
      toast(d.shifts.length - skipped + ' shifts loaded. Check them, then press Save');
    }
  };

  function init() {
    if (!host) { document.body.innerHTML = '<p style="padding:20px">Open this from the Rota tab.</p>'; return; }
    ctx = host.context();
    var pl = (ctx.setup && ctx.setup.planner) || {};
    var dc = defChecks();
    S = {
      start: ctx.period.start_date, weeks: weeksOf(ctx.period),
      brk: pl.brk != null ? pl.brk : 30, brkV2: true,
      checks: Object.assign(dc, pl.checks || {}),
      staff: ctx.members.map(function (m) { return { id: m.id, name: m.name, shifts: [] }; })
    };
    fill(ctx.shifts, pl.extra);
    markBooked();
    remember(ctx.shifts);
    if (ctx.readonly) document.body.classList.add('readonly');
    syncControls(); buildGrid();
    var empty = !ctx.shifts.length && !S.staff.some(function (p) { return p.shifts.some(Boolean); });
    if (empty) {
      var n = document.createElement('div'); n.className = 'emptynote';
      n.textContent = ctx.readonly ? 'Nothing on this rota yet. Press Edit rota to fill it in.'
        : 'Nothing saved for these weeks yet. Type each person’s shifts in the grid (like 9-5 or 10:30-19:00), then press Save. Or use Upload above.';
      $('grid').parentNode.insertBefore(n, $('grid'));
    }
    if (!S.staff.length) toast('Nobody is on this rota yet. Add people to it in the directory.');
    $('saveRota').onclick = save;
    $('grid').addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a.plink');
      if (a) { e.preventDefault(); host.showPerson(a.getAttribute('data-pid')); }
    });
    loading = false; setDirty(false); host.resize();
  }
  init();
})();
