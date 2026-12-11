/* Today (HR and admin, made for a computer) and My team (managers, made for a phone): who's in, late, not
 * in yet, away from the shop or off, from today's rotas and clock-ins. "Needs a look" lists what to act on:
 * not in yet (mark them sick), clocked in away or with no location (say it's fine), a missed clock-out
 * yesterday (add the time). Late means more than 5 minutes after the shift started. Refreshes every minute
 * while it's open. My team also shows time off waiting for a decision and last week's timesheet. */
(function () {
  'use strict';
  var Y = window.Y2K, esc = Y.esc;
  var s = { data: null, which: 'today', timer: null, reqs: null, ts: null };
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

  /* ---------- My team: the manager's phone ---------- */
  function extras() {
    s.reqs = null; s.ts = null;
    var y = +Y.today().slice(0, 4);
    Y.api('holidays_get', { year: y }).then(function (r) { s.reqs = r.pending || []; Y.setPending(s.reqs.length); if (s.data) paintTeam(); }).catch(function () { s.reqs = []; });
    var me = Y.me(), g = (me.manage || [])[0], ws = Y.addDays(monday(Y.today()), -7);
    if (g) Y.api('ts_get', { group_id: g, week_start: ws }).then(function (r) { s.ts = r; if (s.data) paintTeam(); }).catch(function () { s.ts = null; });
  }
  function monday(str) { return Y.addDays(str, -((Y.dow(str) + 6) % 7)); }
  function paintTeam() {
    var d = s.data, box = view.querySelector('#t-body'); if (!d || !box) return;
    var groups = d.groups.filter(function (g) { return g.people.length; });
    var all = []; groups.forEach(function (g) { g.people.forEach(function (r) { if (all.indexOf(r) < 0) all.push(r); }); });
    var on = all.filter(function (r) { return r.shift && r.state !== 'off' && r.state !== 'sick'; });
    var inn = all.filter(function (r) { return r.state === 'in' || r.state === 'late' || r.state === 'done'; });
    var title = groups.length === 1 ? groups[0].name : 'My team';
    var html = '<div class="team-head"><h1>' + esc(title) + '</h1><span class="muted">' + esc(longDate(d.today)) + ' · ' + esc(nowHm()) + '</span></div>' +
      '<section class="card team-count"><b>' + inn.length + '</b><span>' + (on.length ? 'of ' + on.length + ' in' : 'in') + '</span><span class="grow"></span><button class="btn small ghost" type="button" data-x="refresh">Refresh</button></section>';
    var needs = d.needs.filter(function (n) { return n.kind !== 'late'; });
    if (needs.length) html += '<section class="card needs"><h2>Needs a look</h2><ul class="need-list">' + needs.map(needHtml).join('') + '</ul></section>';
    html += groups.map(function (g) {
      return '<section class="card team-list">' + (groups.length > 1 ? '<h2>' + esc(g.name) + ' <span class="muted small">' + esc(counts(g)) + '</span></h2>' : '') + '<ul>' +
        g.people.slice().sort(order).map(function (r) {
          var p = person(r.employee_id), l = stateLine(r);
          var sub = r.shift ? r.shift.start + ' to ' + r.shift.end : '';
          if (r.state === 'late' || r.state === 'in') sub += (sub ? ' · ' : '') + 'in at ' + r.first_in;
          var chip = r.state === 'late' ? '<span class="chip warn">' + r.late_min + ' min late</span>' : r.state === 'not_in' ? '<span class="chip bad">Not in yet</span>'
            : r.state === 'off' ? '<span class="chip">' + esc(l.t.charAt(0).toUpperCase() + l.t.slice(1)) + '</span>' : r.state === 'sick' ? '<span class="chip warn">Sick</span>'
            : r.state === 'in' ? '<span class="chip ok">In' + (r.away_m ? ', away' : '') + '</span>' : r.state === 'done' ? '<span class="chip">Gone home</span>' : r.state === 'due' ? '<span class="chip">Later</span>' : '';
          return '<li>' + (p ? Y.avatar(p) : '') + '<div class="tl-main"><button class="link" type="button" data-person="' + esc(r.employee_id) + '">' + esc(p ? Y.name(p) : 'Someone') + '</button><span class="muted small">' + esc(sub) + '</span></div>' + chip + '</li>';
        }).join('') + '</ul></section>';
    }).join('');
    if (!groups.length) html += '<div class="empty-note">Nobody on your published rotas is working today.</div>';
    if (s.reqs && s.reqs.length) {
      var secs = Y.sections();
      html += '<section class="card reqs"><h2>Waiting for you <span class="chip warn">' + s.reqs.length + '</span></h2>' + s.reqs.slice(0, 5).map(function (r) { return Y.requestHtml(r, secs); }).join('') +
        (s.reqs.length > 5 ? '<p><a class="btn small" href="#holiday?view=requests">See all ' + s.reqs.length + '</a></p>' : '') + '</section>';
    }
    if (s.ts) {
      var t = s.ts, rows = t.rows.filter(function (r) { return r.manageable; }), signed = rows.length && rows.every(function (r) { return r.status === 'signed_off'; });
      html += '<a class="card team-ts" href="#timesheets?group=' + esc(t.group.id) + '&week=' + esc(t.week_start) + '"><div><b>Timesheet, week of ' + esc(Y.niceDay(t.week_start)) + '</b>' +
        '<span class="muted small">' + rows.length + (rows.length === 1 ? ' person' : ' people') + (t.checks.length ? ' · ' + t.checks.length + (t.checks.length === 1 ? ' thing' : ' things') + ' to check' : '') + '</span></div>' +
        (signed ? '<span class="chip ok">Signed off</span>' : '<span class="btn small primary">Sign</span>') + '</a>';
    }
    box.innerHTML = html;
    box.onclick = onClick;
  }

  Y.tabs.today = { render: function (el, y) { render(el, y, 'today'); } };
  Y.tabs.team = { render: function (el, y) { render(el, y, 'team'); } };
})();
