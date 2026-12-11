/* Payroll tab (HR and admin): a calendar month of hours for whoever runs payroll. Hours only: the rota,
 * hours worked (from signed-off weekly timesheets; weeks not signed yet use the clock-ins and are flagged),
 * holiday, sick, unpaid and other leave days, and late days. Weeks that cross the month are split by day.
 * Above it, which rotas have every week signed. Download gives our own Excel template: a summary, hours
 * by week, and notes. No pay, rates or bank details anywhere in it.
 * Pay tab (only admins with pay switched on): locked and empty until its security is in place and checked. */
(function () {
  'use strict';
  var Y = window.Y2K, esc = Y.esc;
  var s = { month: '', data: null, q: '' };
  var view;

  function shiftMonth(m, n) { var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + n; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + '-' + Y.pad(mo + 1); }
  function label(m) { return Y.MONTHS[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4); }
  function h1(x) { return (Math.round((x || 0) * 10) / 10).toFixed(1); }
  function nice(str) { var d = Y.d0(str); return d.getUTCDate() + ' ' + Y.MON[d.getUTCMonth()]; }
  function person(id) { return Y.state().byId[id]; }
  function contract(r) {
    var p = r.pattern === 'Full-time' ? 'Full time' : r.pattern === 'Part-time' ? 'Part time' : '';
    return p + (r.pattern === 'Part-time' && r.days_per_week ? ', ' + Y.num(r.days_per_week) + ' days' : '');
  }

  function render(el) {
    view = el;
    var q = Y.hashQuery();
    if (/^\d{4}-\d{2}$/.test(q.month || '')) s.month = q.month;
    // Opens on the month just gone until the 15th, then on this month.
    if (!s.month) s.month = +Y.today().slice(8) <= 15 ? shiftMonth(Y.today().slice(0, 7), -1) : Y.today().slice(0, 7);
    view.innerHTML = '<div class="bar rota-bar"><div class="monthnav"><button class="btn small ghost" type="button" data-nav="-1" aria-label="Month before">‹</button><b id="pr-month"></b>' +
      '<button class="btn small ghost" type="button" data-nav="1" aria-label="Month after">›</button></div><span class="grow"></span>' +
      '<button class="btn small primary" type="button" data-x="xlsx">Download Excel</button></div><div id="pr-body"></div>';
    view.querySelector('.rota-bar').onclick = function (e) {
      var n = e.target.closest('[data-nav]'); if (n) { s.month = shiftMonth(s.month, +n.getAttribute('data-nav')); load(); return; }
      if (e.target.closest('[data-x="xlsx"]')) download();
    };
    view.querySelector('#pr-body').addEventListener('input', function (e) { if (e.target.id === 'pr-q') { s.q = e.target.value; table(); } });
    load();
  }
  function load() {
    history.replaceState(null, '', '#payroll?month=' + s.month);
    view.querySelector('#pr-month').textContent = label(s.month);
    view.querySelector('[data-nav="1"]').disabled = s.month >= Y.today().slice(0, 7);
    var body = view.querySelector('#pr-body'), want = s.month;
    body.innerHTML = '<div class="loading">Loading…</div>';
    Y.api('payroll_get', { month: s.month }).then(function (r) { if (want === s.month) { s.data = r; paint(); } })
      .catch(function (e) { body.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; });
  }

  function paint() {
    var d = s.data, t = Y.today();
    var waitingGroups = d.ready.filter(function (g) { return g.waiting.length; });
    var html = '<div class="pr-head"><h1>Payroll · ' + esc(label(d.month)) + '</h1><p class="muted">Hours only, added up from the signed-off weekly timesheets, ' + esc(nice(d.from) + ' to ' + nice(d.to)) +
      '. Weeks that cross the month are split by day. Rota hours only count published rotas.' + (d.to >= t ? ' This month isn’t over yet, so the numbers will still change.' : '') + '</p></div>';
    html += '<div class="pr-top"><section class="card pr-ready"><h2>Signed off</h2><p class="muted small">' + (d.ready.length - waitingGroups.length) + ' of ' + d.ready.length + ' rotas ready' +
      (waitingGroups.length ? ' · ' + esc(waitingGroups.map(function (g) { return g.name; }).join(', ')) + ' still to sign' : '') + '</p><ul class="ready-list">' +
      d.ready.map(function (g) {
        var names = function (w) {
          return d.rows.filter(function (r) { return r.group_id === g.id && r.unsigned_weeks.indexOf(w) >= 0; }).map(function (r) { var p = person(r.employee_id); return p ? Y.first(p) : ''; }).filter(Boolean);
        };
        return '<li class="' + (g.waiting.length ? 'wait' : 'ok') + '"><b>' + esc(g.name) + '</b><span>' + (g.waiting.length
          ? g.waiting.map(function (w) { var n = names(w); return '<a href="#timesheets?group=' + esc(g.id) + '&week=' + w + '">Week of ' + esc(nice(w)) + '</a>' + (n.length ? ' · ' + esc(n.slice(0, 3).join(', ') + (n.length > 3 ? '…' : '')) : ''); }).join('<br>')
          : g.weeks ? (g.weeks === 1 ? 'The week is signed' : 'All ' + g.weeks + ' weeks signed') : 'Nothing yet') + '</span></li>';
      }).join('') + (d.office.length ? '<li class="office"><b>Office teams</b><span>' + esc(d.office.join(', ')) + ': nobody has set hours yet, so only clock-ins count</span></li>' : '') + '</ul></section>' +
      '<section class="card pr-dl"><h2>Download for payroll</h2><p class="muted small">Our own Excel template: a summary sheet, hours by week, and notes. No pay, rates or bank details in it.</p>' +
      '<button class="btn primary" type="button" data-x="xlsx">Download Excel</button>' + (waitingGroups.length ? '<p class="warn-text small">Some weeks aren’t signed yet: their hours come from the clock-ins and are marked in the file.</p>' : '') + '</section></div>';
    html += '<section class="card pr-table"><div class="card-head"><input type="search" id="pr-q" placeholder="Search name or team" value="' + esc(s.q) + '" aria-label="Search"><span class="grow"></span><span class="muted small" id="pr-count"></span></div><div id="pr-rows"></div></section>';
    var body = view.querySelector('#pr-body');
    body.innerHTML = html;
    body.onclick = function (e) { if (e.target.closest('[data-x="xlsx"]')) download(); };
    table();
  }
  function rowsFor() {
    var q = s.q.trim().toLowerCase();
    return s.data.rows.filter(function (r) {
      var p = person(r.employee_id);
      return !q || [p ? Y.name(p) : '', p ? p.full_name : '', r.team].join(' ').toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { return (a.team || '~').localeCompare(b.team || '~') || Y.byName(person(a.employee_id) || {}, person(b.employee_id) || {}); });
  }
  function table() {
    var rows = rowsFor(), tot = { rota: 0, worked: 0, hol: 0, sick: 0, unpaid: 0, other: 0, late: 0 };
    rows.forEach(function (r) { tot.rota += r.rota_h; tot.worked += r.worked_h; tot.hol += r.holiday_days; tot.sick += r.sick_days; tot.unpaid += r.unpaid_days; tot.other += r.other_days; tot.late += r.late_days; });
    var dd = function (n) { return n ? Y.num(n) + (n === 1 ? ' day' : ' days') : '–'; };
    view.querySelector('#pr-count').textContent = rows.length + (rows.length === 1 ? ' person' : ' people');
    view.querySelector('#pr-rows').innerHTML = '<div class="scroll"><table class="grid pr"><thead><tr><th>Name</th><th>Team</th><th>Contract</th><th class="r">Rota h</th><th class="r">Worked h</th><th class="r">Holiday</th><th class="r">Sick</th><th class="r">Unpaid</th><th class="r">Other leave</th><th class="r">Late</th></tr></thead><tbody>' +
      rows.map(function (r) {
        var p = person(r.employee_id);
        return '<tr><td><button class="link" type="button" data-person="' + esc(r.employee_id) + '">' + esc(p ? p.full_name || Y.name(p) : 'Someone') + '</button>' +
          (r.unsigned_weeks.length ? '<br><span class="chip warn" title="' + esc(r.unsigned_weeks.map(function (w) { return 'Week of ' + nice(w); }).join(', ')) + '">' +
            (r.unsigned_weeks.length === 1 ? 'Week of ' + esc(nice(r.unsigned_weeks[0])) : r.unsigned_weeks.length + ' weeks') + ' not signed</span>' : '') + '</td>' +
          '<td>' + esc(r.team || '–') + '</td><td class="muted">' + esc(contract(r) || '–') + '</td>' +
          '<td class="r mono">' + (r.rota_h ? h1(r.rota_h) : '–') + '</td><td class="r mono"><b>' + (r.worked_h ? h1(r.worked_h) : '–') + '</b></td><td class="r">' + dd(r.holiday_days) + '</td><td class="r">' + dd(r.sick_days) + '</td>' +
          '<td class="r">' + dd(r.unpaid_days) + '</td><td class="r">' + dd(r.other_days) + '</td><td class="r">' + (r.late_days || '–') + '</td></tr>';
      }).join('') + '</tbody><tfoot><tr><th>All ' + rows.length + '</th><th></th><th></th><th class="r mono">' + h1(tot.rota) + '</th><th class="r mono">' + h1(tot.worked) + '</th><th class="r">' + dd(Y.num(tot.hol)) + '</th>' +
      '<th class="r">' + dd(tot.sick) + '</th><th class="r">' + dd(Y.num(tot.unpaid)) + '</th><th class="r">' + dd(Y.num(tot.other)) + '</th><th class="r">' + (tot.late || '–') + '</th></tr></tfoot></table></div>' +
      '<p class="muted small">Holiday and sickness come from Time off; worked hours come from the signed timesheets.</p>';
  }

  /* ---------- Excel: our own template ---------- */
  function download() {
    var d = s.data; if (!d) return;
    Y.need('/vendor/xlsx.full.min.js').then(function () {
      var X = window.XLSX, rows = rowsFor.call(null);
      var all = d.rows.slice().sort(function (a, b) { return (a.team || '~').localeCompare(b.team || '~') || Y.byName(person(a.employee_id) || {}, person(b.employee_id) || {}); });
      var nm = function (r) { var p = person(r.employee_id); return p ? p.full_name || Y.name(p) : ''; };
      var head = ['Name', 'Employee ID', 'Team', 'Contract', 'Rota hours', 'Worked hours', 'Holiday days', 'Sick days', 'Unpaid days', 'Other leave days', 'Late days', 'Weeks not signed'];
      var sum = [['Payroll hours, ' + label(d.month) + ' (' + d.from + ' to ' + d.to + ')'], ['Hours only. No pay, rates or bank details.'], [], head].concat(all.map(function (r) {
        var p = person(r.employee_id);
        return [nm(r), p ? p.employee_id || '' : '', r.team, contract(r), r.rota_h, r.worked_h, r.holiday_days, r.sick_days, r.unpaid_days, r.other_days, r.late_days, r.unsigned_weeks.map(function (w) { return 'w/c ' + w; }).join(', ')];
      }));
      var weeks = []; for (var w = Y.addDays(d.from, -((Y.dow(d.from) + 6) % 7)); w <= d.to; w = Y.addDays(w, 7)) weeks.push(w);
      var byWeek = [['Worked hours by week (Monday to Sunday), counting only days in ' + label(d.month)], [], ['Name', 'Team'].concat(weeks.map(function (x) { return 'w/c ' + x; })).concat(['Total'])].concat(all.map(function (r) {
        return [nm(r), r.team].concat(weeks.map(function (x) { var v = (r.by_week || {})[x]; return v == null ? '' : v; })).concat([r.worked_h]);
      }));
      var notes = [['Notes'], [], ['Worked hours', 'From the signed-off weekly timesheets. Weeks not signed yet use the clock-ins and are listed in “Weeks not signed”.'],
        ['Rota hours', 'Shifts on the rota, minus breaks.'], ['Holiday, unpaid and other leave', 'Approved time off, split by the weekdays that fall in the month.'],
        ['Sick days', 'Weekdays off sick in the month.'], ['Late days', 'Days they clocked in more than 5 minutes after their shift started.'],
        ['Office teams', 'Teams where nobody has set hours yet (only clock-ins count): ' + d.office.join(', ')], ['Made', new Date().toLocaleString('en-GB') + ' by ' + (Y.me().name || '')]];
      var wb = X.utils.book_new();
      [['Summary', sum, [26, 12, 18, 16, 11, 12, 12, 10, 11, 14, 10, 28]], ['Hours by week', byWeek, null], ['Notes', notes, [22, 90]]].forEach(function (x) {
        var ws = X.utils.aoa_to_sheet(x[1]);
        ws['!cols'] = (x[2] || [26, 18].concat(weeks.map(function () { return 12; })).concat([10])).map(function (n) { return { wch: n }; });
        X.utils.book_append_sheet(wb, ws, x[0]);
      });
      X.writeFile(wb, 'Payroll hours ' + d.month + '.xlsx');
      if (rows.length !== all.length) Y.toast('The file has everyone, not just your search');
    }).catch(function () { Y.toast('Couldn’t make the spreadsheet. Check your connection.'); });
  }

  /* ---------- Pay: locked ---------- */
  function renderPay(el) {
    el.innerHTML = '<div class="pay-locked"><div class="lock-icon">' + Y.icon('pay') + '</div><h1>Pay is locked</h1>' +
      '<p>Pay will show each person’s rate or salary against their payroll hours. Nothing has been put in yet: there are no rates, salaries or bank details anywhere in this app.</p>' +
      '<section class="card"><h2>Before any pay goes in</h2><ul class="checklist">' +
      ['Pay is locked with its own key, separate from everything else (Supabase Vault).', 'Opening Pay needs a 2-step code every time, and it locks again after 15 quiet minutes.',
        'Every look, change and download is logged with who and when.', 'Nothing about pay is saved on phones or in the browser.',
        'Only the people switched on in Admin, Logins and access can open it. HR, managers and the payroll download never see it.',
        'Sameer checks all of the above before anything is uploaded.'].map(function (x) { return '<li><span class="box" aria-hidden="true"></span>' + esc(x) + '</li>'; }).join('') +
      '</ul></section><p class="muted small">Bank details, NI numbers and passports stay in Zite.</p></div>';
  }

  Y.tabs.payroll = { render: render };
  Y.tabs.pay = { render: renderPay };
})();
