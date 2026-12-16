/* Today (HR and admin, made for a computer) and My team (managers, made for a phone): who's in, late, not
 * in yet, away from the shop or off, from today's rotas and clock-ins. "Needs a look" lists what to act on:
 * not in yet (mark them sick), clocked in away or with no location (say it's fine), a missed clock-out
 * yesterday (add the time). Late means more than 5 minutes after the shift started. Refreshes every minute
 * while it's open. My team (below) is the manager's version, with a to-do list and what's coming up. */
(function () {
  'use strict';
  var Y = window.Y2K, esc = Y.esc;
  var s = { data: null, which: 'today', timer: null, reqs: null, ts: null, hols: null, rotas: null };
  var view;

  function render(el, _y, which) {
    view = el; s.which = which || 'today';
    view.innerHTML = '<div class="today-page ' + s.which + '"><div id="t-body"><div class="loading">Loading…</div></div></div>';
    clearInterval(s.timer);
    s.timer = setInterval(function () {
      if (!document.body.contains(view.querySelector('#t-body'))) { clearInterval(s.timer); return; }
      if (!document.hidden) load(true);
    }, 60000);
    load();
    if (s.which === 'team') {
      Y.onDecide(view.querySelector('#t-body'), function () { extras(); });   // once: the box stays, its insides are redrawn
      extras();
    }
  }
  function load(quiet) {
    Y.api('team_today').then(function (r) { s.data = r; paint(); }).catch(function (e) {
      var box = view.querySelector('#t-body');   // gone if they've moved on while it loaded
      if (!quiet && box) box.innerHTML = '<p class="err">' + esc(e.message) + '</p>';
    });
  }
  function person(id) { return Y.state().byId[id]; }
  function groupOf(id) { return (s.data.groups || []).filter(function (g) { return g.people.some(function (p) { return p.employee_id === id; }); })[0]; }
  function nowHm() { var d = new Date(); return Y.pad(d.getHours()) + ':' + Y.pad(d.getMinutes()); }
  function longDate(str) { var d = Y.d0(str); return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + Y.MONTHS[d.getUTCMonth()]; }

  // One person's line: the time they came in, or why not.
  function stateLine(r) {
    var off = r.off && r.off !== 'sick' ? Y.leave(r.off).label.toLowerCase() : '';
    switch (r.state) {
      case 'in': return { t: r.first_in + (r.away_m ? ' · away' : ''), cls: r.away_m ? 'warn' : '' };
      case 'late': return { t: r.first_in + ' · late', cls: 'warn' };
      case 'done': return { t: r.first_in + ' to ' + (r.last_out || '?'), cls: 'muted' };
      case 'not_in': return { t: 'not in', cls: 'bad' };
      case 'due': return { t: 'starts ' + (r.shift ? r.shift.start : ''), cls: 'muted' };
      case 'sick': return { t: 'sick', cls: 'warn' };
      case 'off': return { t: off || 'off', cls: 'muted' };
      default: return { t: '', cls: 'muted' };
    }
  }
  function counts(g) {
    var on = g.people.filter(function (r) { return r.shift && r.state !== 'off' && r.state !== 'sick'; }).length;
    var inn = g.people.filter(function (r) { return r.state === 'in' || r.state === 'late' || r.state === 'done'; }).length;
    return inn < on ? inn + ' of ' + on + ' in' : inn + ' in';
  }

  /* ---------- what needs a look ---------- */
  function needHtml(n) {
    var p = person(n.employee_id), g = groupOf(n.employee_id), who = '<b>' + (p ? Y.personLink(p) : 'Someone') + '</b>' + (g ? ' <span class="muted small">· ' + esc(g.name) + '</span>' : '');
    var head = '', text = '', act = '', cls = '';
    if (n.kind === 'not_in') {
      head = 'Not in yet'; cls = 'bad';
      text = 'Shift started at ' + esc(n.start) + ', ' + esc(mins(n.mins)) + ' ago.';
      act = '<button class="btn small w" type="button" data-sick="' + esc(n.employee_id) + '">Mark as sick</button>';
    } else if (n.kind === 'away') {
      head = Y.far(n.away_m) + ' away'; cls = 'warn';
      text = 'Clocked ' + (n.what === 'out' ? 'out' : 'in') + ' at ' + esc(n.at) + '.' + (n.note ? ' Note: “' + esc(n.note) + '”' : ' No note.');
      act = '<button class="btn small w" type="button" data-fine="' + esc(n.ev) + '">That’s fine</button>';
    } else if (n.kind === 'noloc') {
      head = 'No location'; cls = 'warn';
      text = 'Clocked ' + (n.what === 'out' ? 'out' : 'in') + ' at ' + esc(n.at) + ' without sharing where they were.' + (n.note ? ' Note: “' + esc(n.note) + '”' : '');
      act = '<button class="btn small w" type="button" data-fine="' + esc(n.ev) + '">That’s fine</button>';
    } else if (n.kind === 'no_out') {
      head = 'Yesterday'; cls = 'warn';
      text = 'Clocked in at ' + esc(n.at) + ' but didn’t clock out' + (n.end ? '. Their shift ended at ' + esc(n.end) + '.' : '.');
      act = '<button class="btn small w" type="button" data-fix="' + esc(n.employee_id) + '|' + esc(n.date) + '|' + esc(n.end || '') + '">Add the time</button>';
    } else if (n.kind === 'late') {
      head = n.late_min + ' min late'; cls = 'info';
      text = 'In at ' + esc(n.at) + '. It shows on this week’s timesheet.';
    }
    return '<li class="need ' + cls + '"><div class="need-main"><div>' + who + '</div><div><span class="need-head">' + esc(head) + '</span> ' + text + '</div></div>' + (act ? '<div class="need-act">' + act + '</div>' : '') + '</li>';
  }
  function mins(m) { return m >= 60 ? Math.floor(m / 60) + ' hr ' + (m % 60 ? (m % 60) + ' min' : '') : m + ' minutes'; }
  function onClick(e) {
    var b = e.target.closest('[data-sick],[data-fine],[data-fix],[data-x]'); if (!b) return;
    if (b.hasAttribute('data-sick')) Y.form('sick', { employee_id: b.getAttribute('data-sick'), start_date: Y.today() }, function () { load(); });
    if (b.hasAttribute('data-fine')) Y.clockFine(b.getAttribute('data-fine'), b, function () { load(); });
    if (b.hasAttribute('data-fix')) {
      var x = b.getAttribute('data-fix').split('|');
      Y.fixTime({ employee_id: x[0], date: x[1], kind: 'out', time: x[2], reason: 'Forgot to clock out' }, function () { load(); });
    }
    if (b.getAttribute('data-x') === 'refresh') { b.disabled = true; load(); }
  }

  /* ---------- Today: every shop and the stock room ---------- */
  function paint() {
    if (s.which === 'team') { paintTeam(); return; }
    var d = s.data, c = d.counts, box = view.querySelector('#t-body');
    var needs = d.needs.filter(function (n) { return n.kind !== 'late'; }), late = d.needs.filter(function (n) { return n.kind === 'late'; });
    var html = '<div class="today-head"><div><h1>Today, ' + esc(longDate(d.today)) + '</h1><p class="muted">Who’s in at every shop and team with a rota, from their clock-ins. On time means within 5 minutes of the shift.</p></div>' +
      '<span class="grow"></span><span class="live"><span class="dot"></span>Live · ' + esc(nowHm()) + '</span><button class="btn small ghost" type="button" data-x="refresh">Refresh</button></div>' +
      '<div class="tiles today-tiles">' + tile('in now', c.in, '', '') + tile('late today', c.late, '', c.late ? 'warn' : '') + tile('not in yet', c.not_in, '', c.not_in ? 'bad' : '') +
      tile('clocked in away or with no location', c.away, '', c.away ? 'warn' : '') + tile('off: holiday or sick', c.off, '', '') + '</div>';
    html += '<section class="card needs"><h2>Needs a look' + (needs.length ? ' <span class="chip warn">' + needs.length + '</span>' : '') + '</h2>' +
      (needs.length || late.length ? '<ul class="need-list">' + needs.concat(late).map(needHtml).join('') + '</ul>' : '<p class="muted">Nothing to look at. Everyone on the rota so far is in, on time and at their shop.</p>') + '</section>';
    var groups = d.groups.filter(function (g) { return g.people.length; });
    html += groups.length ? '<div class="today-grid">' + groups.map(function (g) {
      return '<section class="card tg"><div class="tg-head"><b>' + esc(g.name) + '</b><span class="muted">' + esc(counts(g)) + '</span></div><ul class="tg-list">' +
        g.people.slice().sort(order).map(function (r) {
          var p = person(r.employee_id), l = stateLine(r);
          return '<li><button class="link" type="button" data-person="' + esc(r.employee_id) + '">' + esc(p ? Y.name(p) : 'Someone') + '</button><span class="' + l.cls + '">' + esc(l.t) + '</span></li>';
        }).join('') + '</ul></section>';
    }).join('') + '</div>' : '<div class="empty-note">Nobody is on a published rota today. Shifts on draft rotas don’t count until you publish them, because staff can’t see them yet.</div>';
    box.innerHTML = html;
    box.onclick = onClick;
  }
  var RANKS = { not_in: 0, late: 1, in: 2, due: 3, done: 4, sick: 5, off: 6, none: 7 };
  function order(a, b) { return (RANKS[a.state] - RANKS[b.state]) || ((a.first_in || a.shift && a.shift.start || '') < (b.first_in || b.shift && b.shift.start || '') ? -1 : 1); }
  function tile(label, big, small, cls) {
    return '<div class="tile ' + (cls || '') + '"><b>' + esc(String(big)) + '</b><span class="muted small">' + esc(label) + '</span>' + (small ? '<span class="muted small">' + esc(small) + '</span>' : '') + '</div>';
  }

  /* ---------- My team: the manager's phone ----------
   * Who's in (with the time they clocked in, how late and how far from the shop), a to-do list (people
   * not in, clock-ins to check, time off to decide, timesheets to sign off, next month's rota), then
   * what's coming up (time off and birthdays in the next four weeks). */
  function extras() {
    s.reqs = null; s.hols = null; s.ts = null; s.rotas = null;
    var today = Y.today(), y = +today.slice(0, 4), years = [y];
    if (Y.addDays(today, 28).slice(0, 4) !== String(y)) years.push(y + 1);   // late December: January's too
    Promise.all(years.map(function (yr) { return Y.api('holidays_get', { year: yr }); })).then(function (rs) {
      s.reqs = Y.mineOnly(rs[0].pending); Y.setPending(s.reqs.length);
      s.hols = []; rs.forEach(function (r) { s.hols = s.hols.concat(r.holidays || []); });
      if (s.data) paintTeam();
    }).catch(function () { s.reqs = []; s.hols = []; });
    var groups = myGroups(), ws = monday(today);
    // the last two finished weeks of each rota I run
    var weeks = [Y.addDays(ws, -14), Y.addDays(ws, -7)];
    Promise.all(groups.map(function (g) {
      return Promise.all(weeks.map(function (w) { return Y.api('ts_get', { group_id: g.id, week_start: w }).catch(function () { return null; }); }));
    })).then(function (all) { s.ts = [].concat.apply([], all).filter(Boolean); if (s.data) paintTeam(); }).catch(function () { s.ts = []; });
    // next month's rota for each
    var nm = nextMonth(today);
    // only shops build a rota each month; office teams work set hours
    Promise.all(groups.filter(function (g) { return g.rota_mode === 'shifts'; }).map(function (g) { return Y.api('rota_get', { group_id: g.id, month: nm }).then(function (r) { return { g: g, period: r.period, n: (r.shifts || []).length }; }).catch(function () { return { g: g, period: null, n: 0 }; }); }))
      .then(function (rs) { s.rotas = rs; if (s.data) paintTeam(); });
  }
  function myGroups() {
    var ids = Y.me().manage || [];
    return (Y.state().groups || []).filter(function (g) { return ids.indexOf(g.id) >= 0; });
  }
  function nextMonth(d) { var y = +d.slice(0, 4), m = +d.slice(5, 7); return m === 12 ? (y + 1) + '-01' : y + '-' + Y.pad(m + 1); }
  function monday(str) { return Y.addDays(str, -((Y.dow(str) + 6) % 7)); }

  // One person on today's list: name, their shift, when they clocked in, and flags for late and distance.
  function personRow(r) {
    var p = person(r.employee_id), chips = [], sub = [];
    if (r.shift) sub.push(r.shift.start + ' to ' + r.shift.end);
    if (r.first_in) sub.push('in at ' + r.first_in + (r.state === 'done' && r.last_out ? ', out at ' + r.last_out : ''));
    if (r.state === 'late') chips.push('<span class="chip warn">' + r.late_min + ' min late</span>');
    else if (r.state === 'in' || r.state === 'done') chips.push(r.late_min ? '<span class="chip warn">' + r.late_min + ' min late</span>' : '<span class="chip ok">On time</span>');
    else if (r.state === 'not_in') chips.push('<span class="chip bad">Not in yet</span>');
    else if (r.state === 'due') chips.push('<span class="chip">Starts ' + esc(r.shift ? r.shift.start : '') + '</span>');
    else if (r.state === 'sick') chips.push('<span class="chip warn">Sick</span>');
    else if (r.state === 'off') { var l = stateLine(r).t; chips.push('<span class="chip">' + esc(l.charAt(0).toUpperCase() + l.slice(1)) + '</span>'); }
    if (r.first_in) {
      if (r.away_m != null) chips.push('<span class="chip warn">' + esc(Y.far(r.away_m)) + ' away</span>');
      else if (r.noloc) chips.push('<span class="chip warn">No location</span>');
      else if (r.dist_m != null) chips.push('<span class="chip muted-chip">' + esc(Y.far(r.dist_m)) + ' from shop</span>');
      if (r.offline) chips.push('<span class="chip">No signal</span>');
    }
    if (r.state === 'done') chips.push('<span class="chip">Gone home</span>');
    return '<li>' + (p ? Y.avatar(p) : '') + '<div class="tl-main"><button class="link" type="button" data-person="' + esc(r.employee_id) + '">' + esc(p ? Y.name(p) : 'Someone') + '</button>' +
      '<span class="muted small">' + esc(sub.join(' · ')) + '</span>' + (r.note ? '<span class="small tl-note">“' + esc(r.note) + '”</span>' : '') + '</div><div class="tl-chips">' + chips.join('') + '</div></li>';
  }

  function todoHtml(d) {
    var items = [], secs = Y.sections();
    d.needs.filter(function (n) { return n.kind !== 'late'; }).forEach(function (n) { items.push(needHtml(n)); });
    if (s.reqs && s.reqs.length) {
      items.push('<li class="todo-sec"><div class="todo-head"><b>Time off to decide</b><span class="chip warn">' + s.reqs.length + '</span></div>' +
        s.reqs.slice(0, 3).map(function (r) { return Y.requestHtml(r, secs); }).join('') +
        (s.reqs.length > 3 ? '<a class="btn small" href="#holiday?view=requests">See all ' + s.reqs.length + '</a>' : '') + '</li>');
    }
    (s.ts || []).forEach(function (t) {
      var rows = t.rows.filter(function (r) { return r.manageable; });
      if (!rows.length || rows.every(function (r) { return r.status === 'signed_off'; })) return;
      var left = rows.filter(function (r) { return r.status !== 'signed_off'; }).length;
      items.push('<li class="todo-row"><a href="#timesheets?group=' + esc(t.group.id) + '&week=' + esc(t.week_start) + '"><div><b>Sign off ' + esc(t.group.name) + ', week of ' + esc(Y.niceDay(t.week_start)) + '</b>' +
        '<span class="muted small">' + left + ' of ' + rows.length + (rows.length === 1 ? ' person' : ' people') + ' to sign' + (t.checks.length ? ' · ' + t.checks.length + (t.checks.length === 1 ? ' thing' : ' things') + ' to check' : '') + '</span></div><span class="btn small primary">Sign</span></a></li>');
    });
    var pol = Y.state().policy || {}, today = Y.today(), nm = nextMonth(today), month = Y.MONTHS[+nm.slice(5, 7) - 1];
    var built = today.slice(0, 8) + Y.pad(pol.rota_built_day || 20), pub = today.slice(0, 8) + Y.pad(pol.rota_publish_day || 25);
    (s.rotas || []).forEach(function (x) {
      var st = x.period && x.period.status, done = st === 'published';
      if (done) return;
      var when = today <= built ? 'build by ' + Y.niceDay(built) + ', publish by ' + Y.niceDay(pub) : today <= pub ? 'publish by ' + Y.niceDay(pub) : 'was due ' + Y.niceDay(pub);
      var late = today > pub, left = Y.daysBetween(today, today <= built ? built : pub);
      items.push('<li class="todo-row"><a href="#rota?group=' + esc(x.g.id) + '&month=' + esc(nm) + '"><div><b>' + esc(x.g.name) + ' ' + esc(month) + ' rota</b>' +
        '<span class="muted small">' + (x.n ? 'Started, not published yet' : 'Not started') + ' · ' + esc(when) + '</span></div><span class="chip ' + (late ? 'bad' : left <= 3 ? 'warn' : '') + '">' +
        (late ? 'Late' : left === 0 ? 'Due today' : left + (left === 1 ? ' day' : ' days') + ' left') + '</span></a></li>');
    });
    var loading = s.reqs === null || s.ts === null || s.rotas === null;
    return '<section class="card todo"><h2>To do' + (items.length ? ' <span class="chip warn">' + items.length + '</span>' : '') + '</h2>' +
      (items.length ? '<ul class="need-list todo-list">' + items.join('') + '</ul>' : '<p class="muted">' + (loading ? 'Checking…' : 'Nothing to do. You’re all caught up.') + '</p>') + '</section>';
  }

  function comingHtml() {
    var today = Y.today(), end = Y.addDays(today, 28), st = Y.state(), mine = {};
    (Y.me().team || []).forEach(function (id) { mine[id] = true; });
    var hols = (s.hols || []).filter(function (h) { return mine[h.employee_id] && h.end_date >= today && h.start_date <= end; })
      .sort(function (a, b) { return a.start_date < b.start_date ? -1 : 1; });
    var bdays = Object.keys(mine).map(function (id) { return st.byId[id]; }).filter(function (p) { return p && Y.live(p) && p.birthday_day && p.birthday_month; }).map(function (p) {
      var y = +today.slice(0, 4), d = y + '-' + Y.pad(p.birthday_month) + '-' + Y.pad(p.birthday_day);
      if (d < today) d = (y + 1) + '-' + Y.pad(p.birthday_month) + '-' + Y.pad(p.birthday_day);
      return { p: p, d: d };
    }).filter(function (x) { return x.d <= end; }).sort(function (a, b) { return a.d < b.d ? -1 : 1; });
    var holHtml = hols.length ? hols.map(function (h) {
      var p = st.byId[h.employee_id], on = h.start_date <= today;
      return '<li>' + (p ? Y.avatar(p) : '') + '<div class="tl-main"><button class="link" type="button" data-person="' + esc(h.employee_id) + '">' + esc(p ? Y.name(p) : 'Someone') + '</button>' +
        '<span class="muted small">' + esc(Y.leave(h.leave_key || h.type).label) + ' · ' + esc(on ? 'off until ' + Y.niceDay(h.end_date) : Y.niceRange(h.start_date, h.end_date)) + '</span></div>' + (on ? '<span class="chip">Off now</span>' : '') + '</li>';
    }).join('') : '<li class="muted small">' + (s.hols === null ? 'Checking…' : 'No time off booked in the next four weeks.') + '</li>';
    var bHtml = bdays.length ? bdays.map(function (x) {
      return '<li>' + Y.avatar(x.p) + '<div class="tl-main"><button class="link" type="button" data-person="' + esc(x.p.id) + '">' + esc(Y.name(x.p)) + '</button><span class="muted small">' + esc(x.d === today ? 'Today' : Y.niceDay(x.d)) + '</span></div>' + (x.d === today ? '<span class="chip ok">Today</span>' : '') + '</li>';
    }).join('') : '<li class="muted small">No birthdays in the next four weeks.</li>';
    return '<section class="card team-list coming"><h2>Time off coming up</h2><ul>' + holHtml + '</ul><h2>Birthdays coming up</h2><ul>' + bHtml + '</ul></section>';
  }

  function paintTeam() {
    var d = s.data, box = view.querySelector('#t-body'); if (!d || !box) return;
    var groups = d.groups.filter(function (g) { return g.people.length; });
    var all = []; groups.forEach(function (g) { g.people.forEach(function (r) { if (all.indexOf(r) < 0) all.push(r); }); });
    var on = all.filter(function (r) { return r.shift && r.state !== 'off' && r.state !== 'sick'; });
    var inn = all.filter(function (r) { return r.state === 'in' || r.state === 'late' || r.state === 'done'; });
    var late = all.filter(function (r) { return r.late_min > 0; }).length, away = all.filter(function (r) { return r.away_m != null || r.noloc; }).length;
    var title = groups.length === 1 ? groups[0].name : 'My team';
    var html = '<div class="team-head"><h1>' + esc(title) + '</h1><span class="muted">' + esc(longDate(d.today)) + ' · ' + esc(nowHm()) + '</span></div>' +
      '<section class="card team-count"><b>' + inn.length + '</b><span>' + (on.length ? 'of ' + on.length + ' in' : 'in') + '</span>' +
      (late ? '<span class="chip warn">' + late + ' late</span>' : '') + (away ? '<span class="chip warn">' + away + ' away</span>' : '') +
      '<span class="grow"></span><button class="btn small ghost" type="button" data-x="refresh">Refresh</button></section>';
    html += todoHtml(d);
    html += groups.map(function (g) {
      return '<section class="card team-list"><h2>' + (groups.length > 1 ? esc(g.name) + ' <span class="muted small">' + esc(counts(g)) + '</span>' : 'Who’s in today') + '</h2><ul>' +
        g.people.slice().sort(order).map(personRow).join('') + '</ul></section>';
    }).join('');
    if (!groups.length) html += '<div class="empty-note">Nobody on your published rotas is working today.</div>';
    html += comingHtml();
    box.innerHTML = html;
    box.onclick = onClick;
  }

  Y.tabs.today = { render: function (el, y) { render(el, y, 'today'); } };
  Y.tabs.team = { render: function (el, y) { render(el, y, 'team'); } };
})();
