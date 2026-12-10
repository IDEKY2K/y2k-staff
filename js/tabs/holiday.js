/* Holiday tab (phase 3). Holidays and sick days for everyone, one month at a time, with each
 * person's days used and left for the year (1 Jan to 31 Dec). Requests people send from My page wait
 * at the top (and as ? on the grid) for Approve or Decline. Rotas show approved holidays automatically. */
(function () {
  'use strict';
  var Y = window.Y2K;
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var DOW1 = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  var s = { month: '', filter: '', data: {} };   // data: year -> { holidays, sickness, allowances }
  var view;

  /* ---------- dates ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) { return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function d0(str) { return new Date(str + 'T00:00:00Z'); }
  function addDays(str, n) { var d = d0(str); d.setUTCDate(d.getUTCDate() + n); return iso(d); }
  function today() { var t = new Date(); return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()); }
  function shiftMonth(m, n) { var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + n; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + '-' + pad(mo + 1); }
  function monthDays(m) { var out = [], d = m + '-01'; while (d.slice(0, 7) === m) { out.push(d); d = addDays(d, 1); } return out; }
  function weekdays(a, b) { var n = 0; for (var d = a; d <= b; d = addDays(d, 1)) { var w = d0(d).getUTCDay(); if (w && w < 6) n++; } return n; }
  function nice(str) { var d = d0(str); return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()].slice(0, 3); }
  function niceRange(a, b) { return !b ? nice(a) + ' onwards' : a === b ? nice(a) : nice(a) + ' to ' + nice(b); }
  function num(x) { return Math.round(x * 10) / 10; }

  /* ---------- people, grouped the way the company runs ---------- */
  function sections() {
    var st = Y.state(), people = st.employees.filter(function (p) { return p.active !== false && p.role_status !== 'Hiring' && p.full_name; });
    var placed = {}, out = [];
    var storeName = function (id) { var x = st.stores.filter(function (z) { return z.id === id; })[0]; return x ? x.name : ''; };
    var teams = st.groups.filter(function (g) { return g.kind === 'team'; }), shops = st.groups.filter(function (g) { return g.kind === 'shop'; });
    var teamList = teams.map(function (g) {
      var list = (g.member_ids || []).map(function (id) { return st.byId[id]; }).filter(function (p) { return p && p.active !== false && !placed[p.id]; });
      list.forEach(function (p) { placed[p.id] = 1; });
      return { id: g.id, name: g.name, people: list };
    });
    var shopList = shops.map(function (g) {
      var n = storeName(g.store_id);
      var list = people.filter(function (p) { return !placed[p.id] && p.location === n && Y.shopRole(p); })
        .sort(function (a, b) { return Y.name(a).localeCompare(Y.name(b), 'en-GB'); });
      list.forEach(function (p) { placed[p.id] = 1; });
      return { id: g.id, name: g.name, people: list };
    });
    out = shopList.concat(teamList);
    var rest = people.filter(function (p) { return !placed[p.id]; });
    if (rest.length) out.push({ id: 'other', name: 'Everyone else', people: rest });
    return out.filter(function (x) { return x.people.length; });
  }

  /* ---------- data ---------- */
  function year() { return +s.month.slice(0, 4); }
  function load(force) {
    var y = year();
    if (s.data[y] && !force) { paint(); return; }
    view.querySelector('#h-body').innerHTML = '<div class="loading">Loading…</div>';
    Y.api('holidays_get', { year: y }).then(function (r) { s.data[y] = r; if (year() === y) paint(); })
      .catch(function (e) { view.querySelector('#h-body').innerHTML = '<p class="err">' + Y.esc(e.message) + '</p>'; });
  }
  function D() { return s.data[year()] || { holidays: [], sickness: [], allowances: [], pending: [] }; }
  // holiday days used in the year: each booking's days, split by how many of its weekdays fall in the year
  function usedIn(pid, y) {
    var a = y + '-01-01', b = y + '-12-31';
    return D().holidays.filter(function (h) { return h.employee_id === pid; }).reduce(function (t, h) {
      var all = weekdays(h.start_date, h.end_date), from = h.start_date < a ? a : h.start_date, to = h.end_date > b ? b : h.end_date;
      var part = from > to ? 0 : weekdays(from, to);
      return t + (all ? Number(h.days || 0) * part / all : (from <= to ? Number(h.days || 0) : 0));
    }, 0);
  }
  function sickIn(pid, y) {
    var a = y + '-01-01', b = y + '-12-31', t = today();
    return D().sickness.filter(function (x) { return x.employee_id === pid; }).reduce(function (n, x) {
      var e = x.end_date || (t < b ? t : b), from = x.start_date < a ? a : x.start_date, to = e > b ? b : e;
      return n + (from > to ? 0 : weekdays(from, to));
    }, 0);
  }
  function allowance(pid) { var x = D().allowances.filter(function (a) { return a.employee_id === pid; })[0]; return x && x.days != null ? Number(x.days) : null; }

  /* ---------- page ---------- */
  function render(el) {
    view = el;
    if (!s.month) s.month = today().slice(0, 7);
    var opts = '<option value="">Everyone</option>' + sections().map(function (x) { return '<option value="' + Y.esc(x.id) + '"' + (x.id === s.filter ? ' selected' : '') + '>' + Y.esc(x.name) + '</option>'; }).join('');
    view.innerHTML =
      '<div class="bar rota-bar">' +
      '<select id="h-filter" aria-label="Show">' + opts + '</select>' +
      '<div class="monthnav"><button class="btn small ghost" id="h-prev" type="button" aria-label="Previous month">‹</button><b id="h-month"></b><button class="btn small ghost" id="h-next" type="button" aria-label="Next month">›</button></div>' +
      '<span class="grow"></span>' +
      '<button class="btn small" type="button" id="h-sick">Add sick day</button>' +
      '<button class="btn small primary" type="button" id="h-add">Add holiday</button>' +
      '</div><div id="h-body"></div>';
    view.querySelector('#h-filter').onchange = function (e) { s.filter = e.target.value; paint(); };
    view.querySelector('#h-prev').onclick = function () { s.month = shiftMonth(s.month, -1); load(); };
    view.querySelector('#h-next').onclick = function () { s.month = shiftMonth(s.month, 1); load(); };
    view.querySelector('#h-add').onclick = function () { holidayForm({}); };
    view.querySelector('#h-sick').onclick = function () { sickForm({}); };
    view.querySelector('#h-body').onclick = onGrid;
    Y.onDecide(view.querySelector('#h-body'), function () { load(true); });
    load();
  }

  function paint() {
    view.querySelector('#h-month').textContent = MONTHS[+s.month.slice(5, 7) - 1] + ' ' + s.month.slice(0, 4);
    var dates = monthDays(s.month), t = today(), y = year(), d = D();
    var mark = {};
    d.holidays.forEach(function (h) { for (var x = h.start_date; x <= h.end_date; x = addDays(x, 1)) if (x.slice(0, 7) === s.month) mark[h.employee_id + '|' + x] = { kind: 'hol', id: h.id }; });
    d.sickness.forEach(function (k) { var e = k.end_date || (t > dates[dates.length - 1] ? dates[dates.length - 1] : t); for (var x = k.start_date; x <= e; x = addDays(x, 1)) if (x.slice(0, 7) === s.month) mark[k.employee_id + '|' + x] = { kind: 'sick', id: k.id }; });
    (d.pending || []).forEach(function (h) { for (var x = h.start_date; x <= h.end_date; x = addDays(x, 1)) if (x.slice(0, 7) === s.month && !mark[h.employee_id + '|' + x]) mark[h.employee_id + '|' + x] = { kind: 'ask', id: h.id }; });
    var all = sections(), secs = all.filter(function (x) { return !s.filter || x.id === s.filter; });
    var head = '<tr><th class="nm">Name</th>' + dates.map(function (x) {
      var w = d0(x).getUTCDay();
      return '<th class="' + (w % 6 === 0 ? 'we' : '') + (x === t ? ' now' : '') + '">' + DOW1[w] + '<small>' + +x.slice(8) + '</small></th>';
    }).join('') + '<th class="sum" title="Holiday days used in ' + y + '">Used</th><th class="sum" title="Holiday days left in ' + y + '">Left</th><th class="sum" title="Sick days in ' + y + '">Sick</th></tr>';
    var shown = {}; secs.forEach(function (x) { x.people.forEach(function (p) { shown[p.id] = 1; }); });
    var reqs = (d.pending || []).filter(function (r) { return shown[r.employee_id]; });
    var html = (reqs.length ? '<section class="card reqs"><h2>Holiday requests <span class="chip warn">' + reqs.length + '</span></h2>' +
      reqs.map(function (r) { var sec = sectionOf(all, r.employee_id); return Y.requestHtml(r, alsoOff(sec, r), sec && sec.name); }).join('') + '</section>' : '') +
      '<p class="muted small daynote">Tap a day to add a holiday, or tap a booked day to change it. Used and left count the whole of ' + y + ' (1 Jan to 31 Dec).</p>' +
      '<div class="scroll hgrid"><table class="hol"><thead>' + head + '</thead>';
    secs.forEach(function (sec) {
      html += '<tbody><tr class="sec"><th colspan="' + (dates.length + 4) + '">' + Y.esc(sec.name) + '</th></tr>';
      sec.people.forEach(function (p) {
        var used = usedIn(p.id, y), al = allowance(p.id), sick = sickIn(p.id, y);
        html += '<tr><td class="nm"><button class="link" type="button" data-person="' + Y.esc(p.id) + '">' + Y.esc(Y.name(p)) + '</button></td>' + dates.map(function (x) {
          var m = mark[p.id + '|' + x], w = d0(x).getUTCDay(), cls = (w % 6 === 0 ? 'we' : '') + (x === t ? ' now' : '');
          if (m) return '<td class="' + cls + ' ' + m.kind + '"><button type="button" data-open="' + m.kind + ':' + Y.esc(m.id) + '" aria-label="' + ({ hol: 'Holiday', sick: 'Sick', ask: 'Holiday asked for' })[m.kind] + ', ' + Y.esc(Y.name(p) + ' ' + nice(x)) + '">' + ({ hol: 'H', sick: 'S', ask: '?' })[m.kind] + '</button></td>';
          return '<td class="' + cls + '"><button type="button" data-new="' + Y.esc(p.id) + '|' + x + '" aria-label="Add holiday for ' + Y.esc(Y.name(p) + ' on ' + nice(x)) + '"></button></td>';
        }).join('') +
          '<td class="sum">' + (used ? num(used) : '–') + '</td>' +
          '<td class="sum"><button class="link" type="button" data-allow="' + Y.esc(p.id) + '" title="Set ' + Y.esc(Y.name(p)) + '’s allowance for ' + y + '">' + (al == null ? 'Set' : num(al - used)) + '</button></td>' +
          '<td class="sum">' + (sick || '–') + '</td></tr>';
      });
      html += '</tbody>';
    });
    html += '</table></div><p class="muted small legend-line"><span class="key hol">H</span> holiday <span class="key ask">?</span> asked for <span class="key sick">S</span> sick</p>';
    view.querySelector('#h-body').innerHTML = html;
  }

  function sectionOf(all, pid) { return all.filter(function (x) { return x.people.some(function (p) { return p.id === pid; }); })[0]; }
  // Others in the same shop or team who are off, or have asked to be, on any of the requested days.
  function alsoOff(sec, r) {
    if (!sec) return [];
    var d = D(), ids = {};
    d.holidays.concat(d.pending || []).forEach(function (h) {
      if (h.id !== r.id && h.employee_id !== r.employee_id && h.start_date <= r.end_date && h.end_date >= r.start_date) ids[h.employee_id] = 1;
    });
    return sec.people.filter(function (p) { return ids[p.id]; }).map(Y.name);
  }
  function decideForm(r) {
    var all = sections(), sec = sectionOf(all, r.employee_id);
    Y.dialog('<h2>Holiday request</h2>' + Y.requestHtml(r, alsoOff(sec, r), sec && sec.name) +
      '<div class="actions"><button class="btn" type="button" data-x="close">Close</button></div>', function (dl) {
      dl.querySelector('[data-x="close"]').onclick = function () { dl.close(); };
      Y.onDecide(dl, function () { dl.close(); load(true); });
    });
  }

  function onGrid(e) {
    var b = e.target.closest('[data-new],[data-open],[data-allow]'); if (!b) return;
    if (b.hasAttribute('data-new')) { var x = b.getAttribute('data-new').split('|'); holidayForm({ employee_id: x[0], start_date: x[1], end_date: x[1] }); }
    if (b.hasAttribute('data-open')) {
      var o = b.getAttribute('data-open').split(':'), d = D();
      if (o[0] === 'ask') { var r = (d.pending || []).filter(function (h) { return h.id === o[1]; })[0]; if (r) decideForm(r); }
      else if (o[0] === 'hol') holidayForm(d.holidays.filter(function (h) { return h.id === o[1]; })[0] || {});
      else sickForm(d.sickness.filter(function (k) { return k.id === o[1]; })[0] || {});
    }
    if (b.hasAttribute('data-allow')) allowanceForm(b.getAttribute('data-allow'));
  }

  /* ---------- forms ---------- */
  var dialog = Y.dialog;
  function peopleOptions(sel) {
    var list = Y.state().employees.filter(function (p) { return p.active !== false && p.role_status !== 'Hiring' && p.full_name; })
      .sort(function (a, b) { return Y.name(a).localeCompare(Y.name(b), 'en-GB'); });
    return '<option value="">Choose…</option>' + list.map(function (p) { return '<option value="' + Y.esc(p.id) + '"' + (p.id === sel ? ' selected' : '') + '>' + Y.esc(Y.name(p) + (p.location ? ' · ' + p.location : '')) + '</option>'; }).join('');
  }
  function busy(f, on) { Array.prototype.forEach.call(f.querySelectorAll('button'), function (b) { b.disabled = on; }); }
  function done(msg) { Y.toast(msg); load(true); }

  function holidayForm(h) {
    var editing = !!h.id;
    dialog('<form method="dialog" class="formgrid"><h2>' + (editing ? 'Holiday' : 'Add holiday') + '</h2>' +
      '<label>Who<select name="who" required>' + peopleOptions(h.employee_id) + '</select></label>' +
      '<div class="two"><label>First day<input type="date" name="a" required value="' + Y.esc(h.start_date || '') + '"></label>' +
      '<label>Last day<input type="date" name="b" required value="' + Y.esc(h.end_date || h.start_date || '') + '"></label></div>' +
      '<label>Days of allowance<input type="number" name="days" min="0" max="366" step="0.5" required value="' + Y.esc(h.days != null ? num(h.days) : '') + '"><small class="muted">Weekdays between the dates. Change it for half days or weekend workers.</small></label>' +
      '<p class="err" role="alert"></p>' +
      '<div class="actions">' + (editing ? '<button class="btn danger-text" type="button" data-x="cancel-hol">Cancel this holiday</button><span class="grow"></span>' : '') +
      '<button class="btn" value="close" formnovalidate>Close</button><button class="btn primary" type="submit">Save</button></div></form>', function (d) {
      var f = d.querySelector('form'), err = f.querySelector('.err'), daysIn = f.days, touched = editing;
      function auto() { if (touched || !f.a.value) return; if (!f.b.value || f.b.value < f.a.value) f.b.value = f.a.value; daysIn.value = weekdays(f.a.value, f.b.value); }
      f.a.addEventListener('change', auto); f.b.addEventListener('change', auto); daysIn.addEventListener('input', function () { touched = true; });
      auto();
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'close') return;
        e.preventDefault(); err.textContent = ''; busy(f, true);
        Y.api('holiday_save', { id: h.id || null, employee_id: f.who.value, start_date: f.a.value, end_date: f.b.value, days: Number(daysIn.value) })
          .then(function () { d.close(); done(editing ? 'Holiday updated' : 'Holiday added'); })
          .catch(function (x) { busy(f, false); err.textContent = x.message; });
      });
      var c = f.querySelector('[data-x="cancel-hol"]');
      if (c) c.onclick = function () {
        if (!window.confirm('Cancel this holiday? The days go back on their allowance.')) return;
        busy(f, true);
        Y.api('holiday_cancel', { id: h.id }).then(function () { d.close(); done('Holiday cancelled'); }).catch(function (x) { busy(f, false); err.textContent = x.message; });
      };
    });
  }

  function sickForm(k) {
    var editing = !!k.id;
    dialog('<form method="dialog" class="formgrid"><h2>' + (editing ? 'Sick' : 'Add sick day') + '</h2>' +
      '<label>Who<select name="who" required>' + peopleOptions(k.employee_id) + '</select></label>' +
      '<div class="two"><label>First day<input type="date" name="a" required value="' + Y.esc(k.start_date || today()) + '"></label>' +
      '<label>Last day<input type="date" name="b" value="' + Y.esc(k.end_date || (editing ? '' : k.start_date || today())) + '"></label></div>' +
      '<small class="muted">Leave the last day empty if they’re still off.</small>' +
      '<label class="check"><input type="checkbox" name="fit"' + (k.fit_note ? ' checked' : '') + '> Fit note received</label>' +
      '<p class="muted small">Only the dates are kept here, never the reason.</p>' +
      '<p class="err" role="alert"></p>' +
      '<div class="actions">' + (editing ? '<button class="btn danger-text" type="button" data-x="del">Remove</button><span class="grow"></span>' : '') +
      '<button class="btn" value="close" formnovalidate>Close</button><button class="btn primary" type="submit">Save</button></div></form>', function (d) {
      var f = d.querySelector('form'), err = f.querySelector('.err');
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'close') return;
        e.preventDefault(); err.textContent = ''; busy(f, true);
        Y.api('sick_save', { id: k.id || null, employee_id: f.who.value, start_date: f.a.value, end_date: f.b.value || null, fit_note: f.fit.checked })
          .then(function () { d.close(); done(editing ? 'Sick record updated' : 'Sick day added'); })
          .catch(function (x) { busy(f, false); err.textContent = x.message; });
      });
      var del = f.querySelector('[data-x="del"]');
      if (del) del.onclick = function () {
        if (!window.confirm('Remove this sick record?')) return;
        busy(f, true);
        Y.api('sick_delete', { id: k.id }).then(function () { d.close(); done('Sick record removed'); }).catch(function (x) { busy(f, false); err.textContent = x.message; });
      };
    });
  }

  function allowanceForm(pid) {
    var p = Y.state().byId[pid], y = year(), al = allowance(pid), used = usedIn(pid, y);
    dialog('<form method="dialog" class="formgrid"><h2>' + Y.esc(Y.name(p)) + '’s holiday in ' + y + '</h2>' +
      '<p class="muted small">' + Y.esc([p.job_title, p.working_pattern].filter(Boolean).join(' · ')) + '. Used so far: ' + num(used) + ' days.</p>' +
      '<label>Allowance for ' + y + ' (days)<input type="number" name="days" min="0" max="60" step="0.5" value="' + (al == null ? '' : num(al)) + '"><small class="muted">Full time is usually 28 days including bank holidays. Leave empty if not set.</small></label>' +
      '<p class="err" role="alert"></p>' +
      '<div class="actions"><button class="btn" value="close" formnovalidate>Close</button><button class="btn primary" type="submit">Save</button></div></form>', function (d) {
      var f = d.querySelector('form'), err = f.querySelector('.err');
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'close') return;
        e.preventDefault(); busy(f, true);
        Y.api('allowance_save', { employee_id: pid, year: y, days: f.days.value === '' ? null : Number(f.days.value) })
          .then(function () { d.close(); done('Allowance saved'); })
          .catch(function (x) { busy(f, false); err.textContent = x.message; });
      });
    });
  }

  Y.tabs.holiday = { render: render };
})();
