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
    if (q.group && gs.some(function (g) { return g.id === q.group; })) s.group = q.group;
    if (!gs.some(function (g) { return g.id === s.group; })) s.group = gs.length ? gs[0].id : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.week || '') && Y.dow(q.week) === 1) s.week = q.week;
    if (!s.week) s.week = Y.addDays(monday(Y.today()), -7);
    if (!s.group) { view.innerHTML = '<div class="empty-note">You don’t look after a rota with hours yet, so there are no timesheets to sign.</div>'; return; }
    view.innerHTML = '<div class="bar rota-bar ts-bar"><select id="ts-group" aria-label="Rota">' + gs.map(function (g) {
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
