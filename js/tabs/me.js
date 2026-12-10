/* My page. What each person sees about themselves: their details, holiday left, used and waiting,
 * sick days, and their days on published rotas for the next four weeks. They ask for holiday here;
 * the request waits for a manager in the Holiday tab and on the rota.
 * Until logins arrive (phase 4) Sameer previews it as anyone, and requests he sends are marked as previews. */
(function () {
  'use strict';
  var Y = window.Y2K;
  var DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var s = { who: '', data: null };
  var view;

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) { return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function d0(str) { return new Date(str + 'T00:00:00Z'); }
  function addDays(str, n) { var d = d0(str); d.setUTCDate(d.getUTCDate() + n); return iso(d); }
  function today() { var t = new Date(); return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()); }
  function monday(str) { return addDays(str, -((d0(str).getUTCDay() + 6) % 7)); }
  function weekdays(a, b) { var n = 0; for (var d = a; d <= b; d = addDays(d, 1)) { var w = d0(d).getUTCDay(); if (w && w < 6) n++; } return n; }
  function num(x) { return Math.round(x * 10) / 10; }
  function shortTime(t) { var h = +t.slice(0, 2), m = t.slice(3, 5); return (h % 12 || 12) + (m === '00' ? '' : ':' + m) + (h < 12 ? 'am' : 'pm'); }
  function hours(sh) { var a = sh.start_time.split(':'), b = sh.end_time.split(':'); return Math.max(0, (+b[0] * 60 + +b[1] - (+a[0] * 60 + +a[1]) - (sh.break_minutes || 0)) / 60); }

  // the same split as the Holiday tab: a booking's days count towards the year its weekdays fall in
  function usedIn(list, y) {
    var a = y + '-01-01', b = y + '-12-31';
    return list.reduce(function (t, h) {
      var from = h.start_date < a ? a : h.start_date, to = h.end_date > b ? b : h.end_date;
      if (from > to) return t;
      var all = weekdays(h.start_date, h.end_date);
      return t + (all ? Number(h.days || 0) * weekdays(from, to) / all : Number(h.days || 0));
    }, 0);
  }
  function sickDays(list, y) {
    var a = y + '-01-01', b = y + '-12-31', t = today();
    return list.reduce(function (n, x) {
      var e = x.end_date || (t < b ? t : b), from = x.start_date < a ? a : x.start_date, to = e > b ? b : e;
      return n + (from > to ? 0 : weekdays(from, to));
    }, 0);
  }

  function people() {
    return Y.state().employees.filter(function (p) { return p.active !== false && p.role_status !== 'Hiring' && p.full_name; })
      .sort(function (a, b) { return Y.name(a).localeCompare(Y.name(b), 'en-GB'); });
  }

  function render(el) {
    view = el;
    var st = Y.state();
    if (!s.who || !st.byId[s.who]) s.who = st.me_id && st.byId[st.me_id] ? st.me_id : '';
    view.innerHTML =
      '<div class="preview-bar"><span class="chip">Preview</span><label>Showing <select id="me-who" aria-label="Whose page">' +
      '<option value="">Choose a person…</option>' + people().map(function (p) {
        return '<option value="' + Y.esc(p.id) + '"' + (p.id === s.who ? ' selected' : '') + '>' + Y.esc(Y.name(p)) + '</option>';
      }).join('') + '</select></label><span class="muted small">This is what they’ll see once logins are on.</span></div>' +
      '<div id="me-body"></div>';
    view.querySelector('#me-who').onchange = function (e) { s.who = e.target.value; load(); };
    view.querySelector('#me-body').onclick = onBody;
    load();
  }

  function load() {
    var body = view.querySelector('#me-body');
    if (!s.who) { body.innerHTML = '<div class="empty-note">Choose a person to see their page.</div>'; return; }
    body.innerHTML = '<div class="loading">Loading…</div>';
    var from = monday(today()), want = s.who;
    Y.api('me_get', { employee_id: s.who, year: +today().slice(0, 4), from: from, to: addDays(from, 27) }).then(function (r) {
      if (want !== s.who) return;
      s.data = r; paint();
    }).catch(function (e) { body.innerHTML = '<p class="err">' + Y.esc(e.message) + '</p>'; });
  }

  function paint() {
    var d = s.data, e = d.employee, y = d.year, t = today(), st = Y.state();
    var approved = d.holidays.filter(function (h) { return h.status === 'approved'; });
    var waiting = d.holidays.filter(function (h) { return h.status === 'requested'; });
    var used = usedIn(approved, y), waitDays = usedIn(waiting, y), sick = sickDays(d.sickness, y);
    var sickTimes = d.sickness.filter(function (x) { return x.start_date <= y + '-12-31' && (x.end_date || t) >= y + '-01-01'; }).length;
    var managers = (e.line_manager_ids || []).map(function (id) { return st.byId[id]; }).filter(Boolean).map(Y.name);
    var left = d.allowance == null ? null : num(d.allowance - used);

    var html = '<div class="me-head">' + Y.avatar(e, true) + '<div><h1>' + Y.esc(Y.name(e)) + '</h1>' +
      '<div class="muted">' + Y.esc([e.job_title, e.location].filter(Boolean).join(' · ')) + '</div>' +
      (managers.length ? '<div class="muted small">Manager: ' + Y.esc(managers.join(' and ')) + '</div>' : '') + '</div>' +
      '<span class="grow"></span><button class="btn primary" type="button" data-x="ask">Request holiday</button></div>';

    html += '<div class="tiles">' +
      tile('Holiday left', left == null ? '–' : num(left), left == null ? 'Allowance not set yet' : 'of ' + num(d.allowance) + ' days in ' + y, left != null && left < 0 ? 'bad' : '') +
      tile('Holiday used', num(used), 'days so far in ' + y) +
      tile('Waiting', num(waitDays), waiting.length ? (waiting.length === 1 ? '1 request with your manager' : waiting.length + ' requests with your manager') : 'nothing waiting', waiting.length ? 'warn' : '') +
      tile('Sick', sick, sickTimes ? (sickTimes === 1 ? 'days, 1 time this year' : 'days, ' + sickTimes + ' times this year') : 'days this year') +
      '</div>';

    html += '<section class="me-sect"><h2>My next four weeks</h2>' + weeks() + '</section>';

    var mine = d.holidays.slice().sort(function (a, b) {
      var fa = a.end_date >= t ? 0 : 1, fb = b.end_date >= t ? 0 : 1;
      return fa - fb || (fa ? b.start_date.localeCompare(a.start_date) : a.start_date.localeCompare(b.start_date));
    });
    html += '<section class="me-sect"><h2>My holidays</h2>' + (mine.length ? '<ul class="me-list">' + mine.map(function (h) {
      var past = h.end_date < t;
      var chip = h.status === 'requested' ? '<span class="chip warn">Waiting</span>'
        : h.status === 'approved' ? (past ? '<span class="chip">Taken</span>' : '<span class="chip ok">Approved</span>')
        : '<span class="chip bad">Declined</span>';
      return '<li class="' + (past ? 'past' : '') + '"><div><b>' + Y.esc(Y.niceRange(h.start_date, h.end_date)) + '</b> <span class="muted">' + Y.esc(Y.days1(h.days)) + '</span>' +
        (h.note ? '<div class="muted small">“' + Y.esc(h.note) + '”</div>' : '') + '</div><span class="grow"></span>' + chip +
        (h.status === 'requested' ? '<button class="btn small ghost" type="button" data-withdraw="' + Y.esc(h.id) + '">Withdraw</button>' : '') + '</li>';
    }).join('') + '</ul>' : '<p class="muted">No holidays booked or asked for yet this year.</p>') + '</section>';

    html += '<section class="me-sect"><h2>Sick days</h2>' + (d.sickness.length ? '<ul class="me-list">' + d.sickness.slice().reverse().map(function (x) {
      var n = weekdays(x.start_date, x.end_date || (t < y + '-12-31' ? t : y + '-12-31'));
      return '<li><div><b>' + Y.esc(Y.niceRange(x.start_date, x.end_date)) + '</b> <span class="muted">' + Y.esc(Y.days1(n)) + '</span></div><span class="grow"></span>' +
        (x.fit_note ? '<span class="chip">Fit note</span>' : '') + '</li>';
    }).join('') + '</ul>' : '<p class="muted">None this year.</p>') + '</section>';

    html += '<section class="me-sect"><h2>My details</h2><dl class="kv">' +
      kvRow('Preferred name', e.preferred_name) + kvRow('Pronouns', e.pronouns) + kvRow('Role', e.job_title) + kvRow('Store', e.location) +
      kvRow('Manager', managers.join(', ')) + kvRow('Started', e.start_date ? Y.fmtDate(e.start_date) : '') + kvRow('Work email', e.work_email) +
      '</dl><p class="muted small">Soon you’ll be able to update your preferred name, pronouns, photo, contact details and emergency contact here. Anything else, ask HR.</p></section>';

    view.querySelector('#me-body').innerHTML = html;
  }
  function tile(label, big, small, cls) {
    return '<div class="tile ' + (cls || '') + '"><span class="eyebrow">' + Y.esc(label) + '</span><b>' + Y.esc(String(big)) + '</b><span class="muted small">' + Y.esc(small) + '</span></div>';
  }
  function kvRow(k, v) { return v ? '<dt>' + Y.esc(k) + '</dt><dd>' + Y.esc(v) + '</dd>' : ''; }

  // Four weeks from this Monday. A day shows their shift, holiday, sick, off, or "not out yet"
  // when the rota for that day hasn't been published.
  function weeks() {
    var d = s.data, e = d.employee, t = today(), start = monday(t);
    var mine = Y.rotaGroupsFor(e);
    if (!mine.length) return '<p class="muted">You’re not on a rota. Your holidays and sick days are below.</p>';
    var gids = {}; mine.forEach(function (g) { gids[g.id] = g; });
    var byDay = {}; d.shifts.forEach(function (sh) { (byDay[sh.shift_date] = byDay[sh.shift_date] || []).push(sh); });
    var off = {};
    d.holidays.forEach(function (h) { if (h.status === 'cancelled' || h.status === 'declined') return; for (var x = h.start_date; x <= h.end_date; x = addDays(x, 1)) if (!off[x] || h.status === 'approved') off[x] = h.status === 'approved' ? 'hol' : 'asked'; });
    d.sickness.forEach(function (k) { var end = k.end_date || t; for (var x = k.start_date; x <= end; x = addDays(x, 1)) off[x] = 'sick'; });
    function out(x) { return d.published.some(function (p) { return gids[p.group_id] && p.start_date <= x && p.end_date >= x; }); }
    var html = '', total = 0;
    for (var w = 0; w < 4; w++) {
      var wk = [], hrs = 0;
      for (var i = 0; i < 7; i++) wk.push(addDays(start, w * 7 + i));
      var cells = wk.map(function (x) {
        var dt = d0(x), list = byDay[x] || [], o = off[x], cls = 'day' + (x === t ? ' now' : '') + (x < t ? ' past' : ''), inner;
        if (o === 'hol') { cls += ' hol'; inner = 'Holiday'; }
        else if (o === 'sick') { cls += ' sick'; inner = 'Sick'; }
        else if (list.length) {
          cls += ' in';
          inner = list.map(function (sh) {
            hrs += hours(sh);
            var g = Y.state().groups.filter(function (z) { return z.id === sh.group_id; })[0];
            return '<span class="t">' + Y.esc(shortTime(sh.start_time) + '–' + shortTime(sh.end_time)) + '</span>' + (g && mine.length > 1 ? '<span class="g">' + Y.esc(g.name) + '</span>' : '');
          }).join('');
          if (o === 'asked') inner += '<span class="g">Holiday asked</span>';
        } else if (o === 'asked') { cls += ' asked'; inner = 'Asked'; }
        else if (out(x)) { cls += ' off'; inner = 'Off'; }
        else { cls += ' tbc'; inner = 'Not out yet'; }
        return '<div class="' + cls + '"><span class="dn">' + DOW[dt.getUTCDay()] + ' <b>' + dt.getUTCDate() + '</b></span>' + inner + '</div>';
      }).join('');
      total += hrs;
      html += '<div class="me-week"><div class="me-wk-head"><span class="eyebrow">Week of ' + Y.esc(Y.niceDay(wk[0])) + '</span>' +
        (hrs ? '<span class="muted small">' + num(hrs) + ' hours</span>' : '') + '</div><div class="me-days">' + cells + '</div></div>';
    }
    return html;
  }

  function onBody(e) {
    var b = e.target.closest('[data-x="ask"]'); if (b) { askForm(); return; }
    var w = e.target.closest('[data-withdraw]');
    if (w) {
      if (!window.confirm('Withdraw this holiday request?')) return;
      w.disabled = true;
      Y.api('holiday_cancel', { id: w.getAttribute('data-withdraw') }).then(function () { Y.toast('Request withdrawn'); load(); })
        .catch(function (x) { w.disabled = false; Y.toast(x.message); });
    }
  }

  function askForm() {
    var d = s.data, y = d.year, t = today();
    var used = usedIn(d.holidays.filter(function (h) { return h.status === 'approved'; }), y);
    var waiting = usedIn(d.holidays.filter(function (h) { return h.status === 'requested'; }), y);
    Y.dialog('<form method="dialog" class="formgrid"><h2>Request holiday</h2>' +
      '<div class="two"><label>First day<input type="date" name="a" required min="' + t + '"></label>' +
      '<label>Last day<input type="date" name="b" required min="' + t + '"></label></div>' +
      '<label>Days<input type="number" name="days" min="0.5" max="366" step="0.5" required><small class="muted">Weekdays between the dates. Change it for a half day or if you work weekends.</small></label>' +
      '<label>Note for your manager <small class="muted">(optional)</small><textarea name="note" rows="2" maxlength="300" placeholder="For example, flights already booked"></textarea></label>' +
      '<p class="hint" aria-live="polite"></p><p class="err" role="alert"></p>' +
      '<div class="actions"><button class="btn" value="close" formnovalidate>Close</button><button class="btn primary" type="submit">Send request</button></div></form>', function (dl) {
      var f = dl.querySelector('form'), err = f.querySelector('.err'), hint = f.querySelector('.hint'), touched = false;
      function sum() {
        var n = Number(f.days.value || 0);
        if (!f.a.value || !n) { hint.textContent = ''; return; }
        if (d.allowance == null) { hint.textContent = 'This uses ' + Y.days1(n) + '. Your allowance for ' + y + ' isn’t set yet.'; hint.className = 'hint'; return; }
        var inYear = f.a.value.slice(0, 4) === String(y);
        var left = num(d.allowance - used - waiting - (inYear ? n : 0));
        hint.className = 'hint' + (left < 0 ? ' bad' : '');
        hint.textContent = !inYear ? 'This uses ' + Y.days1(n) + ' of next year’s allowance.'
          : left < 0 ? 'That’s ' + Y.days1(-left) + ' more than you have left in ' + y + '. Your manager can still approve it.'
          : 'This uses ' + Y.days1(n) + '. You’d have ' + Y.days1(left) + ' left in ' + y + (waiting ? ', counting what’s already waiting.' : '.');
      }
      function auto() {
        if (f.a.value && (!f.b.value || f.b.value < f.a.value)) f.b.value = f.a.value;
        if (f.b.value) f.b.min = f.a.value || t;
        if (!touched && f.a.value && f.b.value) f.days.value = weekdays(f.a.value, f.b.value) || '';
        sum();
      }
      f.a.addEventListener('change', auto); f.b.addEventListener('change', auto);
      f.days.addEventListener('input', function () { touched = true; sum(); });
      f.addEventListener('submit', function (ev) {
        if (ev.submitter && ev.submitter.value === 'close') return;
        ev.preventDefault(); err.textContent = '';
        Array.prototype.forEach.call(f.querySelectorAll('button'), function (x) { x.disabled = true; });
        Y.api('holiday_request', { employee_id: s.who, start_date: f.a.value, end_date: f.b.value, days: Number(f.days.value), note: f.note.value })
          .then(function () { dl.close(); Y.toast('Request sent to your manager'); load(); })
          .catch(function (x) { Array.prototype.forEach.call(f.querySelectorAll('button'), function (z) { z.disabled = false; }); err.textContent = x.message; });
      });
    });
  }

  Y.tabs.me = { render: render };
})();
