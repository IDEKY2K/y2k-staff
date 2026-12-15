/* People tab: the staff directory in four views.
 *  Shops      birthdays this week, then your own shop or team, then every other shop and team (folded on
 *             a phone). The view staff and phones open on.
 *  Cards      everyone A to Z (or by store), tap for their profile.
 *  Grid       a spreadsheet of everyone: pick columns, sort, and edit a cell in place.
 *  Org chart  who reports to whom, from each person's line managers (two managers draw as one joint box).
 *             On phones the same chart shows as an indented list, each team folding open under its manager.
 * Edits go to the same records the current directory uses, and are logged in each person's history.
 * The browser remembers only which view, columns, grouping and zoom you last used. */
(function () {
  'use strict';
  var Y = window.Y2K, esc = Y.esc;
  var f = { q: '', loc: '', fn: '', status: 'current' };
  var ui = {
    view: pref('view') || '', group: pref('group') || '', cols: (pref('cols') || '').split(',').filter(Boolean),
    sort: { key: 'name', dir: 1 }, zoom: +(pref('zoom') || 1) || 1, orgState: {}, orgDefault: null, orgJust: null
  };
  var DEFAULT_COLS = ['job_title', 'location', 'line_manager_ids', 'start_date', 'working_pattern', 'work_email'];
  if (!ui.cols.length) ui.cols = DEFAULT_COLS.slice();
  var grid = null, gridLoading = null;   // extra columns for the grid, loaded when it's first opened
  var view;

  function pref(k) { try { return localStorage.getItem('staff.people.' + k) || ''; } catch (e) { return ''; } }
  function setPref(k, v) { try { v ? localStorage.setItem('staff.people.' + k, v) : localStorage.removeItem('staff.people.' + k); } catch (e) { /* private mode */ } }

  function filterCount() {
    var n = (f.loc ? 1 : 0) + (f.fn ? 1 : 0) + (f.status !== 'current' ? 1 : 0), el = view && view.querySelector('#pfcount');
    if (el) el.textContent = n ? String(n) : '';
  }
  function statusOf(p) { return p.active === false ? 'leaver' : p.role_status === 'Hiring' ? 'vacant' : 'current'; }
  function row(p) { return (grid && grid[p.id]) ? Object.assign({}, grid[p.id], p) : p; }
  function locOrder() { return Y.state().stores.slice().sort(function (a, b) { return (a.kind === 'head_office' ? -1 : 0) - (b.kind === 'head_office' ? -1 : 0) || a.sort - b.sort; }).map(function (s) { return s.name; }); }
  function managerIds(p) { return p.line_manager_ids || []; }
  function managerNames(p) { return managerIds(p).map(function (id) { return Y.state().byId[id]; }).filter(Boolean).map(Y.name); }

  function filtered(statusOverride) {
    var q = f.q.trim().toLowerCase(), st = statusOverride || f.status;
    return Y.state().employees.filter(function (p) {
      if (st !== 'all' && statusOf(p) !== st) return false;
      if (f.loc && p.location !== f.loc && (p.additional_locations || []).indexOf(f.loc) < 0) return false;
      if (f.fn && (p['function'] || '') !== f.fn) return false;
      if (!q) return true;
      return [p.full_name, p.preferred_name, p.job_title, p.location, p['function'], p.employee_id].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }

  // Grid, adding people, and vacant roles and leavers are for HR and the admin.
  function hr() { return Y.rank() >= 2; }
  function views() { return [['places', 'Shops'], ['cards', 'A to Z']].concat(hr() ? [['grid', 'Grid']] : []).concat([['org', 'Org chart']]); }
  function render(el) {
    view = el;
    view.className = (view.className.replace(/\s*look-\w+/g, '') + ' people-view look-' + (pref('look') || 'a')).trim();
    var qs = Y.hashQuery();
    var ok = views().map(function (v) { return v[0]; });
    if (ok.indexOf(qs.view) >= 0) ui.view = qs.view;
    if (ok.indexOf(ui.view) < 0) ui.view = hr() && window.innerWidth >= 700 ? 'cards' : 'places';
    if (!hr()) f.status = 'current';
    var st = Y.state();
    var fns = st.employees.map(function (p) { return p['function']; }).filter(Boolean).filter(function (x, i, a) { return a.indexOf(x) === i; }).sort();
    view.innerHTML =
      '<div class="bar people-bar">' +
      '<input id="pq" type="search" placeholder="Search name, role, store or ID" aria-label="Search" value="' + esc(f.q) + '">' +
      '<button type="button" class="btn small pf-btn" id="pfbtn" aria-expanded="false">Filters<span class="pf-n" id="pfcount"></span></button>' +
      '<select id="ploc" aria-label="Store"><option value="">All stores and offices</option>' + locOrder().map(function (l) { return '<option' + (l === f.loc ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join('') + '</select>' +
      '<select id="pfn" aria-label="Function"><option value="">All functions</option>' + fns.map(function (l) { return '<option' + (l === f.fn ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join('') + '</select>' +
      (hr() ? '<select id="pst" aria-label="Status">' + [['current', 'Current staff'], ['vacant', 'Vacant roles'], ['leaver', 'Leavers'], ['all', 'Everyone']].map(function (o) {
        return '<option value="' + o[0] + '"' + (o[0] === f.status ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select>' : '') + '</div>' +
      '<div class="bar people-tools"><div class="seg" role="group" aria-label="View">' +
      views().map(function (v) { return '<button type="button" data-view="' + v[0] + '" aria-pressed="' + (ui.view === v[0]) + '">' + v[1] + '</button>'; }).join('') +
      '</div><span class="count" id="pcount"></span><span class="grow"></span>' +
      '<span id="pextra"></span>' + (hr() && !Y.viewing() ? '<button class="btn small primary" type="button" id="padd" aria-label="Add person"><span aria-hidden="true">+</span><span class="lbl"> Add person</span></button>' : '') + '</div>' +
      '<div id="plist"></div>';
    var qT = null, q = view.querySelector('#pq');
    q.addEventListener('input', function () { clearTimeout(qT); qT = setTimeout(function () { f.q = q.value; paint(); }, 90); });
    view.querySelector('#ploc').onchange = function (e) { f.loc = e.target.value; filterCount(); paint(); };
    view.querySelector('#pfn').onchange = function (e) { f.fn = e.target.value; filterCount(); paint(); };
    if (view.querySelector('#pst')) view.querySelector('#pst').onchange = function (e) { f.status = e.target.value; filterCount(); paint(); };
    // phones: the three filters fold away behind one button
    view.querySelector('#pfbtn').onclick = function () {
      var bar = view.querySelector('.people-bar'), open = !bar.classList.contains('open');
      bar.classList.toggle('open', open); this.setAttribute('aria-expanded', String(open));
    };
    filterCount();
    view.querySelector('.seg').onclick = function (e) {
      var b = e.target.closest('[data-view]'); if (!b) return;
      ui.view = b.getAttribute('data-view'); setPref('view', ui.view);
      history.replaceState(null, '', '#people?view=' + ui.view);
      Array.prototype.forEach.call(view.querySelectorAll('[data-view]'), function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      paint();
    };
    if (view.querySelector('#padd')) view.querySelector('#padd').onclick = function () { Y.newPerson(f.loc ? { location: f.loc } : {}); };
    var list = view.querySelector('#plist');
    list.addEventListener('click', onList);
    list.addEventListener('keydown', function (ev) {
      var td = ev.target.closest && ev.target.closest('td.edit');
      if (td && ev.target === td && (ev.key === 'Enter' || ev.key === 'F2')) { ev.preventDefault(); startEdit(td); }
    });
    list.addEventListener('wheel', function (ev) {
      if (ui.view !== 'org' || !(ev.ctrlKey || ev.metaKey)) return;
      var w = ev.target.closest('.org-wrap'); if (!w) return;
      ev.preventDefault();
      var r = w.getBoundingClientRect();
      setZoom(ui.zoom * Math.exp(-ev.deltaY * 0.0025), ev.clientX - r.left, ev.clientY - r.top);
    }, { passive: false });
    view.querySelector('#pextra').addEventListener('click', onExtra);
    view.querySelector('#pextra').addEventListener('change', onColPick);
    paint();
  }
  Y.on('people', function () { if (view && document.body.contains(view.querySelector('#plist'))) paint(); });

  function paint() {
    if (!view || !view.querySelector('#plist')) return;
    var extra = view.querySelector('#pextra');
    if (ui.view === 'grid') {
      extra.innerHTML = '<span class="colpick"><button class="btn small" type="button" data-x="cols" aria-expanded="false">Columns</button><div class="colmenu" hidden></div></span>';
      if (!grid) { loadGrid(); return; }
      paintGrid();
    } else if (ui.view === 'org') { extra.innerHTML = ''; paintOrg(); }
    else if (ui.view === 'places') { extra.innerHTML = ''; paintPlaces(); }
    else {
      extra.innerHTML = '<button class="btn small ghost" type="button" data-x="group" aria-pressed="' + (ui.group === 'location') + '">' + (ui.group === 'location' ? 'A to Z' : 'By store') + '</button>';
      paintCards();
    }
  }
  function setCount(n, more) { view.querySelector('#pcount').textContent = n + (n === 1 ? ' person' : ' people') + (more || ''); }

  /* ---------- cards ---------- */
  function card(p, me) {
    var s = statusOf(p), m = managerNames(p).map(function (x) { return x.split(' ')[0]; });
    var c = p.location && s !== 'vacant' ? Y.placeColour(p.location) : '';
    return '<button class="row" type="button" data-person="' + esc(p.id) + '"' + (c ? ' style="--pc:' + esc(c) + '"' : '') + '>' + Y.avatar(p) +
      '<span class="who"><b>' + esc(Y.name(p) || 'Hiring') + (p.pronouns ? ' <span class="pro">' + esc(p.pronouns) + '</span>' : '') + (me && me === p ? ' <span class="chip you">You</span>' : '') + '</b>' +
      '<span class="sub">' + (p.job_title ? '<span class="job">' + esc(p.job_title) + '</span>' : '') +
      (p.location ? '<span class="store"><i class="dot"></i>' + esc(p.location) + '</span>' : '') + '</span></span>' +
      (p.employee_id ? '<span class="eid">' + esc(p.employee_id) + '</span>' : '') +
      (m.length ? '<span class="mgr">Reports to ' + esc(m.join(' & ')) + '</span>' : '') +
      (s === 'vacant' ? '<span class="chip warn">Vacant</span>' : s === 'leaver' ? '<span class="chip">Leaver</span>' : p.old_profile ? '<span class="chip">Old profile</span>' : '') +
      '</button>';
  }
  function paintCards() {
    var rows = filtered().sort(Y.byName), html = '';
    setCount(rows.length);
    if (ui.group === 'location') {
      var by = {};
      rows.forEach(function (p) { (by[p.location || 'No store'] = by[p.location || 'No store'] || []).push(p); });
      html = locOrder().concat(Object.keys(by).filter(function (l) { return locOrder().indexOf(l) < 0; })).filter(function (l) { return by[l]; }).map(function (l) {
        var c = Y.placeColour(l);
        return '<section class="lgrp"><div class="letter"' + (c ? ' style="--pc:' + esc(c) + '"' : '') + '><i class="dot"></i>' + esc(l) + ' <span class="muted">' + by[l].length + '</span></div><div class="rows cards">' + by[l].map(function (p) { return card(p); }).join('') + '</div></section>';
      }).join('');
    } else {
      var letter = '', letters = [];
      rows.forEach(function (p) {
        var L = (Y.name(p)[0] || '#').toUpperCase();
        if (L !== letter) { if (letter) html += '</div></section>'; letter = L; letters.push(L); html += '<section class="lgrp" id="pl-' + esc(L) + '"><div class="letter">' + esc(L) + '</div><div class="rows cards">'; }
        html += card(p);
      });
      if (letter) html += '</div></section>';
      if (letters.length > 6) html = '<nav class="az-jump" aria-label="Jump to letter">' + letters.map(function (L) { return '<a href="#people" data-jump="' + esc(L) + '">' + esc(L) + '</a>'; }).join('') + '</nav>' + html;
    }
    view.querySelector('#plist').innerHTML = html || '<div class="empty-note">No one matches.</div>';
  }

  /* ---------- shops and teams ----------
   * Birthdays in the next seven days, your own shop or team (open), then everyone else by shop and team,
   * each folded to a row of faces and a count until you open it. Searching or filtering opens them all. */
  function birthdays(list) {
    var t = Y.today(), out = [];
    for (var i = 0; i < 7; i++) {
      var d = Y.addDays(t, i), dd = +d.slice(8), mm = +d.slice(5, 7);
      list.forEach(function (p) { if (p.birthday_day === dd && p.birthday_month === mm) out.push({ p: p, d: d, i: i }); });
    }
    return out;
  }
  function paintPlaces() {
    var st = Y.state(), shown = {}, searching = !!(f.q.trim() || f.loc || f.fn || f.status !== 'current');
    filtered().forEach(function (p) { shown[p.id] = 1; });
    var secs = Y.sections().map(function (x) {
      return { id: x.id, name: x.name, kind: x.kind, group: x.group, people: x.people.filter(function (p) { return shown[p.id]; }) };
    }).filter(function (x) { return x.people.length; });
    // people the sections leave out (vacant roles and leavers, when asked for)
    var placed = {}; secs.forEach(function (x) { x.people.forEach(function (p) { placed[p.id] = 1; }); });
    var rest = filtered().filter(function (p) { return !placed[p.id]; }).sort(Y.byName);
    if (rest.length) secs.push({ id: 'rest', name: f.status === 'current' ? 'Others' : 'Not on a team', kind: 'other', people: rest });
    var me = st.byId[st.me_id], mine = me ? secs.filter(function (x) { return x.people.indexOf(me) >= 0; })[0] : null;
    if (mine) secs = [mine].concat(secs.filter(function (x) { return x !== mine; }));
    var total = 0; secs.forEach(function (x) { total += x.people.length; });
    setCount(total);
    var html = '';
    var bd = searching ? [] : birthdays(st.employees.filter(Y.live));
    if (bd.length) {
      html += '<section class="bdays"><h3 class="eyebrow">Birthdays this week</h3><div class="bday-row">' + bd.map(function (b) {
        return '<button type="button" class="bd-card" data-person="' + esc(b.p.id) + '">' + Y.avatar(b.p) + '<span class="bd-t"><b>' + esc(Y.first(b.p)) + '</b><span>' +
          (b.i === 0 ? 'Today' : b.i === 1 ? 'Tomorrow' : Y.DAY3[Y.dow(b.d)]) + '</span></span></button>';
      }).join('') + '</div></section>';
    }
    html += secs.map(function (x) {
      var open = searching || x === mine || secs.length === 1;
      var faces = x.people.slice(0, 4).map(function (p) { return Y.avatar(p); }).join('');
      var c = x.group ? Y.groupColour(x.group) : '';
      return '<details class="place"' + (open ? ' open' : '') + (c ? ' style="--pc:' + esc(c) + '"' : '') + '><summary><i class="dot"></i><span class="pl-name"><b>' + esc(x.name) + '</b>' + (x === mine ? '<span class="muted small"> · yours</span>' : '') +
        '</span><span class="faces">' + faces + '</span><span class="pl-n">' + x.people.length + '</span></summary>' +
        '<div class="rows cards">' + x.people.map(function (p) { return card(p, me); }).join('') + '</div></details>';
    }).join('');
    view.querySelector('#plist').innerHTML = html || '<div class="empty-note">No one matches.</div>';
  }

  /* ---------- grid ---------- */
  var COLS = [
    { key: 'name', label: 'Name' },
    { key: 'full_name', label: 'Full name', type: 'text' },
    { key: 'preferred_name', label: 'Preferred name', type: 'text' },
    { key: 'pronouns', label: 'Pronouns', type: 'text', list: ['she/her', 'he/him', 'they/them'] },
    { key: 'job_title', label: 'Job title', type: 'text', list: 'job_title' },
    { key: 'function', label: 'Function', type: 'text', list: 'function' },
    { key: 'sub_function', label: 'Sub function', type: 'text', list: 'sub_function' },
    { key: 'location', label: 'Store', type: 'select', options: function () { return locOrder(); } },
    { key: 'line_manager_ids', label: 'Line managers', type: 'profile' },
    { key: 'start_date', label: 'Start date', type: 'date' },
    { key: 'employment_type', label: 'Contract', type: 'select', options: function () { return ['Permanent', 'Fixed-term contract', 'Temporary']; } },
    { key: 'working_pattern', label: 'Pattern', type: 'select', options: function () { return ['Full-time', 'Part-time']; } },
    { key: 'dpw', label: 'Days a week', type: 'number' },
    { key: 'work_email', label: 'Work email', type: 'email' },
    { key: 'personal_mobile', label: 'Personal mobile', type: 'tel' },
    { key: 'personal_email', label: 'Personal email', type: 'email' },
    { key: 'birthday', label: 'Birthday', type: 'profile' },
    { key: 'probation_end_date', label: 'Probation ends', type: 'date' },
    { key: 'employee_id', label: 'ID', readonly: true },
    { key: 'active', label: 'Status', type: 'select', options: function () { return [['true', 'Current'], ['false', 'Leaver']]; } }
  ];
  function col(k) { return COLS.filter(function (c) { return c.key === k; })[0]; }
  function visibleCols() { return COLS.filter(function (c) { return c.key === 'name' || ui.cols.indexOf(c.key) >= 0; }); }
  function loadGrid() {
    view.querySelector('#plist').innerHTML = '<div class="loading">Loading…</div>';
    if (!gridLoading) gridLoading = Y.api('people_grid').then(function (r) {
      grid = {}; (r.employees || []).forEach(function (e) { grid[e.id] = e; });
    }).catch(function (e) { gridLoading = null; throw e; });
    gridLoading.then(function () { if (ui.view === 'grid') paintGrid(); })
      .catch(function (e) { view.querySelector('#plist').innerHTML = '<p class="err">' + esc(e.message) + '</p>'; });
  }
  function cellText(c, p) {
    var v = p[c.key];
    if (c.key === 'line_manager_ids') return managerNames(p).join(', ');
    if (c.key === 'birthday') return p.birthday_day && p.birthday_month ? p.birthday_day + ' ' + Y.MON[p.birthday_month - 1] : '';
    if (c.key === 'dpw') { var d = Y.daysPerWeek(p); return d == null ? '' : String(Y.num(d)); }
    if (c.type === 'date') return v ? Y.fmtDate(v) : '';
    if (c.key === 'active') return v === false ? 'Leaver' : 'Current';
    return v == null ? '' : String(v);
  }
  function sortVal(k, p) {
    if (k === 'name') return Y.name(p).toLowerCase();
    if (k === 'start_date' || k === 'probation_end_date') return p[k] || '~';
    if (k === 'birthday') return p.birthday_month ? Y.pad(p.birthday_month) + Y.pad(p.birthday_day || 0) : '~';
    var t = cellText(col(k), p).toLowerCase(); return t || '~';
  }
  function paintGrid() {
    var VC = visibleCols(), k = ui.sort.key, d = ui.sort.dir;
    var rows = filtered().map(row).sort(function (a, b) { var x = sortVal(k, a), y = sortVal(k, b); return x < y ? -d : x > y ? d : Y.byName(a, b); });
    setCount(rows.length);
    var head = '<tr>' + VC.map(function (c) {
      return '<th' + (c.key === 'name' ? ' class="sticky"' : '') + '><button type="button" data-sort="' + c.key + '">' + esc(c.label) + (k === c.key ? ' <span class="arrow">' + (d > 0 ? '▲' : '▼') + '</span>' : '') + '</button></th>';
    }).join('') + '</tr>';
    var body = rows.map(function (p) {
      return '<tr data-id="' + esc(p.id) + '"' + (p.active === false ? ' class="left"' : '') + '>' + VC.map(function (c) {
        if (c.key === 'name') return '<td class="sticky"><div class="namecell">' + Y.avatar(p) + '<button type="button" data-person="' + esc(p.id) + '">' + esc(Y.name(p) || 'Hiring') + '</button>' +
          (p.role_status === 'Hiring' ? ' <span class="chip warn">Vacant</span>' : '') + '</div></td>';
        var txt = cellText(c, p), editable = !c.readonly;
        return '<td class="c' + (editable ? ' edit' : '') + (txt ? '' : ' empty-cell') + '"' + (editable ? ' data-key="' + c.key + '" tabindex="0"' : '') + ' title="' + esc(txt) + '">' + esc(txt) + '</td>';
      }).join('') + '</tr>';
    }).join('');
    view.querySelector('#plist').innerHTML = rows.length ? '<p class="muted small hint-line">Click a cell to change it: Enter saves, Esc cancels. Click a name for the full profile.</p>' +
      '<div class="tablewrap"><table class="dir"><thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>' : '<div class="empty-note">No one matches.</div>';
  }
  function startEdit(td) {
    var id = td.parentNode.getAttribute('data-id'), key = td.getAttribute('data-key');
    var p = row(Y.state().byId[id]), c = col(key);
    if (!p || !c) return;
    if (c.type === 'profile') { Y.showPerson(id, { edit: true }); return; }
    var cur = key === 'dpw' ? (Y.state().work[id] && Y.state().work[id].days_per_week != null ? String(Y.num(Y.state().work[id].days_per_week)) : '') : key === 'active' ? String(p.active !== false) : p[key] == null ? '' : String(p[key]);
    var el;
    if (c.type === 'select') {
      el = document.createElement('select');
      var opts = c.options();
      el.innerHTML = (key === 'active' ? '' : '<option value="">—</option>') + opts.map(function (o) {
        var v = Array.isArray(o) ? o[0] : o, t = Array.isArray(o) ? o[1] : o;
        return '<option value="' + esc(v) + '"' + (String(v) === cur ? ' selected' : '') + '>' + esc(t) + '</option>';
      }).join('');
    } else {
      el = document.createElement('input');
      el.type = c.type || 'text'; el.value = cur;
      if (key === 'dpw') { el.min = '0.5'; el.max = '7'; el.step = '0.5'; }
      if (c.list) {
        var vals = Array.isArray(c.list) ? c.list : Y.state().employees.map(function (x) { return x[c.list]; }).filter(Boolean).filter(function (x, i, a) { return a.indexOf(x) === i; }).sort();
        var dl = document.getElementById('dl-grid-' + key);
        if (!dl) { dl = document.createElement('datalist'); dl.id = 'dl-grid-' + key; document.body.appendChild(dl); }
        dl.innerHTML = vals.map(function (v) { return '<option>' + esc(v) + '</option>'; }).join('');
        el.setAttribute('list', dl.id);
      }
    }
    td.textContent = ''; td.appendChild(el); el.focus();
    var done = false;
    function finish(save) {
      if (done) return; done = true;
      var val = el.value.trim();
      if (!save || val === cur) { paintGrid(); return; }
      if (key === 'full_name' && !val) { Y.toast('Full name is required.'); paintGrid(); return; }
      if (key === 'active' && val === 'false' && !window.confirm('Mark ' + Y.name(p) + ' as a leaver? Their record is kept and you can restore them.')) { paintGrid(); return; }
      td.classList.add('saving');
      var call = key === 'dpw'
        ? Y.api('work_save', { employee_id: id, days_per_week: val === '' ? null : Number(val), usual_days: (Y.state().work[id] || {}).usual_days || null }).then(function (r) { Y.setWork(r.work); })
        : Y.api('emp_save', { id: id, employee: (function () { var o = {}; o[key] = key === 'active' ? val === 'true' : val; return o; })() }).then(function (r) {
          if (grid) grid[id] = r.employee;
          Y.mergeEmployee(r.employee);
        });
      call.then(function () { Y.toast('Saved'); paintGrid(); }, function (e) { Y.toast(e.message); paintGrid(); });
    }
    el.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); }
    });
    if (el.tagName === 'SELECT') el.addEventListener('change', function () { finish(true); });
    el.addEventListener('blur', function () { finish(true); });
  }
  function onExtra(ev) {
    var b = ev.target.closest('[data-x]');
    if (b && b.getAttribute('data-x') === 'group') { ui.group = ui.group === 'location' ? '' : 'location'; setPref('group', ui.group); paint(); return; }
    if (b && b.getAttribute('data-x') === 'cols') {
      var m = view.querySelector('.colmenu'), open = m.hidden;
      if (open) m.innerHTML = COLS.filter(function (c) { return c.key !== 'name'; }).map(function (c) {
        return '<label class="check"><input type="checkbox" data-col="' + c.key + '"' + (ui.cols.indexOf(c.key) >= 0 ? ' checked' : '') + '> ' + esc(c.label) + '</label>';
      }).join('') + '<button type="button" class="btn small ghost" data-x="colreset">Back to the usual columns</button>';
      m.hidden = !open; b.setAttribute('aria-expanded', String(open));
      return;
    }
    if (b && b.getAttribute('data-x') === 'colreset') { ui.cols = DEFAULT_COLS.slice(); setPref('cols', ''); paintGrid(); view.querySelector('.colmenu').hidden = true; }
  }
  function onColPick(ev) {
    var k = ev.target.getAttribute && ev.target.getAttribute('data-col'); if (!k) return;
    ui.cols = COLS.map(function (c) { return c.key; }).filter(function (key) { return key === k ? ev.target.checked : ui.cols.indexOf(key) >= 0; });
    setPref('cols', ui.cols.join(',')); paintGrid();
  }
  document.addEventListener('click', function (ev) {
    var m = view && view.querySelector('.colmenu');
    if (m && !m.hidden && !ev.target.closest('.colpick')) { m.hidden = true; var b = view.querySelector('[data-x="cols"]'); if (b) b.setAttribute('aria-expanded', 'false'); }
  });

  /* ---------- org chart ----------
   * Current staff only. Someone with two managers sits under both: when those managers are side by side
   * they are drawn as one joint box with the shared team below. Teams with no further reports are stacked. */
  function paintOrg() {
    var people = Y.state().employees.filter(function (p) { return p.active !== false; });
    var on = {}; people.forEach(function (p) { on[p.id] = p; });
    var keyOf = {}, byKey = {};
    people.forEach(function (p) {
      var k = managerIds(p).filter(function (id) { return on[id] && id !== p.id; }).sort().join(',');
      keyOf[p.id] = k; (byKey[k] = byKey[k] || []).push(p);
    });
    var joints = Object.keys(byKey).filter(function (k) { return k.indexOf(',') > 0; });
    var placed = {}, state = ui.orgState, q = f.q.trim().toLowerCase(), locs = locOrder();
    var filtering = !!(q || f.loc || f.fn), hits = 0;
    function match(p) {
      if (f.loc && p.location !== f.loc && (p.additional_locations || []).indexOf(f.loc) < 0) return false;
      if (f.fn && p['function'] !== f.fn) return false;
      return !q || [p.full_name, p.preferred_name, p.job_title, p.location, p['function']].join(' ').toLowerCase().indexOf(q) >= 0;
    }
    function oc(p, ctx) {
      var m = match(p); if (filtering && m) hits++;
      var only = '';
      if (ctx && ctx.length > 1 && keyOf[p.id].indexOf(',') < 0) { var mg = on[keyOf[p.id]]; if (mg) only = '<span class="t only">Reports to ' + esc(Y.first(mg)) + ' only</span>'; }
      if (p.role_status === 'Hiring' && Y.name(p)) only += '<span class="t only">Hiring</span>';
      return '<button type="button" class="oc' + (p.role_status === 'Hiring' ? ' vac' : '') + (filtering ? (m ? ' hit' : ' dim') : '') + '" data-person="' + esc(p.id) + '">' + Y.avatar(p) +
        '<span><b>' + esc(Y.name(p) || 'Hiring') + '</b><span class="t">' + esc(p.job_title || '') + '</span><span class="t">' + esc(p.location || '') + '</span>' + only + '</span></button>';
    }
    function byFull(a, b) { return (a.full_name || '').localeCompare(b.full_name || ''); }
    function locRank(p) { var i = locs.indexOf(p.location || ''); return i < 0 ? 99 : i; }
    function byLoc(a, b) { return locRank(a) - locRank(b) || byFull(a, b); }
    function kidsOf(ids) {
      var out = [], seen = {};
      [ids.slice().sort().join(',')].concat(ids.length > 1 ? ids : []).forEach(function (k) {
        (byKey[k] || []).forEach(function (p) { if (!seen[p.id] && !placed[p.id]) { seen[p.id] = 1; out.push(p); } });
      });
      return out;
    }
    function markSubtree(id) {
      Object.keys(byKey).forEach(function (k) {
        if (k.split(',').indexOf(id) >= 0) byKey[k].forEach(function (p) { if (!placed[p.id]) { placed[p.id] = 1; markSubtree(p.id); } });
      });
    }
    var loose = [];
    function level(list, depth) {
      if (depth > 30) return '';
      list.forEach(function (p) { placed[p.id] = 1; });
      var ids = list.map(function (p) { return p.id; }), used = {}, groups = [];
      joints.forEach(function (k) {
        var js = k.split(',');
        if (js.every(function (id) { return ids.indexOf(id) >= 0 && !used[id]; })) { js.forEach(function (id) { used[id] = 1; }); groups.push(js.map(function (id) { return on[id]; }).sort(byFull)); }
      });
      list.forEach(function (p) { if (!used[p.id]) groups.push([p]); });
      var built = groups.map(function (g) {
        var kids = kidsOf(g.map(function (p) { return p.id; })).sort(byLoc);
        kids.forEach(function (p) { placed[p.id] = 1; });
        return { g: g, kids: kids };
      });
      built.sort(function (a, b) { return locRank(a.g[0]) - locRank(b.g[0]) || (b.kids.length ? 1 : 0) - (a.kids.length ? 1 : 0) || byFull(a.g[0], b.g[0]); });
      if (depth === 0) built = built.filter(function (b) { if (b.kids.length || b.g.length > 1) return true; loose.push(b.g[0]); return false; });
      return built.map(function (b) {
        var gid = b.g.map(function (p) { return p.id; }).join('+');
        var leafy = b.kids.length && b.kids.every(function (p) { return !(byKey[p.id] || []).length && !joints.some(function (k) { return k.split(',').indexOf(p.id) >= 0; }); });
        var shut = gid in state ? !state[gid] : !(filtering || (ui.orgDefault == null ? depth < 1 : ui.orgDefault));
        var sub = '';
        if (b.kids.length && !shut) {
          b.kids.forEach(function (p) { placed[p.id] = 0; });
          var grow = ui.orgJust === gid ? ' grow' : '';
          sub = leafy ? '<ul class="stack' + grow + '">' + b.kids.map(function (p) { placed[p.id] = 1; return '<li><div class="grp">' + oc(p, b.g) + '</div></li>'; }).join('') + '</ul>'
            : '<ul class="kids' + grow + '">' + level(b.kids, depth + 1) + '</ul>';
        } else b.kids.forEach(function (p) { placed[p.id] = 1; markSubtree(p.id); });
        return '<li class="n"><div class="grp' + (b.g.length > 1 ? ' joint' : '') + '">' + b.g.map(function (p) { return oc(p); }).join('') + '</div>' +
          (b.kids.length ? '<button type="button" class="tog' + (shut ? '' : ' open') + '" data-tog="' + esc(gid) + '" data-open-now="' + (shut ? '0' : '1') + '" aria-expanded="' + !shut + '" title="' + (shut ? 'Show' : 'Hide') + ' team">' +
            '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>' + b.kids.length + '</button>' : '') +
          sub + '</li>';
      }).join('');
    }
    var html = level((byKey[''] || []).slice(), 0);
    var rest = people.filter(function (p) { return !placed[p.id]; });
    if (rest.length) html += level(rest.filter(function (p) { return !rest.some(function (r) { return keyOf[p.id].split(',').indexOf(r.id) >= 0; }); }), 0);
    setCount(people.length, filtering ? ' · ' + hits + (hits === 1 ? ' match' : ' matches') : '');
    view.querySelector('#plist').innerHTML = people.length ?
      '<div class="org-tools"><button type="button" class="btn small" data-orgall="open">Expand all</button><button type="button" class="btn small" data-orgall="shut">Collapse all</button>' +
      '<span class="zoom" role="group" aria-label="Zoom"><button type="button" class="btn small" data-zoom="out" aria-label="Zoom out" title="Zoom out (Ctrl or ⌘ + scroll)">−</button><output id="zoomval">' + Math.round(ui.zoom * 100) + '%</output>' +
      '<button type="button" class="btn small" data-zoom="in" aria-label="Zoom in" title="Zoom in (Ctrl or ⌘ + scroll)">+</button><button type="button" class="btn small" data-zoom="fit">Fit</button><button type="button" class="btn small" data-zoom="reset">100%</button></span>' +
      '<span class="muted small">Tap or click anyone for their profile. Line managers are set in each profile.' + (f.status !== 'current' ? ' The chart shows current staff only.' : '') + '</span></div>' +
      '<div class="org-wrap"><ul class="org" style="zoom:' + ui.zoom + '">' + html + '</ul></div>' +
      (loose.length ? '<div class="loose"><h3>No line manager set <span class="muted">' + loose.length + '</span></h3><div class="loose-list">' + loose.sort(byFull).map(function (p) { return '<div class="grp">' + oc(p) + '</div>'; }).join('') + '</div></div>' : '')
      : '<div class="empty-note">No one in the directory yet.</div>';
    // wide screens: open fitted to the box (until someone picks a zoom themselves), and if it still doesn't
    // fit at the smallest readable size, start with the top of the chart in the middle of the box
    var ow = view.querySelector('.org-wrap'), oo = ow && ow.querySelector('.org');
    if (oo && !pref('zoom') && window.matchMedia && window.matchMedia('(min-width: 701px)').matches) {
      var fz = Math.min(1, Math.max(0.7, Math.floor((ow.clientWidth - 16) / (oo.scrollWidth / ui.zoom) * 100) / 100));
      if (fz !== ui.zoom) { ui.zoom = fz; oo.style.zoom = fz; var zv0 = view.querySelector('#zoomval'); if (zv0) zv0.textContent = Math.round(fz * 100) + '%'; }
    }
    if (ow && ow.scrollWidth > ow.clientWidth) ow.scrollLeft = (ow.scrollWidth - ow.clientWidth) / 2;
    var firstHit = view.querySelector('.oc.hit'); if (firstHit && filtering) firstHit.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  function setZoom(nz, cx, cy) {
    nz = Math.min(1.5, Math.max(0.3, Math.round(nz * 100) / 100));
    var w = view.querySelector('.org-wrap'), o = w && w.querySelector('.org');
    if (!o || nz === ui.zoom) return;
    var r = w.getBoundingClientRect();
    if (cx == null) { cx = r.width / 2; cy = Math.min(r.height, window.innerHeight - r.top) / 2; }
    var k = nz / ui.zoom, ax = w.scrollLeft + cx, ay = window.scrollY + r.top + cy;
    ui.zoom = nz; setPref('zoom', String(nz));
    o.style.zoom = nz;
    var zv = view.querySelector('#zoomval'); if (zv) zv.textContent = Math.round(nz * 100) + '%';
    w.scrollLeft = ax * k - cx;
    var top = window.scrollY + r.top; window.scrollTo(window.scrollX, top + (ay - top) * k - r.top - cy);
  }

  function onList(ev) {
    var j = ev.target.closest('[data-jump]');
    if (j) { ev.preventDefault(); var to = document.getElementById('pl-' + j.getAttribute('data-jump')); if (to) to.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    var sb = ev.target.closest('[data-sort]');
    if (sb) { var k = sb.getAttribute('data-sort'); ui.sort = { key: k, dir: ui.sort.key === k ? -ui.sort.dir : 1 }; paintGrid(); return; }
    var td = ev.target.closest('td.edit');
    if (td && !td.querySelector('input,select')) { startEdit(td); return; }
    var t = ev.target.closest('[data-tog]');
    if (t) {
      var key = t.getAttribute('data-tog'), opening = t.getAttribute('data-open-now') !== '1';
      ui.orgState[key] = opening; ui.orgJust = opening ? key : null;
      var w = view.querySelector('.org-wrap'), sx = w ? w.scrollLeft : 0, sy = window.scrollY;
      paintOrg(); ui.orgJust = null;
      var w2 = view.querySelector('.org-wrap'); if (w2) w2.scrollLeft = sx; window.scrollTo(0, sy);
      if (opening) { var nt = view.querySelector('[data-tog="' + CSS.escape(key) + '"]'); if (nt) nt.closest('li.n').scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); }
      return;
    }
    var z = ev.target.closest('[data-zoom]');
    if (z) {
      var m = z.getAttribute('data-zoom');
      if (m === 'in') setZoom(ui.zoom * 1.2);
      else if (m === 'out') setZoom(ui.zoom / 1.2);
      else if (m === 'reset') setZoom(1);
      else { var wr = view.querySelector('.org-wrap'), o = wr && wr.querySelector('.org'); if (o) setZoom((wr.clientWidth - 16) / (o.scrollWidth / ui.zoom)); }
      return;
    }
    var a = ev.target.closest('[data-orgall]');
    if (a) { ui.orgState = {}; ui.orgDefault = a.getAttribute('data-orgall') === 'open'; paintOrg(); }
  }

  Y.tabs.people = { render: render };
})();
