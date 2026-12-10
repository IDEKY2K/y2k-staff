/* Rota tab (phase 2).
 * Manager view: a store's month as a grid, quick shift entry, upload, copy last month, warnings, publish.
 * Staff view: the same month read-only, published rotas only, no warnings.
 * Warnings never block anything (Sameer, 10 Dec). Breaks are not deducted automatically (break rule paused). */
(function () {
  'use strict';
  var Y = window.Y2K;
  var DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var s = { storeId: '', month: '', mode: 'manager', period: null, shifts: [], elsewhere: [], roster: [], warnings: {}, loading: false };
  var view;

  /* ---------- dates and times ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) { return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function d0(str) { return new Date(str + 'T00:00:00Z'); }
  function addDays(str, n) { var d = d0(str); d.setUTCDate(d.getUTCDate() + n); return iso(d); }
  function days(a, b) { var out = []; for (var x = a; x <= b; x = addDays(x, 1)) out.push(x); return out; }
  function thisMonth() { var t = new Date(); return t.getFullYear() + '-' + pad(t.getMonth() + 1); }
  function shiftMonth(m, n) { var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + n; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + '-' + pad(mo + 1); }
  function monthLabel(m) { return MONTHS[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4); }
  function mins(t) { var p = String(t).split(':'); return +p[0] * 60 + +p[1]; }
  function hhmm(t) { return String(t).slice(0, 5); }
  function short(t) { var h = +t.slice(0, 2), m = t.slice(3, 5); return m === '00' ? String(h) : h + ':' + m; }
  function hours(sh) { return Math.max(0, mins(sh.end_time) - mins(sh.start_time) - (sh.break_minutes || 0)) / 60; }
  function fmtH(h) { return (Math.round(h * 100) / 100).toString(); }
  function niceDate(str) { var d = d0(str); return DOW[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()].slice(0, 3); }

  // "10-18", "10–6", "9:30-17:30", "0930-1730", "10am-6pm", "9.30-5.30", "9-5:30",
  // "*13:00 - 18:45", "10:00-18:30??", "12:30-21:30 (1 hr break)" -> {start, end, brk}
  function parseShift(str) {
    var raw = String(str || '').toLowerCase(), brk = null, bm;
    if ((bm = /\((?:[^)]*?)(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minutes)\b/.exec(raw))) brk = Math.round(+bm[1] * (/^h/.test(bm[2]) ? 60 : 1));
    var t = raw.replace(/\(.*$/, '').replace(/[*?]/g, '').trim().replace(/[–—]/g, '-').replace(/\s+/g, '').replace(/\bto\b/g, '-');
    var m = /^(\d{1,2})(?:[:.]?(\d{2}))?(am|pm)?-(\d{1,2})(?:[:.]?(\d{2}))?(am|pm)?$/.exec(t);
    if (!m) return null;
    function to24(h, mi, ap) { h = +h; mi = +(mi || 0); if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; return h * 60 + mi; }
    var a = to24(m[1], m[2], m[3]), b = to24(m[4], m[5], m[6]);
    if (!m[6] && b <= a && b < 12 * 60) b += 12 * 60;   // "10-6" means 10:00 to 18:00
    if (a >= b || b > 24 * 60 - 1 || +(m[2] || 0) > 59 || +(m[5] || 0) > 59) return null;
    var f = function (x) { return pad(Math.floor(x / 60)) + ':' + pad(x % 60); };
    return { start: f(a), end: f(b), brk: brk != null && brk <= 240 ? brk : null };
  }

  /* ---------- data ---------- */
  function store() { return Y.state().stores.filter(function (x) { return x.id === s.storeId; })[0]; }
  function person(id) { return Y.state().byId[id]; }
  function rosterFor(storeName) {
    var inStore = Y.state().employees.filter(function (p) {
      return p.active !== false && p.role_status !== 'Hiring' &&
        (p.location === storeName || (p.additional_locations || []).indexOf(storeName) >= 0);
    });
    var seen = {}; inStore.forEach(function (p) { seen[p.id] = 1; });
    s.shifts.forEach(function (sh) { if (!seen[sh.employee_id] && person(sh.employee_id)) { seen[sh.employee_id] = 1; inStore.push(person(sh.employee_id)); } });
    return inStore.sort(function (a, b) {
      var ah = a.location === storeName ? 0 : 1, bh = b.location === storeName ? 0 : 1;
      return ah - bh || Y.name(a).localeCompare(Y.name(b), 'en-GB');
    });
  }

  function load() {
    var st = store(); if (!st) return;
    s.loading = true; paint();
    var ids = rosterFor(st.name).map(function (p) { return p.id; });
    Y.api('rota_get', { store_id: s.storeId, month: s.month, employee_ids: ids }).then(function (r) {
      s.period = r.period; s.shifts = r.shifts || []; s.elsewhere = r.elsewhere || [];
      s.roster = rosterFor(st.name);
      s.loading = false; check(); paint();
    }).catch(function (e) { s.loading = false; view.querySelector('#rota-body').innerHTML = '<p class="err">' + Y.esc(e.message) + '</p>'; });
  }

  /* ---------- warnings (never block) ---------- */
  function check() {
    var st = store(), w = {}, p = s.period;
    function add(pid, date, msg) { (w[pid] = w[pid] || []).push({ date: date, msg: msg }); }
    var all = s.shifts.concat(s.elsewhere);
    var byPerson = {};
    all.forEach(function (sh) { (byPerson[sh.employee_id] = byPerson[sh.employee_id] || []).push(sh); });
    Object.keys(byPerson).forEach(function (pid) {
      var list = byPerson[pid].sort(function (a, b) { return (a.shift_date + a.start_time) < (b.shift_date + b.start_time) ? -1 : 1; });
      var dates = {}; list.forEach(function (sh) { (dates[sh.shift_date] = dates[sh.shift_date] || []).push(sh); });
      var inPeriod = function (d) { return d >= p.start_date && d <= p.end_date; };
      // more than one shift in a day
      Object.keys(dates).forEach(function (d) { if (dates[d].length > 1 && inPeriod(d)) add(pid, d, 'More than one shift on ' + niceDate(d)); });
      // days in a row
      if (st.warn_max_days) {
        var run = 0, prev = null;
        Object.keys(dates).sort().forEach(function (d) {
          run = prev && addDays(prev, 1) === d ? run + 1 : 1; prev = d;
          if (run === st.warn_max_days + 1 && inPeriod(d)) add(pid, d, (st.warn_max_days + 1) + ' days in a row, up to ' + niceDate(d));
        });
      }
      // rest between shifts
      if (st.warn_min_rest_hours) {
        for (var i = 1; i < list.length; i++) {
          var a = list[i - 1], b = list[i];
          var gap = (d0(b.shift_date) - d0(a.shift_date)) / 6e4 + mins(b.start_time) - mins(a.end_time);
          if (gap >= 0 && gap < st.warn_min_rest_hours * 60 && inPeriod(b.shift_date)) add(pid, b.shift_date, 'Only ' + fmtH(gap / 60) + 'h rest before ' + niceDate(b.shift_date));
        }
      }
      // weekly hours (Mon to Sun)
      if (st.warn_max_week_hours) {
        var weeks = {};
        list.forEach(function (sh) { var d = d0(sh.shift_date), mon = addDays(sh.shift_date, -((d.getUTCDay() + 6) % 7)); weeks[mon] = (weeks[mon] || 0) + hours(sh); });
        Object.keys(weeks).forEach(function (mon) {
          if (weeks[mon] > st.warn_max_week_hours && (inPeriod(mon) || inPeriod(addDays(mon, 6)))) add(pid, mon, fmtH(weeks[mon]) + 'h in the week of ' + niceDate(mon));
        });
      }
    });
    // a full weekend off in the period, for people on this store's rota
    if (st.warn_weekend_off) {
      s.roster.forEach(function (pp) {
        var worked = {}; (byPerson[pp.id] || []).forEach(function (sh) { worked[sh.shift_date] = 1; });
        if (!(byPerson[pp.id] || []).some(function (sh) { return sh.shift_date >= p.start_date && sh.shift_date <= p.end_date; })) return;
        var ok = days(p.start_date, p.end_date).some(function (d) { return d0(d).getUTCDay() === 6 && addDays(d, 1) <= p.end_date && !worked[d] && !worked[addDays(d, 1)]; });
        if (!ok) add(pp.id, null, 'No full weekend off this period');
      });
    }
    s.warnings = w;
  }

  /* ---------- painting ---------- */
  function render(el) {
    view = el;
    var stores = Y.state().stores;
    // Links from a profile: #rota?store=<id>&month=YYYY-MM
    var q = (location.hash.split('?')[1] || '').split('&').reduce(function (o, kv) { var x = kv.split('='); if (x[0]) o[x[0]] = decodeURIComponent(x[1] || ''); return o; }, {});
    if (q.store && stores.some(function (x) { return x.id === q.store; })) s.storeId = q.store;
    if (/^\d{4}-\d{2}$/.test(q.month || '')) s.month = q.month;
    if (!s.storeId) { var first = stores.filter(function (x) { return x.kind === 'store'; })[0] || stores[0]; s.storeId = first ? first.id : ''; }
    if (!s.month) s.month = thisMonth();
    view.innerHTML =
      '<div class="bar rota-bar">' +
      '<select id="r-store" aria-label="Store">' + stores.map(function (x) { return '<option value="' + Y.esc(x.id) + '"' + (x.id === s.storeId ? ' selected' : '') + '>' + Y.esc(x.name) + '</option>'; }).join('') + '</select>' +
      '<div class="monthnav"><button class="btn small ghost" id="r-prev" type="button" aria-label="Previous month">‹</button><b id="r-month"></b><button class="btn small ghost" id="r-next" type="button" aria-label="Next month">›</button></div>' +
      '<div class="seg" role="group" aria-label="View"><button type="button" data-mode="manager">Manager view</button><button type="button" data-mode="staff">Staff view</button></div>' +
      '</div><div id="rota-tools" class="actions rota-tools"></div><div id="rota-body"></div>';
    view.querySelector('#r-store').onchange = function (e) { s.storeId = e.target.value; load(); };
    view.querySelector('#r-prev').onclick = function () { s.month = shiftMonth(s.month, -1); load(); };
    view.querySelector('#r-next').onclick = function () { s.month = shiftMonth(s.month, 1); load(); };
    view.querySelector('.seg').onclick = function (e) { var b = e.target.closest('[data-mode]'); if (b) { s.mode = b.getAttribute('data-mode'); paint(); } };
    load();
  }

  function paint() {
    if (!view) return;
    view.querySelector('#r-month').textContent = monthLabel(s.month);
    Array.prototype.forEach.call(view.querySelectorAll('.seg [data-mode]'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-mode') === s.mode)); });
    var body = view.querySelector('#rota-body'), tools = view.querySelector('#rota-tools');
    if (s.loading || !s.period) { body.innerHTML = '<div class="loading">Loading…</div>'; tools.innerHTML = ''; return; }
    var p = s.period, pub = p.status === 'published', mgr = s.mode === 'manager';

    tools.innerHTML = mgr ?
      '<span class="chip ' + (pub ? 'ok' : 'warn') + '">' + (pub ? 'Published' : 'Draft') + '</span>' +
      '<span class="muted small">' + Y.esc(niceDate(p.start_date) + ' to ' + niceDate(p.end_date)) + '</span>' +
      '<button class="btn small" type="button" data-act="period">Period dates</button>' +
      '<button class="btn small" type="button" data-act="upload">Upload</button>' +
      '<button class="btn small" type="button" data-act="template">Download template</button>' +
      '<button class="btn small" type="button" data-act="copy">Copy last month</button>' +
      '<button class="btn small" type="button" data-act="rules">Warning rules</button>' +
      '<button class="btn small ' + (pub ? '' : 'primary') + '" type="button" data-act="publish">' + (pub ? 'Unpublish' : 'Publish') + '</button>'
      : '<span class="muted small">What staff see: the published rota, read-only.</span>';
    tools.onclick = onTool;

    if (!mgr && !pub) { body.innerHTML = '<div class="card"><p class="muted">This month’s rota hasn’t been published yet.</p></div>'; return; }

    var ds = days(p.start_date, p.end_date), by = {};
    s.shifts.forEach(function (sh) { if (sh.shift_date >= p.start_date && sh.shift_date <= p.end_date) (by[sh.employee_id + sh.shift_date] = by[sh.employee_id + sh.shift_date] || []).push(sh); });
    var wcells = {};
    if (mgr) Object.keys(s.warnings).forEach(function (pid) { s.warnings[pid].forEach(function (x) { if (x.date) wcells[pid + x.date] = (wcells[pid + x.date] ? wcells[pid + x.date] + '\n' : '') + x.msg; }); });

    var today = iso(new Date(Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())));
    var head = '<tr><th class="name-col">Name</th>' + ds.map(function (d) {
      var dd = d0(d), we = dd.getUTCDay() === 0 || dd.getUTCDay() === 6;
      return '<th class="' + (we ? 'we' : '') + (d === today ? ' today' : '') + '"><span>' + DOW[dd.getUTCDay()] + '</span><b>' + dd.getUTCDate() + '</b></th>';
    }).join('') + '<th class="tot">Hours</th></tr>';

    var rows = s.roster.map(function (pp) {
      var total = 0;
      var cells = ds.map(function (d) {
        var list = by[pp.id + d] || [], dd = d0(d), we = dd.getUTCDay() === 0 || dd.getUTCDay() === 6;
        list.forEach(function (sh) { total += hours(sh); });
        var txt = list.map(function (sh) { return short(hhmm(sh.start_time)) + '–' + short(hhmm(sh.end_time)); }).join('<br>');
        var warn = wcells[pp.id + d];
        var cls = 'cell' + (we ? ' we' : '') + (list.length ? ' on' : '') + (warn ? ' warn' : '');
        var title = list.map(function (sh) { return hhmm(sh.start_time) + '–' + hhmm(sh.end_time) + (sh.break_minutes ? ', ' + sh.break_minutes + ' min break' : '') + (sh.note ? ', ' + sh.note : ''); }).join('\n') + (warn ? (list.length ? '\n' : '') + '⚠ ' + warn : '');
        return mgr
          ? '<td class="' + cls + '"><button type="button" data-cell="' + Y.esc(pp.id + '|' + d) + '" title="' + Y.esc(title || 'Add a shift') + '">' + (txt || '<span class="add">+</span>') + '</button></td>'
          : '<td class="' + cls + '" title="' + Y.esc(title) + '">' + txt + '</td>';
      }).join('');
      var other = pp.location !== store().name ? '<span class="muted small"> · ' + Y.esc(pp.location || '') + '</span>' : '';
      return '<tr><th class="name-col"><button class="link" type="button" data-person="' + Y.esc(pp.id) + '">' + Y.esc(Y.name(pp)) + '</button>' + other +
        '<span class="role">' + Y.esc(pp.job_title || '') + '</span></th>' + cells + '<td class="tot mono">' + fmtH(total) + '</td></tr>';
    }).join('');

    var wl = '';
    if (mgr) {
      var items = [];
      s.roster.forEach(function (pp) { (s.warnings[pp.id] || []).forEach(function (x) { items.push('<li><button class="link" type="button" data-person="' + Y.esc(pp.id) + '">' + Y.esc(Y.name(pp)) + '</button>: ' + Y.esc(x.msg) + '</li>'); }); });
      wl = '<div class="card warnlist"><h3>' + (items.length ? items.length + ' warning' + (items.length === 1 ? '' : 's') : 'No warnings') + '</h3>' +
        (items.length ? '<ul>' + items.join('') + '</ul><p class="muted small">Warnings never stop you saving or publishing.</p>' : '<p class="muted small">Checks: shifts on the same day, days in a row, rest between shifts, weekly hours and a full weekend off, using this store’s warning rules.</p>') + '</div>';
    }

    body.innerHTML = s.roster.length
      ? '<div class="rota-wrap"><table class="rota">' + '<thead>' + head + '</thead><tbody>' + rows + '</tbody></table></div>' + wl
      : '<div class="card"><p class="muted">No one in the directory is based at ' + Y.esc(store().name) + ' yet.</p></div>';
    body.onclick = function (e) { var b = e.target.closest('[data-cell]'); if (b) { var v = b.getAttribute('data-cell').split('|'); editCell(v[0], v[1]); } };
  }

  /* ---------- dialogs ---------- */
  function dialog(html, onReady) {
    var d = document.createElement('dialog'); d.className = 'dlg' + (/class="formgrid wide"/.test(html) ? ' wide' : ''); d.innerHTML = html;
    document.body.appendChild(d);
    d.addEventListener('close', function () { d.remove(); });
    d.addEventListener('click', function (e) { if (e.target === d) d.close(); });
    d.showModal(); if (onReady) onReady(d);
    return d;
  }

  function editCell(pid, date) {
    var list = s.shifts.filter(function (sh) { return sh.employee_id === pid && sh.shift_date === date; });
    var sh = list[0] || null, pp = person(pid);
    dialog('<form method="dialog" class="formgrid"><h2>' + Y.esc(Y.name(pp)) + '</h2><p class="muted">' + Y.esc(niceDate(date)) + ' · ' + Y.esc(store().name) + '</p>' +
      '<label>Shift<input name="shift" placeholder="10-6 or 9:30-17:30" autocomplete="off" value="' + Y.esc(sh ? short(hhmm(sh.start_time)) + '-' + short(hhmm(sh.end_time)) : '') + '"></label>' +
      '<label>Break (minutes, optional)<input name="brk" inputmode="numeric" value="' + Y.esc(sh && sh.break_minutes != null ? sh.break_minutes : '') + '"></label>' +
      '<label>Note (optional)<input name="note" maxlength="200" value="' + Y.esc(sh && sh.note || '') + '"></label>' +
      (list.length > 1 ? '<p class="muted small">This person has ' + list.length + ' shifts this day. You’re editing the first.</p>' : '') +
      '<p class="err" role="alert"></p><div class="actions">' +
      (sh ? '<button class="btn" type="button" data-x="del">Remove shift</button>' : '') +
      (sh ? '<button class="btn" type="button" data-x="addanother">Add another</button>' : '') +
      '<button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="submit" data-x="save">Save</button></div></form>',
      function (d) {
        var f = d.querySelector('form'), err = d.querySelector('.err'), editing = sh;
        f.shift.focus(); f.shift.select();
        f.addEventListener('submit', function (e) {
          if (e.submitter && e.submitter.value === 'cancel') return;
          e.preventDefault();
          var v = f.shift.value.trim();
          if (!v || /^(off|-)$/i.test(v)) { if (editing) del(editing, d); else d.close(); return; }
          var t = parseShift(v);
          if (!t) { err.textContent = 'Type a shift like 10-6, 9:30-17:30 or 10am-6pm.'; return; }
          var data = { store_id: s.storeId, employee_id: pid, shift_date: date, start_time: t.start, end_time: t.end, break_minutes: f.brk.value.trim(), note: f.note.value.trim() };
          if (editing) data.id = editing.id;
          Y.api('shift_save', data).then(function (r) {
            s.shifts = s.shifts.filter(function (x) { return x.id !== r.shift.id; }).concat([r.shift]);
            d.close(); check(); paint();
          }).catch(function (x) { err.textContent = x.message; });
        });
        d.addEventListener('click', function (e) {
          var b = e.target.closest('[data-x]'); if (!b) return;
          if (b.getAttribute('data-x') === 'del') del(editing, d);
          if (b.getAttribute('data-x') === 'addanother') { editing = null; f.shift.value = ''; f.brk.value = ''; f.note.value = ''; f.shift.focus(); b.remove(); }
        });
      });
  }
  function del(sh, d) {
    Y.api('shift_delete', { id: sh.id }).then(function () {
      s.shifts = s.shifts.filter(function (x) { return x.id !== sh.id; }); d.close(); check(); paint();
    }).catch(function (x) { Y.toast(x.message); });
  }

  function onTool(e) {
    var b = e.target.closest('[data-act]'); if (!b) return;
    var act = b.getAttribute('data-act'), p = s.period;
    if (act === 'publish') {
      b.disabled = true;
      Y.api('period_save', { id: p.id, store_id: s.storeId, start_date: p.start_date, end_date: p.end_date, publish: p.status !== 'published' })
        .then(function (r) { s.period = r.period; paint(); Y.toast(r.period.status === 'published' ? 'Published' : 'Back to draft'); })
        .catch(function (x) { b.disabled = false; Y.toast(x.message); });
    }
    if (act === 'period') periodDialog();
    if (act === 'rules') rulesDialog();
    if (act === 'template') template();
    if (act === 'upload') pickFile();
    if (act === 'copy') copyLast();
  }

  function periodDialog() {
    var p = s.period;
    dialog('<form method="dialog" class="formgrid"><h2>Period dates</h2><p class="muted">Match the rota to your fiscal month. The weekend-off check uses these dates.</p>' +
      '<label>First day<input type="date" name="a" value="' + p.start_date + '" required></label>' +
      '<label>Last day<input type="date" name="b" value="' + p.end_date + '" required></label><p class="err"></p>' +
      '<div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>', function (d) {
      var f = d.querySelector('form');
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'cancel') return;
        e.preventDefault();
        Y.api('period_save', { id: p.id, store_id: s.storeId, start_date: f.a.value, end_date: f.b.value })
          .then(function () { d.close(); load(); }).catch(function (x) { d.querySelector('.err').textContent = x.message; });
      });
    });
  }

  function rulesDialog() {
    var st = store(), v = function (x) { return x == null ? '' : x; };
    dialog('<form method="dialog" class="formgrid"><h2>Warning rules · ' + Y.esc(st.name) + '</h2><p class="muted">Leave a box empty to switch that warning off. Warnings never block a rota.</p>' +
      '<label>Most days in a row<input name="md" inputmode="numeric" value="' + v(st.warn_max_days) + '"></label>' +
      '<label>Least rest between shifts (hours)<input name="mr" inputmode="decimal" value="' + v(st.warn_min_rest_hours) + '"></label>' +
      '<label>Most hours in a week<input name="mh" inputmode="decimal" value="' + v(st.warn_max_week_hours) + '"></label>' +
      '<label class="check"><input type="checkbox" name="we"' + (st.warn_weekend_off ? ' checked' : '') + '> Everyone gets a full weekend off each period</label><p class="err"></p>' +
      '<div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>', function (d) {
      var f = d.querySelector('form');
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'cancel') return;
        e.preventDefault();
        Y.api('rules_save', { id: st.id, warn_max_days: f.md.value.trim(), warn_min_rest_hours: f.mr.value.trim(), warn_max_week_hours: f.mh.value.trim(), warn_weekend_off: f.we.checked })
          .then(function (r) { Y.setStores(r.stores); d.close(); check(); paint(); }).catch(function (x) { d.querySelector('.err').textContent = x.message; });
      });
    });
  }

  /* ---------- copy last month ---------- */
  function copyLast() {
    var p = s.period, prevMonth = shiftMonth(s.month, -1);
    Y.api('rota_get', { store_id: s.storeId, month: prevMonth }).then(function (r) {
      var src = (r.shifts || []).filter(function (sh) { return sh.shift_date >= r.period.start_date && sh.shift_date <= r.period.end_date; });
      if (!src.length) { Y.toast('Last month has no shifts to copy'); return; }
      // Move by whole weeks so weekdays line up.
      var gap = Math.round((d0(p.start_date) - d0(r.period.start_date)) / 864e5 / 7) * 7;
      var out = [];
      src.forEach(function (sh) { var nd = addDays(sh.shift_date, gap); if (nd >= p.start_date && nd <= p.end_date) out.push(sh); });
      // Fill any days at the end of a longer month by repeating the last week.
      var last = addDays(r.period.end_date, gap);
      src.forEach(function (sh) { var nd = addDays(sh.shift_date, gap + 7); if (nd > last && nd >= p.start_date && nd <= p.end_date && addDays(sh.shift_date, 7) > r.period.end_date) out.push(Object.assign({}, sh, { _plus: 7 })); });
      var rows = out.map(function (sh) {
        return { employee_id: sh.employee_id, shift_date: addDays(sh.shift_date, gap + (sh._plus || 0)), start_time: hhmm(sh.start_time), end_time: hhmm(sh.end_time), break_minutes: sh.break_minutes, note: sh.note };
      });
      var existing = s.shifts.filter(function (sh) { return sh.shift_date >= p.start_date && sh.shift_date <= p.end_date; }).length;
      confirmImport(rows, [], existing, 'Copy ' + monthLabel(prevMonth) + ' into ' + monthLabel(s.month), 'Days of the week line up with last month.');
    }).catch(function (x) { Y.toast(x.message); });
  }

  /* ---------- upload ---------- */
  function template() {
    var p = s.period, ds = days(p.start_date, p.end_date);
    var lines = [['Name'].concat(ds)].concat(s.roster.map(function (pp) { return [pp.full_name || Y.name(pp)].concat(ds.map(function () { return ''; })); }));
    var csv = lines.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    a.download = 'Rota template ' + store().name + ' ' + s.month + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }
  function csvCell(v) { v = String(v == null ? '' : v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }

  function pickFile() {
    var inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.csv,.xlsx,.xls,text/csv';
    inp.onchange = function () { if (inp.files[0]) readFile(inp.files[0]); };
    inp.click();
  }

  function readFile(file) {
    if (file.size > 5 * 1024 * 1024) { Y.toast('That file is over 5 MB'); return; }
    if (/\.xlsx?$/i.test(file.name)) {
      loadXlsx().then(function (X) {
        return file.arrayBuffer().then(function (buf) {
          var wb = X.read(buf, { type: 'array', cellDates: true });
          // raw values, so real dates arrive as dates (not as text in the sheet's own date format)
          var cellText = function (v) {
            if (v instanceof Date) { var d = new Date(v.getTime() + 12 * 3600e3); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
            return v == null ? '' : String(v);
          };
          var get = function (name) { return X.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' }).map(function (r) { return r.map(cellText); }); };
          if (wb.SheetNames.length === 1) parseRows(get(wb.SheetNames[0]));
          else pickSheet(wb.SheetNames, function (name) { parseRows(get(name)); });
        });
      }).catch(function () { Y.toast('Couldn’t read that Excel file'); });
    } else {
      file.text().then(function (t) { parseRows(parseCsv(t)); });
    }
  }

  // Workbooks like the master rota hold one tab per month (and per area). Guess the tab for the
  // month on screen and this store, and let the manager change it.
  function pickSheet(names, done) {
    var mi = +s.month.slice(5, 7) - 1, full = MONTHS[mi].toLowerCase(), abbr = full.slice(0, 3);
    var st = store(), words = (st ? st.name : '').toLowerCase().split(/\s+/).filter(function (w) { return w.length > 2; });
    var codes = storeCodes(st);
    function score(n) {
      var l = n.toLowerCase(), sc = 0;
      if (l.indexOf(full) >= 0) sc += 4; else if (new RegExp('\\b' + abbr).test(l)) sc += 3;
      words.forEach(function (w) { if (l.indexOf(w) >= 0) sc += 2; });
      codes.forEach(function (c) { if (new RegExp('\\b' + c + '\\b').test(l)) sc += 2; });
      if (/template|mock|scenario|\(\d\)|sheet\d*$/.test(l)) sc -= 2;
      return sc;
    }
    var best = names.slice().sort(function (a, b) { return score(b) - score(a); })[0];
    dialog('<form method="dialog" class="formgrid"><h2>Which tab?</h2><p class="muted">This workbook has ' + names.length + ' tabs. Pick the one to upload.</p>' +
      '<label>Tab<select name="t">' + names.map(function (n) { return '<option' + (n === best ? ' selected' : '') + '>' + Y.esc(n) + '</option>'; }).join('') + '</select></label>' +
      '<div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="submit">Next</button></div></form>', function (d) {
      var f = d.querySelector('form');
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'cancel') return;
        e.preventDefault(); var n = f.t.value; d.close(); done(n);
      });
    });
  }

  // Short names rotas use for a store ("BL", "NH", "MSSY", "MENS"...), used to spot
  // "working at another store" cells and section labels.
  function storeCodes(st) {
    if (!st) return [];
    var n = st.name.toLowerCase(), w = n.split(/\s+/), out = [n.replace(/\s+/g, '')];
    out.push(w.map(function (x) { return x[0]; }).join(''));
    if (w.length > 1) out.push(w.slice(0, 2).map(function (x) { return x[0]; }).join(''));
    w.forEach(function (x) { if (x.length > 2) out.push(x); });
    return out;
  }
  function allCodes() {
    var c = {}; Y.state().stores.forEach(function (st) { storeCodes(st).forEach(function (x) { c[x] = 1; }); });
    ['ho', 'hq', 'office', 'wholesale', 'stock', 'lf', 'cw'].forEach(function (x) { c[x] = 1; });
    return c;
  }
  function loadXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return new Promise(function (res, rej) {
      var sc = document.createElement('script'); sc.src = '/vendor/xlsx.full.min.js';
      sc.onload = function () { res(window.XLSX); }; sc.onerror = rej; document.head.appendChild(sc);
    });
  }
  function parseCsv(t) {
    var rows = [], row = [], cur = '', q = false;
    t = t.replace(/^﻿/, '');
    for (var i = 0; i < t.length; i++) {
      var c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }

  // A date heading or cell: 2026-12-01, 01/12/2026, 1/12, or a day number in this period's month.
  function toDate(v) {
    var t = String(v || '').trim(), m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t))) return m[1] + '-' + m[2] + '-' + m[3];
    if ((m = /^(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2,4}))?$/.exec(t))) {
      var y = m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : s.period.start_date.slice(0, 4);
      return y + '-' + pad(+m[2]) + '-' + pad(+m[1]);
    }
    if ((m = /^(?:[a-z]{2,9}\s+)?(\d{1,2})(?:st|nd|rd|th)?$/i.exec(t))) {
      var dd = +m[1], hit = days(s.period.start_date, s.period.end_date).filter(function (d) { return +d.slice(8) === dd; });
      return hit[0] || null;
    }
    return null;
  }

  // Rotas use first names and nicknames ("Imo", "Becca"), so match on full name, preferred
  // name, or first name; when two people share a first name, the person's neighbours on the
  // sheet (same store section) decide, and anything still unclear is asked in the preview.
  function key(x) { return String(x || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function matcher() {
    var exact = {}, first = {};
    function put(map, k, id) { k = key(k); if (!k) return; (map[k] = map[k] || []); if (map[k].indexOf(id) < 0) map[k].push(id); }
    Y.state().employees.forEach(function (p) {
      if (p.role_status === 'Hiring' || p.active === false) return;
      var pref = (p.preferred_name || '').trim(), full = (p.full_name || '').trim();
      [p.employee_id, full, pref, pref && full ? pref.split(/\s+/)[0] + ' ' + full.split(/\s+/).slice(-1)[0] : ''].forEach(function (k) { put(exact, k, p.id); });
      put(first, full.split(/\s+/)[0], p.id); put(first, pref.split(/\s+/)[0], p.id);
    });
    return function (name) { var k = key(name); if (!k) return []; return exact[k] || first[k] || []; };
  }
  function homeStore(pid) {
    var p = person(pid), list = Y.state().stores;
    return p && list.filter(function (st) { return st.name === p.location; })[0] || null;
  }

  function parseRows(rows) {
    rows = rows.map(function (r) { return r.map(function (c) { return String(c == null ? '' : c).replace(/ /g, ' ').trim(); }); });
    if (rows.filter(function (r) { return r.some(Boolean); }).length < 2) { Y.toast('That file looks empty'); return; }
    var match = matcher(), found = [], bad = [], hol = 0, away = 0, sick = 0;
    var head = (rows.filter(function (r) { return r.some(Boolean); })[0] || []).map(function (h) { return h.toLowerCase(); });
    var col = function (re) { for (var i = 0; i < head.length; i++) if (re.test(head[i])) return i; return -1; };
    var iDate = col(/^date$/), iStart = col(/^start/), iEnd = col(/^(end|finish)/), iName = col(/^(name|employee|employee id|staff|id)$/);
    var codes = allCodes(), allDates = {};

    if (iDate >= 0 && iStart >= 0 && iEnd >= 0) {
      // list layout: one row per shift
      var iBreak = col(/^break/), iNote = col(/^note/);
      if (iName < 0) iName = 0;
      rows.slice(1).forEach(function (r, n) {
        var nm = r[iName], d = toDate(r[iDate]), t = parseShift(r[iStart] + '-' + r[iEnd]);
        if (!nm) return;
        if (!d || !t) { bad.push(r[iStart] + '-' + r[iEnd]); return; }
        allDates[d] = 1;
        found.push({ label: nm, row: n, block: 0, shift_date: d, start_time: t.start, end_time: t.end, break_minutes: iBreak >= 0 && r[iBreak] !== '' ? +r[iBreak] : t.brk, note: iNote >= 0 ? r[iNote] : '' });
      });
    } else {
      // grid layout: names down the side, dates across the top. The master rota stacks one
      // week block under another, each with its own date row, so every date row starts a block.
      var dates = null, first = 0, block = 0;
      rows.forEach(function (r, n) {
        var ds = r.map(function (c) { return toDate(c); });
        if (ds.filter(Boolean).length >= 5) {
          dates = ds; block++; first = ds.findIndex(Boolean);
          ds.forEach(function (d) { if (d) allDates[d] = 1; });
          return;
        }
        if (!dates) return;
        var nm = ''; for (var j = Math.min(first, r.length) - 1; j >= 0; j--) if (r[j]) { nm = r[j]; break; }
        if (!nm || /^(total|hours|name|w\/c)/i.test(nm) || codes[key(nm)]) return;   // store labels such as BL, MENS, MSSY
        var cells = [], readable = 0;
        r.forEach(function (c, j) {
          if (!dates[j] || !c) return;
          var v = c.toLowerCase().replace(/[^a-z0-9:.\-– ]/g, '').trim(), t;
          if (/^(off|x|-|rest|n\/a|na|day off)$/.test(v)) { readable++; return; }
          if (/^(h|hol|holiday|al|annual leave|bh)$/.test(v)) { readable++; cells.push({ kind: 'hol' }); return; }
          if (/^(s|sick|sickness)$/.test(v)) { readable++; cells.push({ kind: 'sick' }); return; }
          if (codes[v.replace(/\s+/g, '')]) { readable++; cells.push({ kind: 'away' }); return; }
          if ((t = parseShift(c))) { readable++; cells.push({ kind: 'shift', date: dates[j], t: t, note: /[*?]/.test(c) ? c : '' }); return; }
          cells.push({ kind: 'bad', text: c });
        });
        // A row of notes (e.g. "delivery + stock count") is not a person's row.
        if (!readable) return;
        cells.forEach(function (x) {
          if (x.kind === 'hol') hol++; else if (x.kind === 'sick') sick++; else if (x.kind === 'away') away++;
          else if (x.kind === 'bad') bad.push(x.text);
          else found.push({ label: nm, row: n, block: block, shift_date: x.date, start_time: x.t.start, end_time: x.t.end, break_minutes: x.t.brk, note: x.note ? 'From upload: ' + x.note.slice(0, 60) : '' });
        });
        if (!cells.some(function (x) { return x.kind === 'shift'; })) found.push({ label: nm, row: n, block: block, empty: true });
      });
      if (!block) { Y.toast('Couldn’t find dates across the top or Date, Start and End columns'); return; }
    }

    // Resolve names: unique match, else the store of the people listed just above and below.
    var labels = {};
    found.forEach(function (x) { (labels[x.label] = labels[x.label] || { rows: [] }).rows.push(x); });
    Object.keys(labels).forEach(function (nm) { labels[nm].cands = match(nm); });
    var rowsSeen = found.filter(function (x, i, a) { return i === 0 || a[i - 1].row !== x.row; });
    Object.keys(labels).forEach(function (nm) {
      var L = labels[nm];
      if (L.cands.length === 1) { L.pid = L.cands[0]; return; }
      if (L.cands.length < 2) return;
      var near = {};
      L.rows.forEach(function (x) {
        var i = rowsSeen.findIndex(function (y) { return y.row === x.row; });
        [[i - 1, 2], [i + 1, 2], [i - 2, 1], [i + 2, 1]].forEach(function (kw) {
          var y = rowsSeen[kw[0]], c = y && match(y.label);
          if (y && y.block === x.block && c.length === 1) { var p = person(c[0]); if (p) near[p.location] = (near[p.location] || 0) + kw[1]; }
        });
      });
      var sc = L.cands.map(function (id) { var p = person(id); return { id: id, n: p ? near[p.location] || 0 : 0 }; }).sort(function (a, b) { return b.n - a.n; });
      if (sc[0].n > 0 && sc[0].n > sc[1].n) L.pid = sc[0].id;
    });

    var dl = Object.keys(allDates).sort();
    preview(found.filter(function (x) { return !x.empty; }), labels, { from: dl[0], to: dl[dl.length - 1], bad: bad, hol: hol, sick: sick, away: away });
  }

  function preview(found, labels, info) {
    var p = s.period, here = store();
    var span = info.from ? Math.round((d0(info.to) - d0(info.from)) / 864e5) + 1 : 0;
    // Use the file's own dates when it covers one rota period (up to about six weeks) that overlaps this month.
    var fileFits = span && span <= 46;
    var from = fileFits ? info.from : p.start_date, to = fileFits ? info.to : p.end_date;
    // The month the file is for: the one most of its days fall in (a 5-week "November" can start late October).
    var fileMonth = s.month;
    if (fileFits) { var cnt = {}; days(from, to).forEach(function (d) { cnt[d.slice(0, 7)] = (cnt[d.slice(0, 7)] || 0) + 1; }); fileMonth = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; })[0]; }
    // People with no shifts in the file (all OFF / H / another store) don't need checking.
    Object.keys(labels).forEach(function (n) { if (!labels[n].rows.some(function (x) { return !x.empty; })) delete labels[n]; });
    var names = Object.keys(labels).sort(function (a, b) { return (labels[a].pid ? 1 : 0) - (labels[b].pid ? 1 : 0) || a.localeCompare(b); });
    var staff = Y.state().employees.filter(function (x) { return x.active !== false && x.role_status !== 'Hiring'; }).sort(function (a, b) { return Y.name(a).localeCompare(Y.name(b), 'en-GB'); });
    function opts(L) {
      var first = L.cands.map(person).filter(Boolean), rest = staff.filter(function (x) { return L.cands.indexOf(x.id) < 0; });
      var o = function (x) { return '<option value="' + Y.esc(x.id) + '"' + (x.id === L.pid ? ' selected' : '') + '>' + Y.esc(Y.name(x) + (x.location ? ' · ' + x.location : '')) + '</option>'; };
      return '<option value="">Skip</option>' + first.map(o).join('') + (first.length ? '<option disabled>──────</option>' : '') + rest.map(o).join('');
    }
    var needs = names.filter(function (n) { return !labels[n].pid; }).length;
    var notes = [];
    if (info.hol) notes.push(info.hol + ' holiday day' + (info.hol === 1 ? '' : 's') + ' (H) noted. Holidays get their own screen next, so they aren’t saved as shifts.');
    if (info.away) notes.push(info.away + ' day' + (info.away === 1 ? '' : 's') + ' marked with another store’s name and no times were skipped. Add the times on that store’s rota.');
    if (info.sick) notes.push(info.sick + ' sick day' + (info.sick === 1 ? '' : 's') + ' skipped.');
    if (info.bad.length) notes.push(info.bad.length + ' cell' + (info.bad.length === 1 ? '' : 's') + ' couldn’t be read and will be skipped: ' + info.bad.slice(0, 4).map(function (x) { return '“' + x.slice(0, 30) + '”'; }).join(', ') + (info.bad.length > 4 ? '…' : '') + '.');

    dialog('<form method="dialog" class="formgrid wide"><h2>Upload rota</h2>' +
      '<p class="muted small">Dates in the file: ' + (info.from ? Y.esc(niceDate(info.from) + ' to ' + niceDate(info.to)) : 'none') + '.</p>' +
      '<div class="namemap"><div><b>Names</b>' + (needs ? ' <span class="chip warnchip">' + needs + ' to check</span>' : ' <span class="chip ok">all matched</span>') + '</div>' +
      '<table class="grid small"><tbody>' + names.map(function (n, i) {
        var L = labels[n], cnt = L.rows.filter(function (x) { return !x.empty; }).length;
        return '<tr' + (L.pid ? '' : ' class="need"') + '><td>' + Y.esc(n) + '</td><td>' + cnt + ' shift' + (cnt === 1 ? '' : 's') + '</td><td><select data-i="' + i + '" aria-label="Who is ' + Y.esc(n) + '?">' + opts(L) + '</select></td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<fieldset><legend>Which rota</legend>' +
      '<label class="check"><input type="radio" name="dest" value="own" checked> Each person’s own store (the file can hold several stores)</label>' +
      '<label class="check"><input type="radio" name="dest" value="here"> Everyone on ' + Y.esc(here.name) + '</label></fieldset>' +
      '<fieldset><legend>Dates</legend>' +
      (fileFits ? '<label class="check"><input type="checkbox" name="setp" checked> Make ' + Y.esc(niceDate(from) + ' to ' + niceDate(to)) + ' the rota period for ' + Y.esc(monthLabel(fileMonth)) + '</label>'
        : '<p class="small muted">Only shifts from ' + Y.esc(niceDate(from) + ' to ' + niceDate(to)) + ' (this period) will be saved.</p>') +
      '<label class="check"><input type="radio" name="mode" value="replace" checked> Replace shifts already on these rotas for these dates</label>' +
      '<label class="check"><input type="radio" name="mode" value="add"> Add to them</label></fieldset>' +
      (notes.length ? '<ul class="small muted">' + notes.map(function (x) { return '<li>' + Y.esc(x) + '</li>'; }).join('') + '</ul>' : '') +
      '<p class="sum"></p><p class="err"></p><div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="submit">Save rota</button></div></form>', function (d) {
      var f = d.querySelector('form'), sum = d.querySelector('.sum');
      function plan() {
        var map = {};
        Array.prototype.forEach.call(f.querySelectorAll('select[data-i]'), function (sel) { map[names[+sel.getAttribute('data-i')]] = sel.value; });
        var own = f.dest.value === 'own', by = {}, people = {};
        found.forEach(function (x) {
          var pid = map[x.label]; if (!pid || x.shift_date < from || x.shift_date > to) return;
          var st = own ? (homeStore(pid) || here) : here;
          (by[st.id] = by[st.id] || { store: st, shifts: [] }).shifts.push({ employee_id: pid, shift_date: x.shift_date, start_time: x.start_time, end_time: x.end_time, break_minutes: x.break_minutes, note: x.note });
          people[pid] = 1;
        });
        return { by: by, people: Object.keys(people).length };
      }
      function show() {
        var pl = plan(), ks = Object.keys(pl.by), n = ks.reduce(function (a, k) { return a + pl.by[k].shifts.length; }, 0);
        sum.innerHTML = '<b>' + n + ' shift' + (n === 1 ? '' : 's') + '</b> for <b>' + pl.people + ' people</b>' + (ks.length ? ' on ' + ks.map(function (k) { return Y.esc(pl.by[k].store.name) + ' (' + pl.by[k].shifts.length + ')'; }).join(', ') : '') + '.';
        f.querySelector('[type=submit]').disabled = !n;
      }
      f.addEventListener('change', show); show();
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'cancel') return;
        e.preventDefault();
        var pl = plan(), replace = f.mode.value === 'replace', setp = f.setp && f.setp.checked, btn = e.submitter, saved = 0;
        btn.disabled = true;
        Object.keys(pl.by).reduce(function (chain, k) {
          return chain.then(function () {
            var data = { store_id: k, shifts: pl.by[k].shifts };
            if (replace) { data.replace_from = from; data.replace_to = to; }
            if (setp) data.set_period = { start_date: from, end_date: to };
            return Y.api('rota_import', data).then(function (r) { saved += r.saved; });
          });
        }, Promise.resolve()).then(function () { d.close(); Y.toast(saved + ' shifts saved'); if (fileFits) s.month = fileMonth; load(); })
          .catch(function (x) { btn.disabled = false; d.querySelector('.err').textContent = x.message + (saved ? ' (' + saved + ' shifts were saved before this.)' : ''); });
      });
    });
  }

  // Copy last month: same preview as an upload, one store.
  function confirmImport(rows, unmatched, existing, title, note) {
    var p = s.period;
    dialog('<form method="dialog" class="formgrid"><h2>' + Y.esc(title) + '</h2>' +
      '<p><b>' + rows.length + ' shift' + (rows.length === 1 ? '' : 's') + '</b>, ' + Y.esc(niceDate(p.start_date) + ' to ' + niceDate(p.end_date)) + '.</p>' +
      (note ? '<p class="muted small">' + Y.esc(note) + '</p>' : '') +
      (existing ? '<label class="check"><input type="radio" name="mode" value="replace" checked> Replace the ' + existing + ' shifts already in this period</label>' +
        '<label class="check"><input type="radio" name="mode" value="add"> Add to them</label>' : '') +
      '<p class="err"></p><div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="submit"' + (rows.length ? '' : ' disabled') + '>Save rota</button></div></form>', function (d) {
      var f = d.querySelector('form');
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'cancel') return;
        e.preventDefault();
        var replace = !existing || (f.querySelector('[name=mode]:checked') || {}).value === 'replace';
        var data = { store_id: s.storeId, shifts: rows };
        if (replace) { data.replace_from = p.start_date; data.replace_to = p.end_date; }
        e.submitter.disabled = true;
        Y.api('rota_import', data).then(function (r) { d.close(); Y.toast(r.saved + ' shifts saved'); load(); })
          .catch(function (x) { e.submitter.disabled = false; d.querySelector('.err').textContent = x.message; });
      });
    });
  }

  Y.tabs.rota = { render: render };
  Y.rota = { parseShift: parseShift };
})();
