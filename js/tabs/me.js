/* My page. What each person sees about themselves: their details, holiday left, used and waiting,
 * sick days, and their next four weeks (shifts from published rotas; office staff see their usual days and
 * bank holidays). They ask for time off here, with the rules shown as they fill it in; the request waits
 * for a manager in Time off and above their rota, and a "no" comes back with the reason. They change their
 * own preferred name, pronouns, photo, contact details and emergency contact here too.
 * For staff, the Time off tab is the time-off half of this page (renderTimeOff). */
(function () {
  'use strict';
  var Y = window.Y2K, esc = Y.esc;
  var s = { who: '', data: null, mode: 'page' };
  var view;
  var addDays = Y.addDays, d0 = Y.d0, num = Y.num;
  function monday(str) { return addDays(str, -((Y.dow(str) + 6) % 7)); }
  function hours(sh) { var a = sh.start_time.split(':'), b = sh.end_time.split(':'); return Math.max(0, (+b[0] * 60 + +b[1] - (+a[0] * 60 + +a[1]) - (sh.break_minutes || 0)) / 60); }

  function people() { return Y.state().employees.filter(Y.live).sort(Y.byName); }
  // Everyone on the same rotas as them, for "others off then" (dates only come back, never names).
  function peers(p) {
    var ids = {};
    Y.rotaGroupsFor(p).forEach(function (g) { Y.membersOf(g).forEach(function (m) { if (m.id !== p.id) ids[m.id] = 1; }); });
    return Object.keys(ids).slice(0, 80);
  }

  function render(el, _y, mode) {
    view = el; s.mode = mode || 'page';
    s.who = Y.state().me_id || '';
    view.innerHTML = '<div id="me-body"></div>';
    view.querySelector('#me-body').onclick = onBody;
    load(function () { if (s.mode === 'page' && Y.hashQuery().edit && !Y.viewing()) editMine(); });
  }
  function renderTimeOff(el) { render(el, Y, 'timeoff'); }

  function load(then) {
    var body = view.querySelector('#me-body');
    if (!s.who) { body.innerHTML = '<div class="empty-note">Your login isn’t linked to anyone in the directory, so there’s no page to show. Use View as… to see someone’s.</div>'; return; }
    body.innerHTML = '<div class="loading">Loading…</div>';
    var from = monday(Y.today()), want = s.who, p = Y.state().byId[s.who];
    Y.api('me_get', { employee_id: s.who, year: +Y.today().slice(0, 4), from: from, to: addDays(from, 27), peer_ids: peers(p) }).then(function (r) {
      if (want !== s.who) return;
      s.data = r; paint();
      if (then) then();
    }).catch(function (e) { body.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; });
  }

  function paint() {
    var d = s.data, e = d.employee, y = d.year, t = Y.today(), st = Y.state(), p = st.byId[e.id] || e;
    var approved = d.holidays.filter(function (h) { return h.status === 'approved'; });
    var waiting = d.holidays.filter(function (h) { return h.status === 'requested'; });
    var bh = Y.bhUsed(p, y);
    var used = Y.usedDays(approved, y) + bh, waitDays = Y.usedDays(waiting, y), sick = Y.sickDays(d.sickness, y);
    var sickTimes = d.sickness.filter(function (x) { return x.start_date <= y + '-12-31' && (x.end_date || t) >= y + '-01-01'; }).length;
    var managers = (e.line_manager_ids || []).map(function (id) { return st.byId[id]; }).filter(Boolean).map(Y.name);
    var left = d.allowance == null ? null : num(d.allowance - used);

    var leftTxt = left == null ? 'Allowance not set yet' : 'of ' + num(d.allowance) + ' days in ' + y;
    var html;
    if (s.mode === 'page') {
      // My page leads with today: the next shift (and clocking in), then a one-line holiday summary, then the weeks.
      html = '<div class="me-head">' + Y.avatar(e, true) + '<div><h1>' + esc(Y.name(e)) + '</h1>' +
        '<div class="muted">' + esc([e.job_title, e.location].filter(Boolean).join(' · ')) + '</div>' +
        (managers.length ? '<div class="muted small">Manager: ' + esc(managers.join(' and ')) + '</div>' : '') + '</div></div>';
      html += '<div class="me-grid"><div class="me-main">' + nextShift(p) +
        '<div class="me-strip">' + strip(left == null ? '–' : left, left === 1 ? 'day left' : 'days left', left != null && left < 0 ? 'bad' : '', leftTxt) +
        strip(num(waitDays), 'waiting', waiting.length ? 'warn' : '', waiting.length ? 'With your manager' : 'Nothing waiting') +
        strip(sick, sick === 1 ? 'sick day' : 'sick days', '', 'This year') +
        '<button class="btn" type="button" data-x="ask">Ask for time off</button></div>';
    } else {
      // Time off: no second copy of the name card, straight to the numbers that matter here.
      html = '<div class="me-head to-head"><h1>Time off</h1><span class="grow"></span><button class="btn primary" type="button" data-x="ask">Ask for time off</button></div>';
      html += '<div class="me-grid"><div class="me-main"><div class="tiles">' +
        tile('Holiday left', left == null ? '–' : left, leftTxt, left != null && left < 0 ? 'bad' : '') +
        tile('Holiday used', num(used), 'days booked in ' + y + (bh ? ', with ' + bh + ' bank holidays' : '')) +
        tile('Waiting', num(waitDays), waiting.length ? (waiting.length === 1 ? '1 request with your manager' : waiting.length + ' requests with your manager') : 'nothing waiting', waiting.length ? 'warn' : '') +
        tile('Sick', sick, sickTimes ? (sickTimes === 1 ? 'days, 1 time this year' : 'days, ' + sickTimes + ' times this year') : 'days this year') +
        '</div>';
    }

    if (s.mode === 'page') html += '<section class="me-sect"><h2>My next four weeks</h2>' + weeks(p) + '</section>';
    else html += teamOff(d);

    var mine = d.holidays.slice().sort(function (a, b) {
      var fa = a.end_date >= t ? 0 : 1, fb = b.end_date >= t ? 0 : 1;
      return fa - fb || (fa ? b.start_date.localeCompare(a.start_date) : a.start_date.localeCompare(b.start_date));
    });
    html += '<section class="me-sect"><h2>My time off</h2>' + (mine.length ? '<ul class="me-list">' + mine.map(function (h) {
      var past = h.end_date < t, type = Y.typeOf(h);
      var chip = h.status === 'requested' ? '<span class="chip warn">Waiting</span>'
        : h.status === 'approved' ? (past ? '<span class="chip">Taken</span>' : '<span class="chip ok">Approved</span>')
        : '<span class="chip bad">Not approved</span>';
      return '<li class="' + (past ? 'past' : '') + '"><div><b>' + esc(Y.niceRange(h.start_date, h.end_date)) + '</b> <span class="muted">' + esc(Y.days1(h.days)) + (type !== 'holiday' ? ' · ' + esc(Y.leave(type).label) : '') + '</span>' +
        (h.note ? '<div class="muted small">You said: “' + esc(h.note) + '”</div>' : '') +
        (h.status === 'declined' && h.decision_note ? '<div class="small reason">Why: “' + esc(h.decision_note) + '”</div>' : '') + '</div><span class="grow"></span>' + chip +
        (h.status === 'requested' ? '<button class="btn small ghost" type="button" data-withdraw="' + esc(h.id) + '">Withdraw</button>' : '') + '</li>';
    }).join('') + '</ul>' : '<p class="muted">No time off booked or asked for yet this year.</p>') + '</section>';

    html += '<section class="me-sect"><h2>Sick days</h2>' + (d.sickness.length ? '<ul class="me-list">' + d.sickness.slice().reverse().map(function (x) {
      var n = Y.sickDays([x], y);
      return '<li><div><b>' + esc(Y.niceRange(x.start_date, x.end_date)) + '</b> <span class="muted">' + esc(Y.days1(n)) + '</span></div><span class="grow"></span>' +
        (x.fit_note ? '<span class="chip">Fit note</span>' : '') + '</li>';
    }).join('') + '</ul>' : '<p class="muted">None this year.</p>') + '</section>';

    html += '</div>' + (s.mode === 'page' ? details(e) : '') + '<details class="me-sect me-rules"><summary><h2>How time off works</h2></summary>' + rules(p) + '</details></div>';

    view.querySelector('#me-body').innerHTML = html;
    var dt = view.querySelector('.me-details');
    if (dt) dt.addEventListener('toggle', function () { s.detailsOpen = dt.open; });
  }
  // Their details, under their name: open beside the page on a wide screen, folded on a phone so their
  // next four weeks stay near the top.
  function details(e) {
    var ec = [e.emergency_contact_name, e.emergency_contact_relationship ? '(' + e.emergency_contact_relationship + ')' : '', e.emergency_contact_number].filter(Boolean).join(' ');
    var may = (Y.state().settings && Y.state().settings.profile && Y.state().settings.profile.self_edit) || [];
    var NAMES = { preferred_name: 'preferred name', pronouns: 'pronouns', photo: 'photo', personal_mobile: 'personal mobile', personal_email: 'personal email', emergency_contact: 'emergency contact' };
    var mayText = may.map(function (k) { return NAMES[k]; }).filter(Boolean);
    mayText = mayText.length > 1 ? mayText.slice(0, -1).join(', ') + ' and ' + mayText[mayText.length - 1] : mayText.join('');
    var open = s.detailsOpen != null ? s.detailsOpen : !!(window.matchMedia && window.matchMedia('(min-width: 900px)').matches);
    var missing = [!e.personal_mobile && may.indexOf('personal_mobile') >= 0 && 'mobile', !ec && may.indexOf('emergency_contact') >= 0 && 'emergency contact'].filter(Boolean);
    var glance = missing.length ? 'No ' + missing.join(' or ') + ' yet' : 'Contact details and emergency contact';
    return '<details class="me-sect me-details"' + (open ? ' open' : '') + '><summary><span class="md-t"><h2>My details</h2><span class="small ' + (missing.length ? 'warn-text' : 'muted') + '">' + esc(glance) + '</span></span>' +
      (Y.viewing() || !may.length ? '' : '<button class="btn small" type="button" data-x="edit">Change</button>') + '<span class="chev" aria-hidden="true"></span></summary><dl class="kv">' +
      kvRow('Preferred name', e.preferred_name) + kvRow('Pronouns', e.pronouns) + kvRow('Started', e.start_date ? Y.fmtDate(e.start_date) : '') + kvRow('Work email', e.work_email) +
      kvRow('Personal mobile', e.personal_mobile) + kvRow('Personal email', e.personal_email) + kvRow('Emergency contact', ec) +
      '</dl><p class="muted small">' + (may.length ? 'You can change your ' + esc(mayText) + '. Anything else, ask HR.' : 'Your details are kept by HR. Ask your manager if something needs changing.') + '</p></details>';
  }
  function tile(label, big, small, cls) {
    return '<div class="tile ' + (cls || '') + '"><span class="eyebrow">' + esc(label) + '</span><b>' + esc(String(big)) + '</b><span class="muted small">' + esc(small) + '</span></div>';
  }
  function strip(big, label, cls, title) {
    return '<div class="ms ' + (cls || '') + '" title="' + esc(title) + '"><b>' + esc(String(big)) + '</b><span>' + esc(label) + '</span></div>';
  }
  // The card at the top of My page: their shift today (with Clock in), or the next one coming up.
  function nextShift(p) {
    var d = s.data, t = Y.today(), mine = Y.rotaGroupsFor(p), h = mine.some(function (g) { return g.rota_mode !== 'shifts'; }) ? Y.hoursOf(p.id) : null;
    var offDay = {};
    d.holidays.forEach(function (hh) { if (hh.status === 'approved') for (var x = hh.start_date; x <= hh.end_date; x = addDays(x, 1)) offDay[x] = Y.leave(Y.typeOf(hh)).label; });
    d.sickness.forEach(function (k) { var end = k.end_date || t; for (var x = k.start_date; x <= end; x = addDays(x, 1)) offDay[x] = 'Off sick'; });
    var offs = {}; (d.off_days || []).forEach(function (x) { offs[x] = 1; });
    for (var i = 0; i < 28; i++) {
      var x = addDays(t, i), list = d.shifts.filter(function (sh) { return sh.shift_date === x; }).sort(function (a, b) { return a.start_time < b.start_time ? -1 : 1; });
      if (offDay[x] && i === 0) return card(x, null, offDay[x]);
      if (offDay[x]) continue;
      if (!list.length && h && h[Y.dow(x)] && !offs[x] && !Y.bankHoliday(x)) list = [{ start_time: h[Y.dow(x)].s, end_time: h[Y.dow(x)].e, set: true }];
      if (list.length) return card(x, list);
    }
    return '';
    function card(x, list, offLabel) {
      var when = x === t ? 'Today' : x === addDays(t, 1) ? 'Tomorrow' : Y.niceDay(x);
      var g = list && list[0].group_id ? Y.state().groups.filter(function (z) { return z.id === list[0].group_id; })[0] : null;
      var where = g ? g.name : p.location || '';
      var c = g ? Y.groupColour(g) : Y.placeColour(p.location);
      var me = !Y.viewing() && Y.state().me_id === p.id;
      return '<section class="me-next"' + (c ? ' style="--pc:' + esc(c) + '"' : '') + '><div class="mn-when">' + esc(when) + (where ? ' · ' + esc(where) : '') + '</div>' +
        (offLabel ? '<div class="mn-time">' + esc(offLabel) + '</div>'
          : '<div class="mn-time">' + list.map(function (sh) { return esc(Y.shiftTime(sh.start_time, sh.end_time)); }).join('<br>') + '</div>' +
            '<div class="mn-sub">' + esc(list[0].set ? 'Your set hours' : list[0].break_minutes ? list[0].break_minutes + ' min break' : '') + '</div>') +
        (me && x === t && !offLabel ? '<a class="btn mn-btn" href="#clock">Clock in or out</a>' : '') + '</section>';
    }
  }
  function kvRow(k, v) { return v ? '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>' : ''; }
  function rules(p) {
    var pol = Y.state().policy, retail = Y.isRetail(p), t = Y.today();
    var next = Y.deadlineFor(addDays(t.slice(0, 7) + '-01', 40).slice(0, 7) + '-01');
    var nb = Y.state().bankHolidays.filter(function (b) { return b.date >= t; }).slice(0, 3);
    return '<ul class="rules-list">' +
      '<li>Ask by the ' + ordinal(pol.deadline_day || 10) + ' of the month before. For next month, that’s <b>' + esc(Y.niceDay(next)) + '</b>.</li>' +
      '<li>Full time is ' + (pol.ft_days || 28) + ' days a year' + (pol.office_bank_holidays && !Y.shopRole(p) ? ', and bank holidays on your usual days come out of it' : '') + '; part time is pro rata. The year runs 1 January to 31 December and unused days don’t carry over.</li>' +
      (retail ? '<li>Shops can have ' + (pol.max_off_store || 1) + ' person off at a time, so ask early: it’s first come, first served.</li>' : '') +
      (retail && pol.blackout_from ? '<li>No shop holidays from ' + esc(Y.blackoutLabel()) + '.</li>' : '') +
      '<li>Your manager replies within ' + (pol.decide_within_days || 7) + ' days. If it’s a no, you’ll see why.</li>' +
      '<li>Off sick? Tell your manager as early as you can. You’ll need a fit note after 7 days.</li>' +
      (nb.length ? '<li>Next bank holidays: ' + nb.map(function (b) { return esc(Y.niceDay(b.date)); }).join(', ') + '.</li>' : '') + '</ul>';
  }
  function ordinal(n) { return n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'); }

  // Four weeks from this Monday. A day shows their shift, time off, sick, off, or "not out yet" when the
  // shop's rota for that day hasn't been published. Office teams work set hours: those show every week, with
  // a day that's different marked; until their hours are set, their usual days show as in.
  function weeks(p) {
    var d = s.data, t = Y.today(), start = monday(t);
    var mine = Y.rotaGroupsFor(p);
    var rotas = mine.filter(function (g) { return g.rota_mode === 'shifts'; }), office = mine.length > rotas.length;
    var h = office ? Y.hoursOf(p.id) : null;
    // no set hours, but their days are on the team's rota: those are their days (no guesses, nothing "changed")
    var given = office && h == null && s.data.shifts.some(function (sh) { return sh.change; });
    var usual = office && h == null && !given ? Y.usualDays(p) || [1, 2, 3, 4, 5] : null;
    if (!mine.length) return '<p class="muted">You’re not on a rota yet. Your time off and sick days are below.</p>';
    var gids = {}; rotas.forEach(function (g) { gids[g.id] = g; });
    var byDay = {}; d.shifts.forEach(function (sh) { (byDay[sh.shift_date] = byDay[sh.shift_date] || []).push(sh); });
    var offs = {}; (d.off_days || []).forEach(function (x) { offs[x] = 1; });
    var off = {};
    d.holidays.forEach(function (hh) {
      if (hh.status === 'cancelled' || hh.status === 'declined') return;
      for (var x = hh.start_date; x <= hh.end_date; x = addDays(x, 1)) if (!off[x] || hh.status === 'approved') off[x] = hh.status === 'approved' ? { k: 'hol', type: Y.typeOf(hh) } : { k: 'asked' };
    });
    d.sickness.forEach(function (k) { var end = k.end_date || t; for (var x = k.start_date; x <= end; x = addDays(x, 1)) off[x] = { k: 'sick' }; });
    function out(x) { return d.published.some(function (pp) { return gids[pp.group_id] && pp.start_date <= x && pp.end_date >= x; }); }
    var html = office && h != null && !Object.keys(h).length ? '' : office && h == null && !given ? '<p class="muted small">Your set hours aren’t in yet, so your usual days show as in.</p>' : '';
    var tbc = [];
    // weeks whose rota isn't out yet fold into one line instead of seven "Not out yet" days each
    function flush() {
      if (!tbc.length) return;
      html += '<div class="me-week me-tbc"><span class="eyebrow">' + (tbc.length > 1 ? 'Weeks of ' + esc(Y.niceDay(tbc[0])) + ' to ' + esc(Y.niceDay(tbc[tbc.length - 1])) : 'Week of ' + esc(Y.niceDay(tbc[0]))) + '</span><span class="muted small">Not out yet</span></div>';
      tbc = [];
    }
    for (var w = 0; w < 4; w++) {
      var wk = [], hrs = 0, open = 0;
      for (var i = 0; i < 7; i++) wk.push(addDays(start, w * 7 + i));
      var cells = wk.map(function (x) {
        var dt = d0(x), dw = dt.getUTCDay(), list = byDay[x] || [], o = off[x], bh = Y.bankHoliday(x), cls = 'day' + (x === t ? ' now' : '') + (x < t ? ' past' : ''), inner;
        if (o && o.k === 'hol') { cls += Y.leave(o.type).allowance ? ' hol' : ' leave'; inner = Y.leave(o.type).label; }
        else if (o && o.k === 'sick') { cls += ' sick'; inner = 'Sick'; }
        else if (list.length) {
          cls += ' in' + (h && list.some(function (sh) { return sh.change; }) ? ' chg' : '');
          inner = list.map(function (sh) {
            hrs += hours(sh);
            var g = Y.state().groups.filter(function (z) { return z.id === sh.group_id; })[0];
            return '<span class="t">' + esc(Y.shiftTime(sh.start_time, sh.end_time)) + '</span>' +
              (sh.change && h ? '<span class="g">Changed</span>' : g && mine.length > 1 ? '<span class="g">' + esc(g.name) + '</span>' : '');
          }).join('');
          if (o && o.k === 'asked') inner += '<span class="g">Time off asked</span>';
        } else if (offs[x]) { cls += ' off chg'; inner = 'Off<span class="g">Changed</span>'; }
        else if (h && h[dw] && bh) { cls += ' bh'; inner = 'Bank holiday'; }
        else if (h || given) { cls += ' off'; inner = o && o.k === 'asked' ? 'Asked' : 'Off'; }
        else if (usual) {
          if (bh && usual.indexOf(dw) >= 0) { cls += ' bh'; inner = 'Bank holiday'; }
          else if (usual.indexOf(dw) >= 0) { cls += ' in usual'; inner = o && o.k === 'asked' ? 'In<span class="g">Time off asked</span>' : 'In'; }
          else { cls += ' off'; inner = 'Off'; }
        } else if (o && o.k === 'asked') { cls += ' asked'; inner = 'Asked'; }
        else if (out(x)) { cls += ' off'; inner = 'Off'; }
        else { cls += ' tbc'; inner = 'Not out yet'; open--; }
        open++;
        return '<div class="' + cls + '"' + (bh ? ' title="' + esc(bh) + '"' : '') + '><span class="dn">' + Y.DAY3[dw] + ' <b>' + dt.getUTCDate() + '</b></span>' + inner + '</div>';
      }).join('');
      if (!open) { tbc.push(wk[0]); continue; }
      flush();
      html += '<div class="me-week"><div class="me-wk-head"><span class="eyebrow">Week of ' + esc(Y.niceDay(wk[0])) + '</span>' +
        (hrs ? '<span class="muted small">' + num(hrs) + ' hours</span>' : '') + '</div><div class="me-days">' + cells + '</div></div>';
    }
    flush();
    return html;
  }

  // Who else on their rotas is off in the next eight weeks (holidays by name; other leave just as "off").
  function teamOff(d) {
    var st = Y.state(), t = Y.today();
    var list = (d.team_off || []).filter(function (x) { return x.end_date >= t; });
    if (!list.length) return '<section class="me-sect"><h2>Off in your team</h2><p class="muted">Nobody else is off in the next eight weeks.</p></section>';
    return '<section class="me-sect"><h2>Off in your team</h2><ul class="me-list">' + list.map(function (x) {
      var p = st.byId[x.employee_id];
      return '<li>' + Y.avatar(p) + '<div><b>' + esc(p ? Y.name(p) : 'Someone') + '</b> <span class="muted">' + esc(Y.niceRange(x.start_date, x.end_date)) + '</span></div><span class="grow"></span>' +
        '<span class="chip">' + (x.holiday ? esc(Y.leave('holiday').label) : 'Off') + '</span></li>';
    }).join('') + '</ul></section>';
  }
  function editMine() {
    Y.api('get', { id: s.who }).then(function (r) { Y.form('mine', r, function () { load(); }); }).catch(function (x) { Y.toast(x.message); });
  }

  function onBody(e) {
    if (e.target.closest('[data-x="edit"]')) { e.preventDefault(); editMine(); return; }
    var b = e.target.closest('[data-x="ask"]'); if (b) { askForm(); return; }
    var w = e.target.closest('[data-withdraw]');
    if (w) {
      if (!window.confirm('Withdraw this request?')) return;
      w.disabled = true;
      Y.api('holiday_cancel', { id: w.getAttribute('data-withdraw') }).then(function () { Y.toast('Request withdrawn'); Y.bumpPending(-1); load(); })
        .catch(function (x) { w.disabled = false; Y.toast(x.message); });
    }
  }

  function askForm() {
    var d = s.data, y = d.year, t = Y.today(), p = Y.state().byId[s.who] || d.employee, pol = Y.state().policy;
    var used = Y.usedDays(d.holidays.filter(function (h) { return h.status === 'approved'; }), y) + Y.bhUsed(p, y);
    var waiting = Y.usedDays(d.holidays.filter(function (h) { return h.status === 'requested'; }), y);
    var types = Y.leaveChoices();
    Y.dialog('<form method="dialog" class="formgrid"><h2>Ask for time off</h2>' +
      '<label>What for<select name="type">' + types.map(function (k) { return '<option value="' + esc(k) + '">' + esc(Y.leave(k).label) + '</option>'; }).join('') + '</select>' +
      '<small class="muted kind-hint"></small></label>' +
      '<div class="rp" aria-label="Tap your first day, then your last"></div>' +
      '<div class="two"><label>From<input type="date" name="a" required min="' + t + '"></label>' +
      '<label>To<input type="date" name="b" required min="' + t + '"></label></div>' +
      '<div class="rp-sum"><span class="rp-sum-t muted">Tap your first day on the calendar, then your last, or type the dates.</span>' +
      '<label class="check rp-half" hidden><input type="checkbox" name="half"> Half day</label>' +
      '<button class="link small rp-change" type="button" data-x="days" hidden>Change the number of days</button></div>' +
      '<label class="rp-days" hidden>Days off<input type="number" name="days" min="0.5" max="366" step="0.5"><small class="muted">Worked out from your usual days.</small></label>' +
      '<label><span>Note for your manager <small class="muted">(optional)</small></span><textarea name="note" rows="2" maxlength="300" placeholder="For example, flights already booked"></textarea></label>' +
      '<ul class="ask-hints" aria-live="polite"></ul><p class="err" role="alert"></p>' +
      '<div class="actions"><button class="btn" value="close" formnovalidate>Close</button><button class="btn primary" type="submit">Send request</button></div></form>', function (dl) {
      var f = dl.querySelector('form'), err = f.querySelector('.err'), hints = f.querySelector('.ask-hints'), touched = false;
      var KIND = {
        day_off: 'A day you can’t work, for the rota.', medical: 'For appointments you can’t move.', dependants: 'Emergency time to look after someone who depends on you.',
        bereavement: 'Your manager will talk to you about this.', jury: 'Bring your summons to your manager.', other: 'Tell your manager what it’s for in the note.'
      };
      // what a kind means for them: the allowance and pay come from Admin, the rest from the managers' manual
      function kindHint(k) {
        var t = Y.leave(k);
        if (t.allowance) return 'Comes out of your holiday allowance.';
        return [KIND[k] || '', 'Doesn’t use your allowance.', t.paid ? '' : 'Unpaid' + (pol.escalate_to ? ': your manager will check it with the ' + pol.escalate_to + '.' : '.')].filter(Boolean).join(' ');
      }
      function sum() {
        f.querySelector('.kind-hint').textContent = kindHint(f.type.value);
        var out = [], n = Number(f.days.value || 0), a = f.a.value, b = f.b.value, hol = Y.leave(f.type.value).allowance;
        if (a && b && n) {
          if (hol && d.allowance != null && a.slice(0, 4) === String(y)) {
            var left = num(d.allowance - used - waiting - n);
            out.push(left < 0 ? ['bad', 'That’s ' + Y.days1(-left) + ' more than you have left in ' + y + '. Your manager can still say yes.'] : ['', 'You’d have ' + Y.days1(left) + ' left in ' + y + (waiting ? ', counting what’s already waiting' : '') + '.']);
          } else if (hol && d.allowance == null) out.push(['', 'Your ' + y + ' allowance isn’t set yet.']);
          var dl0 = Y.deadlineFor(a);
          if (t > dl0) out.push(['warn', 'This is after the deadline (' + Y.niceDay(dl0) + ') for ' + Y.MONTHS[+a.slice(5, 7) - 1] + ', when the rota may already be done. Your manager will see that.']);
          if (Y.isRetail(p) && hol && Y.blackoutDays(a, b)) out.push(['bad', 'It’s in the shops’ ' + Y.blackoutName() + ' (' + Y.blackoutLabel() + '), so it’s likely to be a no.']);
          var others = (d.peers_off || []).filter(function (x) { return x.start_date <= b && x.end_date >= a; });
          if (others.length) out.push(['warn', others.length === 1 ? 'Someone else on your rota is off, or has asked, on some of those days.' : others.length + ' others on your rota are off, or have asked, on some of those days.']);
          else out.push(['', 'Nobody else on your rota is off then.']);
        }
        hints.innerHTML = out.map(function (x) { return '<li class="' + x[0] + '">' + esc(x[1]) + '</li>'; }).join('');
      }
      function auto() {
        if (f.a.value && (!f.b.value || f.b.value < f.a.value)) f.b.value = f.a.value;
        if (f.b.value) f.b.min = f.a.value || t;
        var single = !!f.a.value && f.a.value === f.b.value;
        f.querySelector('.rp-half').hidden = !single; if (!single) f.half.checked = false;
        if (!touched && f.a.value && f.b.value) f.days.value = f.half.checked ? 0.5 : (Y.autoDays(p, f.a.value, f.b.value) || 1);
        f.querySelector('.rp-change').hidden = !f.a.value || !f.querySelector('.rp-days').hidden;
        if (f.a.value && f.b.value) {
          var n = Number(f.days.value || 0);
          f.querySelector('.rp-sum-t').innerHTML = '<b>' + esc(Y.niceRange(f.a.value, f.b.value)) + '</b> · ' + esc(Y.days1(n)) + ' off';
          f.querySelector('.rp-sum-t').classList.remove('muted');
        }
        sum();
      }
      // the calendar and the two date boxes stay in step, whichever is used
      Y.rangePicker(f.querySelector('.rp'), { a: f.a, b: f.b, min: t, keyBlackout: Y.isRetail(p), keyNowork: !!Y.usualDays(p), mark: function (x) {
        var u = Y.usualDays(p), c = [];
        if (Y.bankHoliday(x)) c.push('bh');
        if (Y.isRetail(p) && Y.blackoutDays(x, x)) c.push('black');
        if (u && u.indexOf(Y.dow(x)) < 0) c.push('off');
        return c.join(' ');
      } });
      f.a.addEventListener('change', auto); f.b.addEventListener('change', auto); f.type.addEventListener('change', sum);
      f.half.addEventListener('change', function () { touched = false; auto(); });
      f.days.addEventListener('input', function () { touched = true; auto(); });
      f.querySelector('.rp-change').onclick = function () { f.querySelector('.rp-days').hidden = false; this.hidden = true; f.days.focus(); };
      sum();
      f.addEventListener('submit', function (ev) {
        if (ev.submitter && ev.submitter.value === 'close') return;
        ev.preventDefault(); err.textContent = '';
        if (!(Number(f.days.value) > 0)) { err.textContent = 'How many days off is that? Tap “Change the number of days”.'; f.querySelector('.rp-days').hidden = false; return; }
        Array.prototype.forEach.call(f.querySelectorAll('button'), function (x) { x.disabled = true; });
        Y.api('holiday_request', { employee_id: s.who, type: f.type.value, start_date: f.a.value, end_date: f.b.value, days: Number(f.days.value), note: f.note.value })
          .then(function () { dl.close(); Y.toast('Sent to your manager'); Y.bumpPending(1); load(); })
          .catch(function (x) { Array.prototype.forEach.call(f.querySelectorAll('button'), function (z) { z.disabled = false; }); err.textContent = x.message; });
      });
    });
  }

  Y.tabs.me = { render: render, renderTimeOff: renderTimeOff };
})();
