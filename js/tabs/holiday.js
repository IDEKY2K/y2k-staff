/* Time off tab. Holidays, other leave and sickness for everyone, in four views:
 *  Requests  what people have asked for, oldest first (first come, first served), with the checks from the
 *            managers' manual: allowance, deadline, the blackout, who else is off, rota days, weekends.
 *  Calendar  a month wall chart grouped by shop and team, with bank holidays. Tap a day to book time off.
 *  Balances  each person's allowance, taken, booked, asked and left for the year (1 Jan to 31 Dec).
 *  Sickness  sick days this year and the back-to-work chats still to do. Dates only, never reasons.
 * Approved time off shows on every rota straight away. */
(function () {
  'use strict';
  var Y = window.Y2K, esc = Y.esc;
  var DOW1 = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  var s = { view: '', month: '', filter: '', person: '', data: {} };   // data: year -> holidays_get result
  var view;

  var addDays = Y.addDays, d0 = Y.d0, num = Y.num;
  function shiftMonth(m, n) { var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + n; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + '-' + Y.pad(mo + 1); }
  function monthDays(m) { var out = [], d = m + '-01'; while (d.slice(0, 7) === m) { out.push(d); d = addDays(d, 1); } return out; }
  function nice(str) { var d = d0(str); return d.getUTCDate() + ' ' + Y.MON[d.getUTCMonth()]; }

  /* ---------- data ---------- */
  function year() { return +s.month.slice(0, 4); }
  function D() { return s.data[year()] || { holidays: [], sickness: [], allowances: [], pending: [], recent: [] }; }
  function load(force) {
    var y = year();
    if (s.data[y] && !force) { paint(); return; }
    var body = view.querySelector('#h-body');
    if (!s.data[y]) body.innerHTML = '<div class="loading">Loading…</div>';
    Y.api('holidays_get', { year: y }).then(function (r) {
      s.data[y] = r;
      if (y === +Y.today().slice(0, 4) || force) Y.setPending(Y.mineOnly(r.pending).length);
      if (year() === y) paint();
    }).catch(function (e) { body.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; });
  }
  function reload() { s.data = {}; load(true); }
  function allowanceRow(pid) { return D().allowances.filter(function (a) { return a.employee_id === pid; })[0]; }
  function allowance(pid) { var x = allowanceRow(pid); return x && x.days != null ? Number(x.days) : null; }
  function mine(list, pid) { return list.filter(function (h) { return h.employee_id === pid; }); }
  // A person's year: taken (up to today), booked (later), asked (waiting), left, other leave and sick days.
  function balance(p, y) {
    var t = Y.today(), d = D(), hol = mine(d.holidays, p.id);
    var sp = split(hol, y, t), taken = sp.taken, booked = sp.ahead, all = taken + booked;
    var asked = Y.usedDays(mine(d.pending || [], p.id), y);
    var bhPast = Y.bhUsed(p, y, true), bhAhead = Y.bhUsed(p, y, false);
    var al = allowance(p.id);
    var other = hol.filter(function (h) { return !Y.leave(Y.typeOf(h)).allowance; }).reduce(function (n, h) { return n + Number(h.days || 0); }, 0);
    return {
      allowance: al, taken: num(taken + bhPast), booked: num(booked + bhAhead), asked: num(asked),
      left: al == null ? null : num(al - all - bhPast - bhAhead), other: num(other), sick: Y.sickDays(mine(d.sickness, p.id), y)
    };
  }

  // Holiday days in the year split into taken (up to today) and still to come, spread over each booking's weekdays.
  function split(list, y, t) {
    var a = y + '-01-01', b = y + '-12-31', taken = 0, ahead = 0;
    list.filter(function (h) { return Y.leave(Y.typeOf(h)).allowance; }).forEach(function (h) {
      var from = h.start_date < a ? a : h.start_date, to = h.end_date > b ? b : h.end_date;
      if (from > to) return;
      var all = Y.weekdays(h.start_date, h.end_date), days = Number(h.days || 0);
      if (!all) { if (h.start_date <= t) taken += days; else ahead += days; return; }
      var per = days / all, upto = to < t ? to : t, past = from <= upto ? Y.weekdays(from, upto) : 0;
      taken += per * past; ahead += per * (Y.weekdays(from, to) - past);
    });
    return { taken: taken, ahead: ahead };
  }

  /* ---------- page ---------- */
  // Managers see their own team here (HR and admin everyone); staff get their own time off, from My page.
  function render(el) {
    if (Y.rank() < 1) {
      el.innerHTML = '<div class="loading">Loading…</div>';
      Y.need('/js/tabs/me.js').then(function () { Y.tabs.me.renderTimeOff(el); }).catch(function (e) { el.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; });
      return;
    }
    view = el;
    var q = Y.hashQuery();
    if (!s.month) s.month = Y.today().slice(0, 7);
    if (/^(requests|calendar|balances|sickness)$/.test(q.view || '')) s.view = q.view;
    if (!s.view) s.view = Y.state().pending ? 'requests' : 'calendar';
    s.person = q.person && Y.state().byId[q.person] ? q.person : '';
    if (s.person) { s.filter = ''; if (s.view === 'requests' || s.view === 'sickness') s.view = 'calendar'; }
    var opts = '<option value="">Everyone</option><option value="shops"' + (s.filter === 'shops' ? ' selected' : '') + '>All shops</option><option value="office"' + (s.filter === 'office' ? ' selected' : '') + '>Head office</option>' +
      Y.mySections().map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === s.filter ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('');
    view.innerHTML =
      '<div class="bar rota-bar">' +
      '<div class="seg" role="group" aria-label="View">' + [['requests', 'Requests'], ['calendar', 'Calendar'], ['balances', 'Balances'], ['sickness', 'Sickness']].map(function (v) {
        return '<button type="button" data-view="' + v[0] + '" aria-pressed="' + (s.view === v[0]) + '">' + v[1] + (v[0] === 'requests' ? ' <span class="badge" id="h-badge"' + (Y.state().pending ? '' : ' hidden') + '>' + Y.state().pending + '</span>' : '') + '</button>';
      }).join('') + '</div>' +
      '<select id="h-filter" aria-label="Show">' + opts + '</select>' +
      '<div class="monthnav"><button class="btn small ghost" id="h-prev" type="button" aria-label="Back">‹</button><b id="h-month"></b><button class="btn small ghost" id="h-next" type="button" aria-label="Forward">›</button></div>' +
      '<span class="grow"></span>' +
      '<button class="btn small w" type="button" id="h-sick">Add sick day</button>' +
      '<button class="btn small primary w" type="button" id="h-add">Add time off</button>' +
      '</div><div id="h-person"></div><div id="h-body"></div>';
    view.querySelector('.seg').onclick = function (e) {
      var b = e.target.closest('[data-view]'); if (!b) return;
      s.view = b.getAttribute('data-view'); setHash(); paint();
    };
    view.querySelector('#h-filter').onchange = function (e) { s.filter = e.target.value; paint(); };
    view.querySelector('#h-prev').onclick = function () { step(-1); };
    view.querySelector('#h-next').onclick = function () { step(1); };
    view.querySelector('#h-add').onclick = function () { Y.form('holiday', s.person ? { employee_id: s.person } : {}, done); };
    view.querySelector('#h-sick').onclick = function () { Y.form('sick', s.person ? { employee_id: s.person } : {}, done); };
    view.querySelector('#h-body').onclick = onBody;
    view.querySelector('#h-person').onclick = function (e) { if (e.target.closest('[data-x="clear"]')) { s.person = ''; setHash(); paint(); } };
    Y.onDecide(view.querySelector('#h-body'), function () { load(true); });
    setHash();
    load();
  }
  function step(n) { s.month = s.view === 'balances' || s.view === 'sickness' ? (year() + n) + s.month.slice(4) : shiftMonth(s.month, n); load(); }
  function setHash() {
    var h = '#holiday?view=' + s.view + (s.person ? '&person=' + s.person : '');
    if (location.hash !== h) history.replaceState(null, '', h);
  }
  function done() { reload(); }

  function inFilter(sec) {
    if (!s.filter) return true;
    if (s.filter === 'shops') return sec.kind === 'shop';
    if (s.filter === 'office') return sec.kind !== 'shop';
    return sec.id === s.filter;
  }

  function paint() {
    Array.prototype.forEach.call(view.querySelectorAll('[data-view]'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-view') === s.view)); });
    var badge = view.querySelector('#h-badge'); if (badge) { badge.textContent = Y.state().pending; badge.hidden = !Y.state().pending; }
    var yearly = s.view === 'balances' || s.view === 'sickness';
    view.querySelector('#h-month').textContent = yearly ? String(year()) : Y.MONTHS[+s.month.slice(5, 7) - 1] + ' ' + s.month.slice(0, 4);
    view.querySelector('.monthnav').hidden = s.view === 'requests';
    view.querySelector('#h-filter').hidden = !!s.person;
    paintPerson();
    if (s.view === 'requests') paintRequests();
    else if (s.view === 'balances') paintBalances();
    else if (s.view === 'sickness') paintSickness();
    else paintCalendar();
  }

  // When opened from someone's profile: their year at a glance and every booking.
  function paintPerson() {
    var box = view.querySelector('#h-person'), p = Y.state().byId[s.person];
    if (!p) { box.innerHTML = ''; return; }
    var y = year(), b = balance(p, y), d = D();
    var list = mine(d.holidays, p.id).concat(mine(d.pending || [], p.id).map(function (h) { return Object.assign({ status: 'requested' }, h); }))
      .sort(function (a, c) { return a.start_date < c.start_date ? -1 : 1; });
    box.innerHTML = '<section class="card person-card"><div class="pc-head">' + Y.avatar(p) + '<div><b>' + Y.personLink(p) + '</b><div class="muted small">' + esc([p.job_title, p.location].filter(Boolean).join(' · ')) + '</div></div><span class="grow"></span>' +
      '<button class="btn small ghost" type="button" data-x="clear">Show everyone</button></div>' +
      '<div class="mini-tiles">' + mini('Allowance', b.allowance == null ? '–' : num(b.allowance)) + mini('Taken', b.taken) + mini('Booked', b.booked) + mini('Asked', b.asked) +
      mini('Left', b.left == null ? '–' : b.left, b.left != null && b.left < 0 ? 'bad' : '') + mini('Other leave', b.other) + mini('Sick days', b.sick) + '</div>' +
      (list.length ? '<ul class="me-list">' + list.map(function (h) {
        var chip = h.status === 'requested' ? '<span class="chip warn">Asked</span>' : '<span class="chip ok">Approved</span>';
        return '<li><div><b>' + esc(Y.niceRange(h.start_date, h.end_date)) + '</b> <span class="muted">' + esc(Y.days1(h.days)) + ' · ' + esc(Y.leave(Y.typeOf(h)).label) + '</span>' +
          (h.note ? '<div class="muted small">“' + esc(h.note) + '”</div>' : '') + '</div><span class="grow"></span>' + chip +
          (h.status === 'approved' ? '<button class="btn small ghost w" type="button" data-open="hol:' + esc(h.id) + '">Change</button>' : '') + '</li>';
      }).join('') + '</ul>' : '<p class="muted">Nothing booked in ' + y + '.</p>') + '</section>';
  }
  function mini(k, v, cls) { return '<div class="mini ' + (cls || '') + '"><b>' + esc(String(v)) + '</b><span>' + esc(k) + '</span></div>'; }

  /* ---------- requests ---------- */
  function paintRequests() {
    var d = D(), secs = Y.sections(), pol = Y.state().policy;
    var shown = {}; Y.mySections().filter(inFilter).forEach(function (x) { x.people.forEach(function (p) { shown[p.id] = 1; }); });
    var waiting = (d.pending || []).filter(function (r) { return !s.filter || shown[r.employee_id]; })
      .sort(function (a, b) { return (a.requested_at || '') < (b.requested_at || '') ? -1 : 1; });
    var recent = (d.recent || []).filter(function (r) { return !s.filter || shown[r.employee_id]; });
    var html = '<div class="req-layout"><div>';
    // yours to decide (your direct reports), then the ones further down your line that their own manager decides
    var own = Y.mineOnly(waiting), step = waiting.filter(function (r) { return r.mine === false; });
    html += own.length ? '<section class="card reqs"><h2>Waiting for you <span class="chip warn">' + own.length + '</span><span class="grow"></span><span class="muted small">Oldest first: first come, first served</span></h2>' +
      own.map(function (r) { return Y.requestHtml(r, secs); }).join('') + '</section>'
      : '<div class="empty-note">Nothing waiting for you. Requests from the people who report to you show up here and above each rota.</div>';
    if (step.length) html += '<details class="card reqs step"><summary><h2>With their own manager <span class="chip">' + step.length + '</span><span class="muted small">people further down your line: you can step in</span></h2></summary>' +
      step.map(function (r) { return Y.requestHtml(r, secs); }).join('') + '</details>';
    if (recent.length) {
      html += '<section class="card decided"><h2>Decided in the last 45 days</h2><ul class="dec-list">' + recent.map(function (r) {
        var p = Y.state().byId[r.employee_id];
        return '<li><div><b>' + (p ? Y.personLink(p) : 'Someone') + '</b> <span class="muted">' + esc(Y.leave(Y.typeOf(r)).label.toLowerCase()) + '</span> ' + esc(Y.niceRange(r.start_date, r.end_date)) +
          ' <span class="muted small">' + esc(Y.days1(r.days)) + '</span>' +
          (r.decision_note ? '<div class="muted small">Reason given: “' + esc(r.decision_note) + '”</div>' : '') + '</div><span class="grow"></span>' +
          (r.status === 'approved' ? '<span class="chip ok">Approved</span>' : '<span class="chip bad">Declined</span>') +
          '<span class="muted small nowrap">' + esc(r.decided_by || '') + (r.decided_at ? ', ' + esc(Y.ago(r.decided_at)) : '') + '</span></li>';
      }).join('') + '</ul></section>';
    }
    html += '</div><aside class="card rulebook"><h2>The rules</h2><ul>' +
      '<li>Ask by the <b>' + ordinal(pol.deadline_day || 10) + '</b> of the month before, so rotas can be built by the ' + ordinal(pol.rota_built_day || 20) + ' and published by the ' + ordinal(pol.rota_publish_day || 25) + '.</li>' +
      '<li>Shops: <b>' + (pol.max_off_store || 1) + '</b> person off per shop at a time' + (pol.max_off_retail ? ', and generally ' + pol.max_off_retail + ' across all shops' : '') + '.' + (pol.escalate_to ? ' Exceptions go to the ' + esc(pol.escalate_to) + '.' : '') + '</li>' +
      (pol.blackout_from ? '<li>' + esc(Y.blackoutName()) + ': no shop holiday from <b>' + esc(Y.blackoutLabel()) + '</b>.</li>' : '') +
      '<li>First come, first served. Reply within <b>' + (pol.decide_within_days || 7) + ' days</b>, and always give the real reason for a no.</li>' +
      '<li>Full time is <b>' + (pol.ft_days || 28) + ' days</b> a year' + (pol.office_bank_holidays ? ', and office staff’s bank holidays come out of it' : '') + '; part time is pro rata. The year runs 1 January to 31 December and unused days don’t carry over.</li>' +
      (pol.escalate_to ? '<li>Unpaid leave, compassionate leave and requests from shop managers go to the ' + esc(pol.escalate_to) + '.</li>' : '') +
      '<li>Sickness isn’t holiday. After any sickness, have a back-to-work chat.</li></ul>' +
      '<p class="muted small">Change these in Admin, Holiday rules.</p></aside></div>';
    view.querySelector('#h-body').innerHTML = html;
  }
  function ordinal(n) { return n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'); }

  /* ---------- calendar ---------- */
  function paintCalendar() {
    var dates = monthDays(s.month), t = Y.today(), y = year(), d = D();
    var mark = {};
    function put(list, kind) {
      list.forEach(function (h) {
        var e = h.end_date || (t > dates[dates.length - 1] ? dates[dates.length - 1] : t < dates[0] ? dates[0] : t);
        for (var x = h.start_date; x <= e; x = addDays(x, 1)) if (x.slice(0, 7) === s.month) {
          var k = h.employee_id + '|' + x;
          if (kind === 'ask' && mark[k]) continue;
          mark[k] = { kind: kind, id: h.id, type: Y.typeOf(h) };
        }
      });
    }
    put(d.holidays, 'hol'); put(d.sickness, 'sick'); put(d.pending || [], 'ask');
    var secs = Y.mySections().filter(function (x) { return s.person ? x.ids[s.person] : inFilter(x); });
    var hr = Y.rank() >= 2 && !Y.viewing(), meId = Y.state().me_id, admin = Y.rank() >= 3 && !Y.viewing();
    var head = '<tr><th class="nm">Name</th>' + dates.map(function (x) {
      var w = d0(x).getUTCDay(), bh = Y.bankHoliday(x);
      return '<th class="' + (w % 6 === 0 ? 'we' : '') + (x === t ? ' now' : '') + (bh ? ' bh' : '') + '"' + (bh ? ' title="' + esc(bh) + '"' : '') + '>' + DOW1[w] + '<small>' + +x.slice(8) + '</small></th>';
    }).join('') + '<th class="sum" title="Holiday taken and booked in ' + y + '">Used</th><th class="sum" title="Holiday left in ' + y + '">Left</th><th class="sum" title="Sick days in ' + y + '">Sick</th></tr>';
    var html = '<p class="muted small daynote">Tap a day to book time off for someone, or a booked day to change it. Used and left count all of ' + y + ' (1 January to 31 December).</p>' +
      '<div class="scroll hgrid"><table class="hol"><thead>' + head + '</thead>';
    secs.forEach(function (sec) {
      var people = s.person ? sec.people.filter(function (p) { return p.id === s.person; }) : sec.people;
      html += '<tbody><tr class="sec"><th colspan="' + (dates.length + 4) + '">' + esc(sec.name) + '</th></tr>';
      people.forEach(function (p) {
        var b = balance(p, y), usual = Y.usualDays(p);
        html += '<tr><td class="nm"><button class="link" type="button" data-person="' + esc(p.id) + '">' + esc(Y.name(p)) + '</button></td>' + dates.map(function (x) {
          var m = mark[p.id + '|' + x], w = d0(x).getUTCDay(), bh = Y.bankHoliday(x);
          var cls = (w % 6 === 0 ? 'we' : '') + (x === t ? ' now' : '') + (bh && usual && usual.indexOf(w) >= 0 ? ' bhday' : '');
          if (m) {
            var label = m.kind === 'sick' ? 'S' : m.kind === 'ask' ? '?' : Y.leave(m.type).short;
            var kcls = m.kind === 'hol' && !Y.leave(m.type).allowance ? 'leave' : m.kind;
            return '<td class="' + cls + ' ' + kcls + '"><button type="button" data-open="' + m.kind + ':' + esc(m.id) + '" title="' + esc((m.kind === 'sick' ? 'Sick' : m.kind === 'ask' ? 'Asked for: ' + Y.leave(m.type).label : Y.leave(m.type).label) + ', ' + Y.name(p) + ' ' + nice(x)) + '">' + label + '</button></td>';
          }
          if (Y.viewing() || (p.id === meId && !admin)) return '<td class="' + cls + '"' + (bh ? ' title="' + esc(bh) + '"' : '') + '></td>';
          return '<td class="' + cls + '"><button type="button" data-new="' + esc(p.id) + '|' + x + '" aria-label="Book time off for ' + esc(Y.name(p) + ' on ' + nice(x)) + '"' + (bh ? ' title="' + esc(bh) + '"' : '') + '></button></td>';
        }).join('') +
          '<td class="sum">' + (num(b.taken + b.booked) || '–') + '</td>' +
          '<td class="sum">' + (hr ? '<button class="link' + (b.left != null && b.left < 0 ? ' neg' : '') + '" type="button" data-allow="' + esc(p.id) + '" title="Set ' + esc(Y.name(p)) + '’s allowance for ' + y + '">' + (b.left == null ? 'Set' : b.left) + '</button>'
            : '<span class="' + (b.left != null && b.left < 0 ? 'neg' : '') + '">' + (b.left == null ? '–' : b.left) + '</span>') + '</td>' +
          '<td class="sum">' + (b.sick || '–') + '</td></tr>';
      });
      html += '</tbody>';
    });
    html += '</table></div><p class="muted small legend-line"><span class="key hol">H</span> holiday <span class="key leave">D</span> day off or other leave <span class="key ask">?</span> asked for <span class="key sick">S</span> sick <span class="key bh">BH</span> bank holiday</p>';
    view.querySelector('#h-body').innerHTML = html;
  }

  /* ---------- balances ---------- */
  function paintBalances() {
    var y = year(), secs = Y.mySections().filter(function (x) { return s.person ? x.ids[s.person] : inFilter(x); }), missing = 0;
    var hr = Y.rank() >= 2 && !Y.viewing(), admin = Y.rank() >= 3 && !Y.viewing();
    var html = '<div class="bal-head"><p class="muted small">Holiday for ' + y + '. Taken is up to today; booked is approved and still to come; asked is waiting for a decision. ' +
      (Y.state().policy.office_bank_holidays ? 'Bank holidays on an office worker’s usual days count as taken. ' : '') + 'Other leave (days off, unpaid, compassionate) doesn’t use the allowance.</p>' +
      (admin ? '<button class="btn small" type="button" data-x="apply">Fill in missing allowances</button>' : '') + '</div>' +
      '<div class="scroll"><table class="grid bal"><thead><tr><th>Name</th><th>Pattern</th><th class="r">Allowance</th><th class="r">Taken</th><th class="r">Booked</th><th class="r">Asked</th><th class="r">Left</th><th class="r">Other leave</th><th class="r">Sick days</th></tr></thead>';
    secs.forEach(function (sec) {
      var people = s.person ? sec.people.filter(function (p) { return p.id === s.person; }) : sec.people;
      html += '<tbody><tr class="sec"><th colspan="9">' + esc(sec.name) + '</th></tr>' + people.map(function (p) {
        var b = balance(p, y), a = allowanceRow(p.id), dpw = Y.daysPerWeek(p);
        if (b.allowance == null) missing++;
        var src = a && a.updated_by && /^Policy/.test(a.updated_by) ? ' <span class="chip" title="' + esc(a.updated_by) + '">policy</span>' : '';
        return '<tr><td><button class="link" type="button" data-person="' + esc(p.id) + '">' + esc(Y.name(p)) + '</button></td>' +
          '<td class="muted">' + esc([p.working_pattern === 'Full-time' ? 'Full time' : p.working_pattern === 'Part-time' ? 'Part time' : '', dpw ? num(dpw) + ' days' : ''].filter(Boolean).join(', ') || '–') + '</td>' +
          '<td class="r">' + (hr ? '<button class="link" type="button" data-allow="' + esc(p.id) + '">' + (b.allowance == null ? 'Set' : num(b.allowance)) + '</button>' + src : (b.allowance == null ? '–' : num(b.allowance))) + '</td>' +
          '<td class="r">' + (b.taken || '–') + '</td><td class="r">' + (b.booked || '–') + '</td><td class="r">' + (b.asked ? '<span class="warn-text">' + b.asked + '</span>' : '–') + '</td>' +
          '<td class="r"><b' + (b.left != null && b.left < 0 ? ' class="neg"' : '') + '>' + (b.left == null ? '–' : b.left) + '</b></td>' +
          '<td class="r">' + (b.other || '–') + '</td><td class="r">' + (b.sick || '–') + '</td></tr>';
      }).join('') + '</tbody>';
    });
    html += '</table></div>' + (missing ? '<p class="muted small">' + missing + ' ' + (missing === 1 ? 'person has' : 'people have') + ' no allowance for ' + y + '. ' +
      (admin ? 'Fill in missing allowances sets full-timers to the policy and part-timers from their days a week; anyone without days a week is skipped.' : 'HR sets allowances.') + '</p>' : '');
    view.querySelector('#h-body').innerHTML = html;
  }

  /* ---------- sickness ---------- */
  function paintSickness() {
    var y = year(), t = Y.today(), d = D(), shown = {};
    Y.mySections().filter(inFilter).forEach(function (x) { x.people.forEach(function (p) { shown[p.id] = 1; }); });
    var list = d.sickness.filter(function (k) { return (!s.filter || shown[k.employee_id]) && (!s.person || k.employee_id === s.person); })
      .sort(function (a, b) { return a.start_date < b.start_date ? 1 : -1; });
    var now = list.filter(function (k) { return !k.end_date || k.end_date >= t; });
    var todo = list.filter(function (k) { return k.end_date && k.end_date < t && !k.rtw_done; });
    var html = '<div class="tiles">' + tile('Off sick now', now.length, now.length ? 'check in with them' : 'nobody', now.length ? 'warn' : '') +
      tile('Back-to-work chats to do', todo.length, todo.length ? 'after they’re back' : 'all done', todo.length ? 'warn' : '') +
      tile('Times off sick in ' + y, list.length, 'separate absences') + tile('Sick days in ' + y, list.reduce(function (n, k) { return n + Y.sickDays([k], y); }, 0), 'working days') + '</div>';
    html += list.length ? '<ul class="me-list sick-list">' + list.map(function (k) {
      var p = Y.state().byId[k.employee_id], n = Y.sickDays([k], y), off = !k.end_date || k.end_date >= t;
      return '<li><div><b>' + (p ? Y.personLink(p) : 'Someone') + '</b> <span class="muted small">' + esc(p ? p.location || '' : '') + '</span><div>' + esc(Y.niceRange(k.start_date, k.end_date)) + ' <span class="muted">' + esc(Y.days1(n)) + '</span></div></div><span class="grow"></span>' +
        (off ? '<span class="chip warn">Off now</span>' : '') + (k.fit_note ? '<span class="chip">Fit note</span>' : n > 7 ? '<span class="chip bad">Fit note needed</span>' : '') +
        (off ? '' : k.rtw_done ? '<span class="chip ok">Chat done</span>' : '<button class="btn small w" type="button" data-rtw="' + esc(k.id) + '">Mark chat done</button>') +
        (k.employee_id === Y.state().me_id && Y.rank() < 3 ? '' : '<button class="btn small ghost w" type="button" data-open="sick:' + esc(k.id) + '">Change</button>') + '</li>';
    }).join('') + '</ul>' : '<div class="empty-note">No sickness recorded in ' + y + '.</div>';
    view.querySelector('#h-body').innerHTML = html;
  }
  function tile(label, big, small, cls) {
    return '<div class="tile ' + (cls || '') + '"><span class="eyebrow">' + esc(label) + '</span><b>' + esc(String(big)) + '</b><span class="muted small">' + esc(small) + '</span></div>';
  }

  /* ---------- clicks ---------- */
  function onBody(e) {
    var b = e.target.closest('[data-new],[data-open],[data-allow],[data-rtw],[data-x]'); if (!b) return;
    var d = D();
    if (b.hasAttribute('data-new')) { var x = b.getAttribute('data-new').split('|'); Y.form('holiday', { employee_id: x[0], start_date: x[1], end_date: x[1] }, done); }
    if (b.hasAttribute('data-open')) {
      var o = b.getAttribute('data-open').split(':');
      if (o[0] === 'ask') { var r = (d.pending || []).filter(function (h) { return h.id === o[1]; })[0]; if (r) decideForm(r); }
      else if (o[0] === 'hol') { var h = d.holidays.filter(function (z) { return z.id === o[1]; })[0]; if (h) Y.form('holiday', h, done); }
      else { var k = d.sickness.filter(function (z) { return z.id === o[1]; })[0]; if (k) Y.form('sick', k, done); }
    }
    if (b.hasAttribute('data-allow')) {
      var pid = b.getAttribute('data-allow'), p = Y.state().byId[pid];
      Y.form('allowance', { employee_id: pid, year: year(), allowance: allowance(pid), used: p ? balance(p, year()).taken : 0 }, done);
    }
    if (b.hasAttribute('data-rtw')) {
      var rec = d.sickness.filter(function (z) { return z.id === b.getAttribute('data-rtw'); })[0]; if (!rec) return;
      b.disabled = true;
      Y.api('sick_save', { id: rec.id, employee_id: rec.employee_id, start_date: rec.start_date, end_date: rec.end_date, fit_note: rec.fit_note, rtw_done: true })
        .then(function () { rec.rtw_done = true; Y.toast('Marked done'); paint(); }).catch(function (x) { b.disabled = false; Y.toast(x.message); });
    }
    if (b.getAttribute('data-x') === 'apply') {
      if (!window.confirm('Fill in ' + year() + ' allowances for everyone who hasn’t got one? Full time gets ' + (Y.state().policy.ft_days || 28) + ' days; part time is worked out from their days a week. Allowances already set aren’t touched.')) return;
      b.disabled = true;
      Y.api('allowances_apply', { year: year() }).then(function (r) {
        Y.toast(r.filled + ' filled in' + (r.skipped.length ? ', ' + r.skipped.length + ' skipped (no days a week set)' : ''));
        reload();
      }).catch(function (x) { b.disabled = false; Y.toast(x.message); });
    }
  }
  function decideForm(r) {
    Y.dialog('<h2>Time off asked for</h2>' + Y.requestHtml(r) + '<div class="actions"><button class="btn" type="button" data-x="close">Close</button></div>', function (dl) {
      dl.querySelector('[data-x="close"]').onclick = function () { dl.close(); };
      Y.onDecide(dl, function () { dl.close(); load(true); });
    });
  }

  Y.tabs.holiday = { render: render };
})();
