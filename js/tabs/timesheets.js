/* Timesheets tab (managers for their rotas, HR and admin for all): one rota, one week (Monday to Sunday).
 * Each person gets one number a day, the hours worked (clocked time minus the rota's break), with lateness
 * marked. Above the table, a short list of what to check first (missed clock-outs, clock-ins away from the
 * shop or with no location, rota days with no clock-in), each with the fix. Then sign the week off; payroll
 * adds up signed weeks. Click any day for its times, to add a missing one or cross one out (always with a
 * reason, logged). A fix after signing reopens that person's week. Download gives the week as Excel. */
(function () {
  'use strict';
  var Y = window.Y2K, esc = Y.esc;
  var s = { group: '', week: '', data: null };
  var view;

  function monday(str) { return Y.addDays(str, -((Y.dow(str) + 6) % 7)); }
  function hrs(min) { return Math.round((min || 0) / 6) / 10; }
  function groups() {
    var me = Y.me(), all = Y.state().groups || [];
    return Y.rank() >= 2 ? all : all.filter(function (g) { return (me.manage || []).indexOf(g.id) >= 0; });
  }
  function person(id) { return Y.state().byId[id]; }
  // Timesheets are a pay record, so they use full names, not preferred names (Sameer, 15 Dec).
  function pname(id) { var p = person(id); return p ? p.full_name || Y.name(p) : 'Someone'; }
  function byFull(a, b) { return pname(a.employee_id).localeCompare(pname(b.employee_id), 'en-GB'); }
  function dayName(str) { return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][Y.dow(str)]; }
  function nice(str) { var d = Y.d0(str); return d.getUTCDate() + ' ' + Y.MONTHS[d.getUTCMonth()]; }

  function render(el) {
    view = el;
    var q = Y.hashQuery(), gs = groups();
    // Anyone with more than one rota lands on All timesheets; a rota and week in the address opens that one.
    if (gs.length > 1 && !q.group) { renderAll(q); return; }
    if (q.group && gs.some(function (g) { return g.id === q.group; })) s.group = q.group;
    if (!gs.some(function (g) { return g.id === s.group; })) s.group = gs.length ? gs[0].id : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.week || '') && Y.dow(q.week) === 1) s.week = q.week;
    if (!s.week) s.week = Y.addDays(monday(Y.today()), -7);
    if (!s.group) { view.innerHTML = '<div class="empty-note">You don’t look after a rota with hours yet, so there are no timesheets to sign.</div>'; return; }
    view.innerHTML = '<div class="bar rota-bar ts-bar">' + (gs.length > 1 ? '<a class="btn small ghost" href="#timesheets" >‹ All timesheets</a>' : '') + '<select id="ts-group" aria-label="Rota">' + gs.map(function (g) {
      return '<option value="' + esc(g.id) + '"' + (g.id === s.group ? ' selected' : '') + '>' + esc(g.name) + '</option>';
    }).join('') + '</select><div class="monthnav"><button class="btn small ghost" type="button" data-nav="-1" aria-label="Week before">‹</button><b id="ts-week"></b>' +
      '<button class="btn small ghost" type="button" data-nav="1" aria-label="Week after">›</button></div><span class="grow"></span>' +
      '<button class="btn small" type="button" data-x="xlsx">Download</button></div><div id="ts-body"></div>';
    view.querySelector('#ts-group').onchange = function (e) { s.group = e.target.value; load(); };
    view.querySelector('.ts-bar').onclick = function (e) {
      var n = e.target.closest('[data-nav]');
      if (n) { var w = Y.addDays(s.week, 7 * +n.getAttribute('data-nav')); if (w <= monday(Y.today())) { s.week = w; load(); } return; }
      if (e.target.closest('[data-x="xlsx"]')) download();
    };
    view.querySelector('#ts-body').onclick = onBody;
    load();
  }
  function load() {
    var h = '#timesheets?group=' + s.group + '&week=' + s.week;
    if (location.hash !== h) history.replaceState(null, '', h);
    view.querySelector('#ts-week').textContent = 'Week of ' + nice(s.week);
    view.querySelector('[data-nav="1"]').disabled = Y.addDays(s.week, 7) > monday(Y.today());
    var body = view.querySelector('#ts-body'), want = s.group + s.week;
    body.innerHTML = '<div class="loading">Loading…</div>';
    Y.api('ts_get', { group_id: s.group, week_start: s.week }).then(function (r) {
      if (want !== s.group + s.week) return;
      s.data = r; paint();
    }).catch(function (e) { body.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; });
  }

  /* ---------- the page ---------- */
  function cell(x, t) {
    var flags = x.flags.map(function (f) { return f.kind; });
    if (x.off) return { t: x.off === 'sick' ? 'Sick' : Y.leave(x.off).label.split(' ')[0], cls: x.off === 'sick' ? 'sick' : 'off' };
    if (flags.indexOf('no_out') >= 0 || flags.indexOf('no_in') >= 0) return { t: '?', cls: 'q', title: flags.indexOf('no_out') >= 0 ? 'No clock-out' : 'No clock-in' };
    if (x.open) return { t: 'in', cls: 'open', title: 'Clocked in now' };
    if (x.worked_min) return { t: String(hrs(x.worked_min)), cls: (x.late_min ? 'late' : '') + (flags.indexOf('away') >= 0 || flags.indexOf('noloc') >= 0 ? ' away' : ''), title: x.late_min ? x.late_min + ' min late' : '' };
    if (flags.indexOf('missing') >= 0) return { t: String(hrs(x.rota_min)), cls: 'miss', title: 'On the rota' + (x.shifts && x.shifts.length ? ' ' + x.shifts.map(function (z) { return z.start + ' to ' + z.end; }).join(', ') : '') + ', no clock-in' };
    if (x.rota_min && x.date >= t) return { t: String(hrs(x.rota_min)), cls: 'plan', title: 'On the rota' };
    return { t: '–', cls: 'none' };
  }
  function paint() {
    var d = s.data, t = Y.today(), rows = d.rows.slice().sort(byFull);
    var dates = []; for (var i = 0; i < 7; i++) dates.push(Y.addDays(d.week_start, i));
    var rota = 0, worked = 0, late = 0;
    rows.forEach(function (r) { rota += r.rota_min; worked += r.worked_min; late += r.late_days; });
    var mine = rows.filter(function (r) { return r.manageable; });
    var signed = mine.length && mine.every(function (r) { return r.status === 'signed_off'; });
    var checks = d.checks.filter(function (c) { return !(signed && c.kind === 'away'); });
    var html = '<div class="ts-head"><div><h1>' + esc(d.group.name) + ' timesheet</h1><p class="muted">Week of ' + esc(nice(d.week_start) + ' to ' + nice(d.week_end)) + '</p></div>' +
      (signed ? '<span class="chip ok">Signed off</span>' : '') + '</div>' +
      '<div class="tiles ts-tiles">' + tile(hrs(rota), 'hours on the rota') + tile(hrs(worked), 'hours worked') + tile(late, late === 1 ? 'late arrival' : 'late arrivals', late ? 'warn' : '') + '</div>';
    // people with nothing that week (not on the rota, no hours, no time off) fold into one line
    var quiet = rows.filter(function (r) { return !r.rota_min && !r.worked_min && !r.days.some(function (x) { return x.off || x.flags.length || x.open; }); });
    var shown = rows.filter(function (r) { return quiet.indexOf(r) < 0; });
    html += '<section class="card ts-table"><div class="scroll"><table class="grid ts"><thead><tr><th class="nm">Name</th>' + dates.map(function (x) {
      return '<th class="' + (x === t ? 'now' : '') + (Y.dow(x) % 6 === 0 ? ' we' : '') + '">' + Y.DAY3[Y.dow(x)] + '<small>' + +x.slice(8) + '</small></th>';
    }).join('') + '<th class="r">Hours</th></tr></thead><tbody>' +
      shown.map(function (r) {
        var p = person(r.employee_id);
        return '<tr><td class="nm"><button class="link" type="button" data-person="' + esc(r.employee_id) + '">' + esc(pname(r.employee_id)) + '</button>' +
          (r.status === 'signed_off' ? ' <span class="tick" title="Signed off by ' + esc(r.signed_by || '') + '">✓</span>' : '') + (!r.manageable ? ' <span class="muted small">someone else signs</span>' : '') + '</td>' +
          r.days.map(function (x) {
            var c = cell(x, t);
            return '<td class="tsd ' + c.cls + (Y.dow(x.date) % 6 === 0 ? ' we' : '') + '"><button type="button" data-day="' + esc(r.employee_id) + '|' + x.date + '"' + (c.title ? ' title="' + esc(c.title) + '"' : '') + '>' + esc(c.t) + '</button></td>';
          }).join('') +
          '<td class="r tot"><b>' + hrs(r.worked_min) + '</b><small>of ' + hrs(r.rota_min) + '</small></td></tr>';
      }).join('') + '</tbody></table></div>' +
      (quiet.length ? '<p class="muted small quiet">Not on this week: ' + quiet.map(function (r) { return '<button class="link" type="button" data-person="' + esc(r.employee_id) + '">' + esc(pname(r.employee_id)) + '</button>'; }).join(', ') + '</p>' : '') +
      '<p class="muted small legend-line"><span class="key miss">8</span> on the rota, no clock-in <span class="key q">?</span> a clock-in or out is missing <span class="key late">8.5</span> late <span class="key away">8.5</span> away from the shop · click a day for its times</p></section>';
    if (checks.length) html += checksHtml(checks);
    if (!rows.length) html += '<div class="empty-note">Nobody was on this rota that week.</div>';
    // signing
    var ended = d.week_end < t;
    html += '<div class="ts-sign">';
    if (!mine.length) html += '<span class="muted">There’s nobody on this timesheet you can sign for.</span>';
    else if (signed) {
      var last = mine.filter(function (r) { return r.signed_at; }).sort(function (a, b) { return a.signed_at < b.signed_at ? 1 : -1; })[0];
      html += '<span>Signed off' + (last ? ' by <b>' + esc(last.signed_by || '') + '</b> ' + esc(Y.ago(last.signed_at)) : '') + '. Payroll uses these hours.</span><span class="grow"></span>' +
        (Y.viewing() ? '' : '<button class="btn small ghost" type="button" data-x="reopen">Reopen</button>');
    } else if (!ended) html += '<span class="muted">You can sign this week off once it’s over.</span>';
    else {
      html += '<span class="muted">' + (checks.length ? 'Check the ' + (checks.length === 1 ? 'one' : checks.length) + ' above first.' : 'Everything’s checked.') + '</span><span class="grow"></span>' +
        (Y.viewing() ? '' : '<button class="btn primary" type="button" data-x="sign">Sign off this week</button>');
    }
    html += '</div>';
    view.querySelector('#ts-body').innerHTML = html;
  }
  // What needs a look before signing. Days on the rota with no clock-in are grouped by person (one line each, the
  // days one tap away) with "Use rota times", so a week where nobody clocked in is a short list, not a page of rows.
  function checksHtml(checks) {
    var other = checks.filter(function (c) { return c.kind !== 'missing'; }), miss = checks.filter(function (c) { return c.kind === 'missing'; });
    var by = {}, order = [];
    miss.forEach(function (c) { if (!by[c.employee_id]) { by[c.employee_id] = []; order.push(c.employee_id); } by[c.employee_id].push(c); });
    var canAll = miss.filter(function (c) { return c.manageable && c.shift; }).length && !Y.viewing();
    var html = '<section class="card ts-checks"><h2>To check <span class="chip warn">' + checks.length + '</span>' +
      (order.length > 1 && canAll ? '<span class="grow"></span><button class="btn small" type="button" data-rota="*">Use rota times for all ' + miss.length + '</button>' : '') + '</h2><ul class="need-list">' + other.map(checkHtml).join('');
    order.forEach(function (id) {
      var list = by[id], can = list[0].manageable && !Y.viewing();
      html += '<li class="need ts-miss"><details><summary><span class="need-main"><span><b>' + esc(pname(id)) + '</b> didn’t clock in on ' + (list.length === 1 ? dayName(list[0].date) : list.length + ' rota days') + '</span>' +
        '<small class="muted">' + esc(list.map(function (c) { return Y.DAY3[Y.dow(c.date)] + (c.shift ? ' ' + c.shift.start + ' to ' + c.shift.end : ''); }).join(' · ')) + '</small></span>' +
        '<span class="need-act">' + (can && list.some(function (c) { return c.shift; }) ? '<button class="btn small" type="button" data-rota="' + esc(id) + '">Use rota times</button>' : '') + '<span class="btn small ghost ts-more">Day by day</span></span></summary>' +
        '<ul class="need-list">' + list.map(checkHtml).join('') + '</ul></details></li>';
    });
    return html + '</ul></section>';
  }
  // "They worked their rota": adds each missing day's clock-in and out at the rota's times, logged like any manager fix.
  function useRota(who, b) {
    var list = s.data.checks.filter(function (c) { return c.kind === 'missing' && c.manageable && c.shift && (who === '*' || c.employee_id === who); });
    if (!list.length) return;
    if (!window.confirm('Use the rota’s times for ' + (list.length === 1 ? 'this day' : 'these ' + list.length + ' days') + '? Each one is saved as worked exactly as on the rota, with your name on it.')) return;
    b.disabled = true;
    var i = 0, reason = 'No clock-in: rota times used';
    (function next() {
      if (i >= list.length) { Y.toast(list.length === 1 ? 'Saved' : list.length + ' days saved'); load(); return; }
      var c = list[i++]; b.textContent = 'Saving ' + i + ' of ' + list.length + '…';
      var base = { employee_id: c.employee_id, date: c.date, reason: reason };
      Y.api('ts_fix', Object.assign({ kind: 'in', time: c.shift.start }, base)).then(function () { return Y.api('ts_fix', Object.assign({ kind: 'out', time: c.shift.end }, base)); })
        .then(next, function (x) { Y.toast(x.message); load(); });
    })();
  }
  function tile(big, label, cls) { return '<div class="tile ' + (cls || '') + '"><b>' + esc(String(big)) + '</b><span class="muted small">' + esc(label) + '</span></div>'; }
  function checkHtml(c) {
    var who = '<b>' + esc(pname(c.employee_id)) + '</b>', day = dayName(c.date), act = '', text = '';
    var can = c.manageable && !Y.viewing();
    if (c.kind === 'no_out') {
      text = 'didn’t clock out on ' + day + (c.at ? ' (in at ' + esc(c.at) + ')' : '');
      act = '<button class="btn small" type="button" data-fix="out|' + esc(c.employee_id) + '|' + c.date + '|' + esc(c.shift ? c.shift.end : '') + '">Add the time</button>';
    } else if (c.kind === 'no_in') {
      text = 'has a clock-out on ' + day + (c.at ? ' at ' + esc(c.at) : '') + ' but no clock-in';
      act = '<button class="btn small" type="button" data-fix="in|' + esc(c.employee_id) + '|' + c.date + '|' + esc(c.shift ? c.shift.start : '') + '">Add the time</button>';
    } else if (c.kind === 'away') {
      text = 'clocked in ' + esc(Y.far(c.away_m)) + ' away on ' + day + (c.note ? ' · “' + esc(c.note) + '”' : '');
      act = '<button class="btn small" type="button" data-fine="' + esc(c.ev) + '">That’s fine</button>';
    } else if (c.kind === 'noloc') {
      text = 'clocked in without a location on ' + day + (c.note ? ' · “' + esc(c.note) + '”' : '');
      act = '<button class="btn small" type="button" data-fine="' + esc(c.ev) + '">That’s fine</button>';
    } else if (c.kind === 'missing') {
      text = 'was on the rota on ' + day + (c.shift ? ' (' + esc(c.shift.start + ' to ' + c.shift.end) + ')' : '') + ' but didn’t clock in';
      act = '<button class="btn small" type="button" data-fix="both|' + esc(c.employee_id) + '|' + c.date + '|' + esc(c.shift ? c.shift.start : '') + '|' + esc(c.shift ? c.shift.end : '') + '">Add the times</button>' +
        '<button class="btn small ghost" type="button" data-sickday="' + esc(c.employee_id) + '|' + c.date + '">Was off sick</button>';
    }
    return '<li class="need"><div class="need-main">' + who + ' ' + text + '</div>' + (can ? '<div class="need-act">' + act + '</div>' : '') + '</li>';
  }

  /* ---------- clicks ---------- */
  function onBody(e) {
    var b = e.target.closest('[data-rota],[data-fix],[data-fine],[data-sickday],[data-day],[data-x]'); if (!b) return;
    if (b.hasAttribute('data-rota')) { e.preventDefault(); useRota(b.getAttribute('data-rota'), b); return; }
    if (b.hasAttribute('data-fix')) {
      var x = b.getAttribute('data-fix').split('|');
      Y.fixTime({ kind: x[0], employee_id: x[1], date: x[2], time: x[3], end: x[4], reason: x[0] === 'out' ? 'Forgot to clock out' : x[0] === 'in' ? 'Forgot to clock in' : 'Phone not working' }, load);
    }
    if (b.hasAttribute('data-fine')) Y.clockFine(b.getAttribute('data-fine'), b, load);
    if (b.hasAttribute('data-sickday')) { var z = b.getAttribute('data-sickday').split('|'); Y.form('sick', { employee_id: z[0], start_date: z[1], end_date: z[1] }, load); }
    if (b.hasAttribute('data-day')) { var y = b.getAttribute('data-day').split('|'); dayDialog(y[0], y[1]); }
    var act = b.getAttribute('data-x');
    if (act === 'sign') sign(b);
    if (act === 'reopen') reopen(b);
  }
  function sign(b) {
    var d = s.data, n = d.checks.filter(function (c) { return c.manageable; }).length;
    if (n && !window.confirm((n === 1 ? 'One thing hasn’t' : n + ' things haven’t') + ' been checked. Sign off this week anyway?')) return;
    b.disabled = true;
    Y.api('ts_sign', { group_id: s.group, week_start: s.week }).then(function (r) { s.data = r; paint(); Y.toast('Week signed off'); })
      .catch(function (x) { b.disabled = false; Y.toast(x.message); });
  }
  function reopen(b) {
    if (!window.confirm('Reopen this week? It’ll need signing off again before payroll counts it as signed.')) return;
    b.disabled = true;
    var mine = s.data.rows.filter(function (r) { return r.manageable && r.status === 'signed_off'; });
    Promise.all(mine.map(function (r) { return Y.api('ts_reopen', { employee_id: r.employee_id, week_start: s.week }); }))
      .then(function () { Y.toast('Reopened'); load(); }).catch(function (x) { b.disabled = false; Y.toast(x.message); });
  }

  // One person's day: the rota, every clock-in and out with anything odd about it, and the fixes.
  function dayDialog(pid, date) {
    var r = s.data.rows.filter(function (x) { return x.employee_id === pid; })[0]; if (!r) return;
    var x = r.days.filter(function (z) { return z.date === date; })[0]; if (!x) return;
    var can = r.manageable && !Y.viewing();
    var ev = function (e, label) {
      if (!e) return '<div class="ev missing"><span class="muted">' + label + '</span><b>missing</b></div>';
      var bits = [];
      if (e.source === 'manager') bits.push('added by a manager' + (e.reason ? ': “' + esc(e.reason) + '”' : ''));
      if (e.away_m) bits.push(esc(Y.far(e.away_m)) + ' from the shop' + (e.checked ? ', checked' : ''));
      else if (e.source !== 'manager' && !e.located) bits.push('no location' + (e.checked ? ', checked' : ''));
      if (e.offline) bits.push('saved on the phone' + (e.sent_late ? ', sent ' + e.sent_late + ' min later' : ''));
      if (e.note) bits.push('note: “' + esc(e.note) + '”');
      return '<div class="ev"><span class="muted">' + label + '</span><b>' + esc(e.hm) + '</b>' + (bits.length ? '<small>' + bits.join(' · ') + '</small>' : '') +
        (can ? '<button class="btn small ghost danger-text" type="button" data-void="' + esc(e.id) + '">Cross out</button>' : '') + '</div>';
    };
    Y.dialog('<div class="formgrid ts-day"><h2>' + esc(pname(pid)) + '</h2><p class="muted">' + esc(Y.niceDay(date)) + '</p>' +
      '<p><span class="muted">Rota:</span> ' + (x.shifts.length ? esc(x.shifts.map(function (z) { return z.start + ' to ' + z.end + (z.brk ? ' (' + z.brk + ' min break)' : ''); }).join(', ')) : 'not on the rota') +
      (x.off ? ' · <b>' + esc(x.off === 'sick' ? 'off sick' : Y.leave(x.off).label.toLowerCase()) + '</b>' : '') + '</p>' +
      (x.pairs.length ? x.pairs.map(function (p) { return '<div class="pair">' + ev(p.in, 'In') + ev(p.out, 'Out') + '</div>'; }).join('') : '<p class="muted">No clock-ins this day.</p>') +
      '<p><span class="muted">Worked:</span> <b>' + hrs(x.worked_min) + ' hours</b>' + (x.rota_min ? ' of ' + hrs(x.rota_min) + ' on the rota' : '') + (x.late_min ? ' · <span class="warn-text">' + x.late_min + ' min late</span>' : '') + '</p>' +
      '<p class="err" role="alert"></p><div class="actions">' + (can ? '<button class="btn small" type="button" data-add="in">Add a clock-in</button><button class="btn small" type="button" data-add="out">Add a clock-out</button><span class="grow"></span>' : '') +
      '<button class="btn" type="button" data-x="close">Close</button></div></div>', function (dl) {
      dl.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return;
        if (b.getAttribute('data-x') === 'close') { dl.close(); return; }
        var add = b.getAttribute('data-add');
        if (add) {
          dl.close();
          var sh = x.shifts;
          Y.fixTime({ kind: add, employee_id: pid, date: date, time: sh.length ? (add === 'in' ? sh[0].start : sh[sh.length - 1].end) : '', reason: add === 'in' ? 'Forgot to clock in' : 'Forgot to clock out' }, load);
          return;
        }
        var vid = b.getAttribute('data-void');
        if (vid) {      // ask why, right there
          var old = dl.querySelector('.void-form'); if (old) old.remove();
          var f = document.createElement('div'); f.className = 'void-form';
          f.innerHTML = '<input type="text" maxlength="200" placeholder="Why? For example: clocked in twice" aria-label="Why cross it out"><button class="btn small primary" type="button" data-void-ok="' + esc(vid) + '">Cross out</button>';
          b.closest('.ev').after(f); f.querySelector('input').focus();
          return;
        }
        var ok = b.getAttribute('data-void-ok');
        if (ok) {
          var why = dl.querySelector('.void-form input').value.trim();
          if (!why) { dl.querySelector('.err').textContent = 'Say why, for example “clocked in twice”.'; return; }
          b.disabled = true;
          Y.api('ts_fix', { employee_id: pid, void_id: ok, reason: why }).then(function () { dl.close(); Y.toast('Crossed out'); load(); })
            .catch(function (z) { b.disabled = false; dl.querySelector('.err').textContent = z.message; });
        }
      });
    });
  }

  /* ---------- All timesheets: every rota you run, several weeks at once ----------
   * By rota: one row a rota, one column a week; each cell says where that week is (signed, things to check,
   * ready to sign, still going) with its hours. By person: one row a person, their hours each week.
   * Click a cell to open that timesheet. The server's ts_all does it in one call; an older server without it
   * gets the same from one ts_get a rota and week, a few at a time. */
  var A = { end: '', weeks: 6, by: 'rota', show: 'all', find: '', place: '', data: null, seq: 0 };
  function renderAll(q) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.to || '') && Y.dow(q.to) === 1 && q.to <= monday(Y.today())) A.end = q.to;
    if (!A.end) A.end = monday(Y.today());
    A.weeks = window.innerWidth < 700 ? 3 : 6;     // a phone shows three weeks at a time
    if (q.by === 'person' || q.by === 'rota') A.by = q.by;
    if (['all', 'sign', 'check', 'signed'].indexOf(q.show) >= 0) A.show = q.show;
    var seg = function (name, cur, opts) {
      return '<div class="seg" role="group">' + opts.map(function (o) { return '<button type="button" aria-pressed="' + (o[0] === cur) + '" data-' + name + '="' + o[0] + '">' + esc(o[1]) + '</button>'; }).join('') + '</div>';
    };
    view.innerHTML = '<div class="ts-head"><div><h1>All timesheets</h1><p class="muted">Every rota you look after, week by week. Click a week to open it.</p></div></div>' +
      '<div class="bar rota-bar ts-bar ts-all-bar"><div class="monthnav"><button class="btn small ghost" type="button" data-anav="-1" aria-label="Earlier weeks">‹</button><b id="tsa-range"></b>' +
      '<button class="btn small ghost" type="button" data-anav="1" aria-label="Later weeks">›</button></div>' +
      seg('by', A.by, [['rota', 'By rota'], ['person', 'By person']]) +
      '<select id="tsa-show" aria-label="Show"><option value="all">Every week</option><option value="sign">Waiting to be signed</option><option value="check">Things to check</option><option value="signed">Signed off</option></select>' +
      '<span class="grow"></span><button class="btn small" type="button" data-ax="xlsx">Download</button></div>' +
      '<div id="tsa-body"><div class="loading">Loading…</div></div>';
    view.querySelector('#tsa-show').value = A.show;
    view.querySelector('#tsa-show').onchange = function (e) { A.show = e.target.value; allHash(); paintAll(); };
    view.querySelector('.ts-all-bar').onclick = function (e) {
      var n = e.target.closest('[data-anav]');
      if (n) { var w = Y.addDays(A.end, 7 * A.weeks * +n.getAttribute('data-anav')); if (w > monday(Y.today())) w = monday(Y.today()); A.end = w; loadAll(); return; }
      var b = e.target.closest('[data-by]');
      if (b) { A.by = b.getAttribute('data-by'); view.querySelectorAll('[data-by]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); }); allHash(); paintAll(); return; }
      if (e.target.closest('[data-ax="xlsx"]')) downloadAll();
    };
    var body = view.querySelector('#tsa-body');
    body.onclick = function (e) {
      var c = e.target.closest('[data-open]'); if (c) { var x = c.getAttribute('data-open').split('|'); location.hash = '#timesheets?group=' + x[0] + '&week=' + x[1]; return; }
      var p = e.target.closest('[data-person]'); if (p) Y.showPerson(p.getAttribute('data-person'));
    };
    body.oninput = function (e) {
      if (e.target.id === 'tsa-find') { A.find = e.target.value; paintAll(true); }
    };
    body.onchange = function (e) { if (e.target.id === 'tsa-place') { A.place = e.target.value; paintAll(); } };
    loadAll();
  }
  function allHash() {
    var h = '#timesheets?to=' + A.end + (A.by !== 'rota' ? '&by=' + A.by : '') + (A.show !== 'all' ? '&show=' + A.show : '');
    if (location.hash !== h) history.replaceState(null, '', h);
  }
  function allWeeks() { var w = []; for (var i = A.weeks - 1; i >= 0; i--) w.push(Y.addDays(A.end, -7 * i)); return w; }
  function loadAll() {
    allHash();
    var weeks = allWeeks(), seq = ++A.seq, body = view.querySelector('#tsa-body');
    view.querySelector('#tsa-range').textContent = nice(weeks[0]) + ' to ' + nice(Y.addDays(weeks[weeks.length - 1], 6));
    view.querySelector('[data-anav="1"]').disabled = A.end >= monday(Y.today());
    A.data = null; body.innerHTML = '<div class="loading">Loading…</div>';
    var done = function (r) { if (seq !== A.seq) return; A.data = r; paintAll(); };
    Y.swr('ts_all', { week_end: A.end, weeks: A.weeks }, function (r) { done(r); }, function (e) {
      if (seq !== A.seq) return;
      if (/unknown action/i.test(e.message || '')) { allFallback(weeks, seq, done); return; }
      if (!A.data) body.innerHTML = '<p class="err">' + esc(e.message) + '</p>';
    });
  }
  // Older server: one ts_get a rota and week, four at a time, filling in as they come.
  function allFallback(weeks, seq, done) {
    var gs = groups(), jobs = [], cells = [], left;
    gs.forEach(function (g) { weeks.forEach(function (w) { jobs.push([g, w]); }); });
    left = jobs.length;
    var r = { weeks: weeks, today: Y.today(), groups: gs.map(function (g) { return { id: g.id, name: g.name, kind: g.kind, store_id: g.store_id }; }), cells: cells, partial: true };
    var next = 0, last = 0;
    function one() {
      if (seq !== A.seq || next >= jobs.length) return Promise.resolve();
      var j = jobs[next++];
      return Y.api('ts_get', { group_id: j[0].id, week_start: j[1] }).then(function (d) {
        cells.push({ group_id: j[0].id, week_start: j[1], people: d.rows.map(function (x) {
          return { employee_id: x.employee_id, rota_min: x.rota_min, worked_min: x.worked_min, late_days: x.late_days, status: x.status, manageable: x.manageable,
            checks: x.days.reduce(function (a, z) { return a + z.flags.length; }, 0), off_days: x.days.filter(function (z) { return z.off; }).length };
        }).filter(function (p) { return p.rota_min || p.worked_min || p.checks || p.off_days; }) });
      }, function () { cells.push({ group_id: j[0].id, week_start: j[1], people: [], failed: true }); }).then(function () {
        left--; r.partial = left > 0;
        if (Date.now() - last > 400 || !left) { last = Date.now(); done(r); }
        return one();
      });
    }
    for (var i = 0; i < 4; i++) one();
  }
  // Where a rota's week is: none (nobody on it), going (not over), signed, check (things to check), ready.
  function cellState(c, today) {
    if (!c) return { k: 'wait' };
    var ppl = c.people, mine = ppl.filter(function (p) { return p.manageable; });
    var rota = 0, worked = 0, checks = 0, late = 0, signed = 0;
    ppl.forEach(function (p) { rota += p.rota_min; worked += p.worked_min; checks += p.checks; late += p.late_days; if (p.status === 'signed_off') signed++; });
    var x = { rota: rota, worked: worked, checks: checks, late: late, n: ppl.length };
    if (c.failed) x.k = 'err';
    else if (!ppl.length) x.k = 'none';
    else if (Y.addDays(c.week_start, 6) >= today) x.k = 'going';
    else if (mine.length && mine.every(function (p) { return p.status === 'signed_off'; })) x.k = 'signed';
    else if (checks) x.k = 'check';
    else x.k = 'ready';
    return x;
  }
  function wants(k) {
    return A.show === 'all' || (A.show === 'sign' && (k === 'check' || k === 'ready')) || (A.show === 'check' && k === 'check') || (A.show === 'signed' && k === 'signed');
  }
  function paintAll(keepFocus) {
    var d = A.data, body = view.querySelector('#tsa-body'); if (!d) return;
    var html = A.by === 'person' ? allByPerson(d) : allByRota(d);
    if (d.partial) html = '<p class="muted small">Still loading some weeks…</p>' + html;
    var f = keepFocus && document.activeElement && document.activeElement.id === 'tsa-find' ? document.activeElement.selectionStart : null;
    body.innerHTML = html;
    if (f != null) { var inp = body.querySelector('#tsa-find'); if (inp) { inp.focus(); inp.setSelectionRange(f, f); } }
  }
  function cellOf(d, gid, w) { for (var i = 0; i < d.cells.length; i++) if (d.cells[i].group_id === gid && d.cells[i].week_start === w) return d.cells[i]; return null; }
  var LABEL = { signed: 'Signed off', check: 'to check', ready: 'Ready to sign', going: 'This week', none: '', wait: '…', err: 'Didn’t load' };
  function allByRota(d) {
    var t = d.today || Y.today(), weeks = d.weeks, tot = { rota: 0, worked: 0, sign: 0, check: 0 };
    var colTot = weeks.map(function () { return 0; });
    var rows = d.groups.map(function (g) {
      var sts = weeks.map(function (w) { return cellState(cellOf(d, g.id, w), t); });
      return { g: g, sts: sts };
    }).filter(function (r) { return r.sts.some(function (x) { return x.k !== 'none' && x.k !== 'wait' ? wants(x.k) : A.show === 'all' && x.k === 'wait'; }); });
    var body = rows.map(function (r) {
      var sum = 0;
      return '<tr><th class="nm" scope="row">' + Y.swatch(Y.groupColour(r.g)) + esc(r.g.name) + '</th>' + r.sts.map(function (x, i) {
        var w = weeks[i];
        if (x.k === 'wait' || x.k === 'none' || x.k === 'err') return '<td class="tsa s-' + x.k + '">' + esc(x.k === 'none' ? '–' : LABEL[x.k]) + '</td>';
        sum += x.worked; colTot[i] += x.worked; tot.worked += x.worked; tot.rota += x.rota;
        if (x.k === 'check' || x.k === 'ready') tot.sign++;
        if (x.k === 'check') tot.check++;
        var dim = wants(x.k) ? '' : ' dim';
        return '<td class="tsa s-' + x.k + dim + '"><button type="button" data-open="' + esc(r.g.id) + '|' + w + '"><b>' + hrs(x.worked) + '<small> of ' + hrs(x.rota) + 'h</small></b>' +
          '<span class="st">' + (x.k === 'check' ? x.checks + ' ' + LABEL.check : esc(LABEL[x.k])) + (x.late ? ' · ' + x.late + ' late' : '') + '</span></button></td>';
      }).join('') + '<td class="r tot"><b>' + hrs(sum) + '</b></td></tr>';
    }).join('');
    var head = '<div class="tiles ts-tiles">' + tile(hrs(tot.worked), 'hours worked') + tile(tot.sign, tot.sign === 1 ? 'week to sign off' : 'weeks to sign off', tot.sign ? 'warn' : '') +
      tile(tot.check, tot.check === 1 ? 'week with things to check' : 'weeks with things to check', tot.check ? 'warn' : '') + '</div>';
    if (!rows.length) return head + '<div class="empty-note">' + (A.show === 'all' ? 'No rota had anyone on it in these weeks.' : 'Nothing like that in these weeks.') + '</div>';
    return head + '<section class="card ts-table"><div class="scroll"><table class="grid ts tsa-grid"><thead><tr><th class="nm">Rota</th>' + weeks.map(function (w) {
      return '<th>' + (w === monday(t) ? 'This week' : 'Week of') + '<small>' + esc(nice(w)) + '</small></th>';
    }).join('') + '<th class="r">Hours</th></tr></thead><tbody>' + body + '</tbody><tfoot><tr><th class="nm">All rotas</th>' +
      colTot.map(function (x) { return '<td class="r tot"><b>' + hrs(x) + '</b></td>'; }).join('') + '<td class="r tot"><b>' + hrs(tot.worked) + '</b></td></tr></tfoot></table></div>' +
      '<p class="muted small legend-line"><span class="key tsa-k s-signed">✓</span> signed off <span class="key tsa-k s-check">!</span> things to check <span class="key tsa-k s-ready">•</span> ready to sign <span class="key tsa-k s-going">…</span> week not over yet · hours worked of hours on the rota</p></section>';
  }
  // One line a person: someone on two rotas in a week (cover) is counted once, under the rota they're based on.
  function personWeeks(d) {
    var t = d.today || Y.today(), by = {}, order = [];
    var homeFirst = function (pid, gid) { var p = person(pid), g = d.groups.filter(function (x) { return x.id === gid; })[0]; return p && g && g.store_id && Y.storeName(g.store_id) === p.location; };
    d.cells.forEach(function (c) {
      var g = d.groups.filter(function (x) { return x.id === c.group_id; })[0];
      c.people.forEach(function (p) {
        var e = by[p.employee_id]; if (!e) { e = by[p.employee_id] = { id: p.employee_id, weeks: {}, groups: {} }; order.push(p.employee_id); }
        var had = e.weeks[c.week_start];
        if (!had || (!had.home && homeFirst(p.employee_id, c.group_id))) e.weeks[c.week_start] = Object.assign({ gid: c.group_id, home: homeFirst(p.employee_id, c.group_id), ended: Y.addDays(c.week_start, 6) < t }, p);
        if (g) e.groups[g.id] = g;
      });
    });
    return order.map(function (id) { return by[id]; });
  }
  function allByPerson(d) {
    var weeks = d.weeks, list = personWeeks(d), q = A.find.trim().toLowerCase();
    var places = d.groups.filter(function (g) { return list.some(function (p) { return p.groups[g.id]; }); });
    if (A.place && !places.some(function (g) { return g.id === A.place; })) A.place = '';
    var tools = '<div class="bar tsa-tools"><input id="tsa-find" type="search" placeholder="Find someone" value="' + esc(A.find) + '" aria-label="Find someone">' +
      '<select id="tsa-place" aria-label="Rota"><option value="">Every rota</option>' + places.map(function (g) { return '<option value="' + esc(g.id) + '"' + (g.id === A.place ? ' selected' : '') + '>' + esc(g.name) + '</option>'; }).join('') + '</select></div>';
    var stOf = function (x) { return x.status === 'signed_off' ? 'signed' : !x.ended ? 'going' : x.checks ? 'check' : 'ready'; };
    var rows = list.filter(function (p) {
      if (A.place && !p.groups[A.place]) return false;
      if (q && pname(p.id).toLowerCase().indexOf(q) < 0) return false;
      return A.show === 'all' || weeks.some(function (w) { return p.weeks[w] && wants(stOf(p.weeks[w])); });
    }).sort(function (a, b) { return pname(a.id).localeCompare(pname(b.id), 'en-GB'); });
    var colTot = weeks.map(function () { return 0; }), all = 0;
    var body = rows.map(function (p) {
      var sum = 0;
      return '<tr><th class="nm" scope="row"><button class="link" type="button" data-person="' + esc(p.id) + '">' + esc(pname(p.id)) + '</button></th>' + weeks.map(function (w, i) {
        var x = p.weeks[w]; if (!x) return '<td class="tsa s-none">–</td>';
        var k = stOf(x); sum += x.worked_min; colTot[i] += x.worked_min; all += x.worked_min;
        var bits = [];
        if (k === 'signed') bits.push('✓'); if (x.checks) bits.push(x.checks + ' to check'); if (x.late_days) bits.push(x.late_days + ' late'); if (x.off_days) bits.push(x.off_days + ' off');
        return '<td class="tsa s-' + k + (wants(k) ? '' : ' dim') + '"><button type="button" data-open="' + esc(x.gid) + '|' + w + '" title="' + esc((d.groups.filter(function (g) { return g.id === x.gid; })[0] || {}).name || '') + '"><b>' + hrs(x.worked_min) + '<small> of ' + hrs(x.rota_min) + '</small></b>' +
          (bits.length ? '<span class="st">' + esc(bits.join(' · ')) + '</span>' : '') + '</button></td>';
      }).join('') + '<td class="r tot"><b>' + hrs(sum) + '</b></td></tr>';
    }).join('');
    return tools + (rows.length ? '<section class="card ts-table"><div class="scroll"><table class="grid ts tsa-grid"><thead><tr><th class="nm">Name</th>' + weeks.map(function (w) {
      return '<th>Week of<small>' + esc(nice(w)) + '</small></th>';
    }).join('') + '<th class="r">Hours</th></tr></thead><tbody>' + body + '</tbody><tfoot><tr><th class="nm">' + rows.length + (rows.length === 1 ? ' person' : ' people') + '</th>' +
      colTot.map(function (x) { return '<td class="r tot"><b>' + hrs(x) + '</b></td>'; }).join('') + '<td class="r tot"><b>' + hrs(all) + '</b></td></tr></tfoot></table></div>' +
      '<p class="muted small legend-line">Hours worked of hours on the rota, each week. Someone on two rotas in a week shows once, under the rota they’re based at.</p></section>'
      : '<div class="empty-note">Nobody matches.</div>');
  }
  function downloadAll() {
    var d = A.data; if (!d) return;
    Y.need('/vendor/xlsx.full.min.js').then(function () {
      var X = window.XLSX, weeks = d.weeks, t = d.today || Y.today();
      var head = ['Name', 'Based at'].concat(weeks.map(function (w) { return 'Week of ' + Y.niceDay(w); })).concat(['Worked hours', 'Rota hours', 'Late days', 'Weeks not signed']);
      var rows = personWeeks(d).sort(function (a, b) { return pname(a.id).localeCompare(pname(b.id), 'en-GB'); }).map(function (p) {
        var w = 0, r = 0, l = 0, open = 0;
        var cells = weeks.map(function (x) { var c = p.weeks[x]; if (!c) return ''; w += c.worked_min; r += c.rota_min; l += c.late_days; if (c.status !== 'signed_off' && Y.addDays(x, 6) < t) open++; return hrs(c.worked_min); });
        return [pname(p.id), (person(p.id) || {}).location || ''].concat(cells).concat([hrs(w), hrs(r), l || '', open || '']);
      });
      var ws = X.utils.aoa_to_sheet([['All timesheets, ' + Y.niceDay(weeks[0]) + ' to ' + Y.niceDay(Y.addDays(weeks[weeks.length - 1], 6))], [], head].concat(rows));
      ws['!cols'] = head.map(function (h, i) { return { wch: i === 0 ? 24 : 14 }; });
      var wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, 'All timesheets');
      X.writeFile(wb, 'All timesheets ' + weeks[0] + ' to ' + weeks[weeks.length - 1] + '.xlsx');
    }).catch(function () { Y.toast('Couldn’t make the spreadsheet. Check your connection.'); });
  }

  /* ---------- Excel ---------- */
  function download() {
    var d = s.data; if (!d) return;
    Y.need('/vendor/xlsx.full.min.js').then(function () {
      var X = window.XLSX, dates = [];
      for (var i = 0; i < 7; i++) dates.push(Y.addDays(d.week_start, i));
      var head = ['Name'].concat(dates.map(function (x) { return Y.niceDay(x); })).concat(['Worked hours', 'Rota hours', 'Late days', 'Signed off by', 'Signed off on']);
      var rows = d.rows.slice().sort(byFull).map(function (r) {
        return [pname(r.employee_id)].concat(r.days.map(function (x) {
          if (x.off) return x.off === 'sick' ? 'Sick' : Y.leave(x.off).label;
          if (x.flags.some(function (f) { return f.kind === 'no_out' || f.kind === 'no_in'; })) return 'Missing time';
          return x.worked_min ? hrs(x.worked_min) : '';
        })).concat([hrs(r.worked_min), hrs(r.rota_min), r.late_days || '', r.status === 'signed_off' ? r.signed_by || '' : 'Not signed', r.signed_at ? r.signed_at.slice(0, 10) : '']);
      });
      var ws = X.utils.aoa_to_sheet([[d.group.name + ' timesheet, week of ' + Y.niceDay(d.week_start) + ' to ' + Y.niceDay(d.week_end)], [], head].concat(rows));
      ws['!cols'] = head.map(function (h, i) { return { wch: i === 0 ? 22 : 13 }; });
      var wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, 'Timesheet');
      X.writeFile(wb, 'Timesheet ' + d.group.name + ' ' + d.week_start + '.xlsx');
    }).catch(function () { Y.toast('Couldn’t make the spreadsheet. Check your connection.'); });
  }

  Y.tabs.timesheets = { render: render };
})();
