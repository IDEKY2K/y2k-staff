/* Y2K Staff app shell.
 * Plain JS, no build step. Each tab's code lives in /js/tabs/<name>.js and is loaded only when
 * the tab is first opened, so the first screen stays small.
 * Data is held in memory only. The only thing stored in the browser is the lock session token,
 * and locking clears it. */
(function () {
  'use strict';

  var API = 'https://xotyvlaeuyujoqrtdxiy.supabase.co/functions/v1/staff-app';
  var TOKEN_KEY = 'staff.token';

  // Tabs in build order. "phase" marks the ones still to come.
  var TABS = [
    { id: 'me', label: 'My page' },
    { id: 'people', label: 'People' },
    { id: 'rota', label: 'Rota' },
    { id: 'holiday', label: 'Holiday' },
    { id: 'clock', label: 'Clock in', phase: 5 },
    { id: 'timesheets', label: 'Timesheets', phase: 5 },
    { id: 'payroll', label: 'Payroll', phase: 6 },
    { id: 'admin', label: 'Admin' }
  ];

  var $ = function (id) { return document.getElementById(id); };
  var state = { employees: [], byId: {}, stores: [], groups: [], me_id: null, loaded: {} };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function token() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function setToken(t) { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch (e) {} }

  function api(action, data) {
    var body = Object.assign({ action: action }, data || {});
    var headers = { 'Content-Type': 'application/json' };
    var t = token();
    if (t) headers.Authorization = 'Bearer ' + t;
    return fetch(API, { method: 'POST', headers: headers, body: JSON.stringify(body) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (r.status === 401 && action !== 'unlock' && action !== 'setup') { lockNow(true); }
          if (!r.ok) { var e = new Error(j.error || 'Something went wrong. Try again.'); e.status = r.status; throw e; }
          return j;
        });
      });
  }

  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.hidden = true; }, 2600);
  }

  /* ---------- lock screen ---------- */
  var mode = 'unlock';
  function rulesFor(p, p2) {
    return {
      len: p.length >= 16,
      case: /[a-z]/.test(p) && /[A-Z]/.test(p),
      num: /[0-9]/.test(p),
      sym: /[^A-Za-z0-9]/.test(p),
      match: !!p && p === p2
    };
  }
  function paintRules() {
    var r = rulesFor($('pass').value, $('pass2').value);
    Array.prototype.forEach.call(document.querySelectorAll('#rules li'), function (li) {
      li.classList.toggle('ok', !!r[li.getAttribute('data-rule')]);
    });
    return r.len && r.case && r.num && r.sym && r.match;
  }
  function showGate(m) {
    mode = m;
    $('app').hidden = true; $('gate').hidden = false;
    var setup = m === 'setup';
    $('gate-title').textContent = setup ? 'Set your passcode' : 'Unlock';
    $('gate-help').textContent = setup
      ? 'This is a one-time step. Confirm it is you with your current directory passcode, then choose a new passcode for this site. Only you will have it.'
      : 'Enter your passcode.';
    $('dir-wrap').hidden = !setup; $('pass2-wrap').hidden = !setup; $('rules').hidden = !setup;
    $('dir-pass').required = setup; $('pass2').required = setup;
    $('pass-label').textContent = setup ? 'New passcode' : 'Passcode';
    $('pass').setAttribute('autocomplete', setup ? 'new-password' : 'current-password');
    $('gate-btn').textContent = setup ? 'Set passcode' : 'Unlock';
    $('gate-err').textContent = '';
    (setup ? $('dir-pass') : $('pass')).focus();
  }
  $('pass').addEventListener('input', paintRules);
  $('pass2').addEventListener('input', paintRules);
  $('gate-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('gate-btn'); $('gate-err').textContent = '';
    var call;
    if (mode === 'setup') {
      if (!paintRules()) { $('gate-err').textContent = 'The new passcode doesn’t meet every rule yet.'; return; }
      call = api('setup', { directory_passcode: $('dir-pass').value, new_passcode: $('pass').value });
    } else {
      call = api('unlock', { passcode: $('pass').value });
    }
    btn.disabled = true;
    call.then(function (r) {
      setToken(r.token);
      $('dir-pass').value = ''; $('pass').value = ''; $('pass2').value = '';
      start();
    }).catch(function (err) {
      $('gate-err').textContent = err.message;
    }).then(function () { btn.disabled = false; });
  });

  function lockNow(silent) {
    var had = token();
    setToken('');
    state = { employees: [], byId: {}, stores: [], groups: [], me_id: null, loaded: state.loaded };
    $('view').innerHTML = ''; closePanel();
    if (had && !silent) api('lock').catch(function () {});
    api('status').then(function (s) { showGate(s.lock_set ? 'unlock' : 'setup'); })
      .catch(function () { showGate('unlock'); });
  }
  $('lock-btn').addEventListener('click', function () {
    // Send the lock call while the token is still set, then clear everything.
    var t = token();
    if (t) fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: '{"action":"lock"}' }).catch(function () {});
    lockNow(true);
  });

  /* ---------- profile panel (shared by every tab) ---------- */
  function openPanel(html) {
    $('panel-body').innerHTML = html; $('panel').hidden = false; $('scrim').hidden = false;
    $('panel').scrollTop = 0;
  }
  function closePanel() { $('panel').hidden = true; $('scrim').hidden = true; $('panel-body').innerHTML = ''; }
  $('panel-close').addEventListener('click', closePanel);
  $('scrim').addEventListener('click', closePanel);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('panel').hidden) closePanel(); });

  function name(p) { return p ? (p.preferred_name || p.full_name || '') : ''; }
  function initials(p) {
    return name(p).split(/\s+/).filter(Boolean).slice(0, 2).map(function (w) { return w[0]; }).join('').toUpperCase() || '?';
  }
  function avatar(p, big) {
    var cls = 'av' + (big ? ' lg' : '');
    if (p && p.photo_url) return '<span class="' + cls + '"><img src="' + esc(p.photo_url) + '" alt="" loading="lazy" decoding="async"></span>';
    return '<span class="' + cls + '" aria-hidden="true">' + esc(p && p.role_status === 'Hiring' ? '?' : initials(p)) + '</span>';
  }
  function fmtDate(d) {
    if (!d) return '';
    var x = new Date(d + 'T00:00:00');
    return isNaN(x) ? d : x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function personLink(p) {
    return '<button class="link" type="button" data-person="' + esc(p.id) + '">' + esc(name(p)) + '</button>';
  }
  function kv(rows) {
    var out = rows.filter(function (r) { return r[1] != null && r[1] !== ''; }).map(function (r) {
      return '<dt>' + esc(r[0]) + '</dt><dd>' + r[1] + '</dd>';
    }).join('');
    return out ? '<dl class="kv">' + out + '</dl>' : '<p class="muted">Nothing recorded.</p>';
  }
  function urlLink(u, label) {
    return u && /^https:\/\//i.test(u) ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + '</a>' : '';
  }

  // Opens a person's profile. Used by People and by names on the rota.
  function showPerson(id) {
    var p = state.byId[id];
    openPanel('<div class="loading">Loading…</div>');
    api('get', { id: id }).then(function (r) {
      var e = r.employee; if (!e) return;
      var managers = (e.line_manager_ids || []).map(function (m) { return state.byId[m]; }).filter(Boolean);
      var reports = state.employees.filter(function (x) { return x.active !== false && (x.line_manager_ids || []).indexOf(e.id) >= 0; });
      var status = e.active === false ? 'Leaver' : e.role_status === 'Hiring' ? 'Vacant role' : e.old_profile ? 'Old profile' : '';
      openPanel(
        '<div class="head">' + avatar(e, true) + '<div><h2>' + esc(name(e) || 'Vacant role') + '</h2>' +
        '<div class="muted">' + esc([e.job_title, e.location].filter(Boolean).join(' · ')) + '</div>' +
        (status ? '<span class="chip warn">' + esc(status) + '</span>' : '') + '</div></div>' +
        '<section class="sect"><h3>Role</h3>' + kv([
          ['Employee ID', esc(e.employee_id)],
          ['Function', esc([e['function'], e.sub_function].filter(Boolean).join(' / '))],
          ['Store', esc(e.location)],
          ['Also works at', esc((e.additional_locations || []).join(', '))],
          ['Line manager' + (managers.length > 1 ? 's' : ''), managers.map(personLink).join(', ')],
          ['Reports', reports.map(personLink).join(', ')]
        ]) + '</section>' +
        '<section class="sect"><h3>Employment</h3>' + kv([
          ['Start date', esc(fmtDate(e.start_date))],
          ['Contract', esc(e.employment_type)],
          ['Pattern', esc(e.working_pattern)],
          ['Probation ends', esc(fmtDate(e.probation_end_date))],
          ['Skills', esc((e.skills || []).join(', '))]
        ]) + '</section>' +
        '<section class="sect"><h3>Contact</h3>' + kv([
          ['Work email', e.work_email ? '<a href="mailto:' + esc(e.work_email) + '">' + esc(e.work_email) + '</a>' : ''],
          ['Personal mobile', e.personal_mobile ? '<a href="tel:' + esc(e.personal_mobile) + '">' + esc(e.personal_mobile) + '</a>' : ''],
          ['Personal email', esc(e.personal_email)],
          ['Emergency contact', esc([e.emergency_contact_name, e.emergency_contact_relationship, e.emergency_contact_number].filter(Boolean).join(' · '))]
        ]) + '</section>' +
        '<section class="sect"><h3>Documents</h3>' + kv([
          ['Folder', urlLink(e.documents_folder_url, 'Open folder')],
          ['New starter checklist', urlLink(e.new_starter_checklist_url, 'Open')],
          ['Signed contract', urlLink(e.signed_contract_url, 'Open')],
          ['Right to work', urlLink(e.right_to_work_url, 'Open')]
        ]) + '</section>' +
        '<section class="sect"><h3>Rota</h3><div id="p-rota" class="muted">Loading…</div></section>' +
        '<p class="muted" style="margin-top:22px;font-size:12.5px">Profiles are edited in the current directory for now.</p>'
      );
      personRota(e);
    }).catch(function (err) {
      openPanel('<p class="err">' + esc(err.message) + '</p>' + (p ? '<p>' + esc(name(p)) + '</p>' : ''));
    });
  }
  // The last week and the next five, from every store's rota, each linking back to that rota.
  function personRota(e) {
    var day = function (n) { var d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); };
    var today = day(0);
    api('person_rota', { employee_id: e.id, from: day(-7), to: day(35) }).then(function (r) {
      var box = $('p-rota'); if (!box) return;
      var groupName = function (id) { var g = state.groups.filter(function (x) { return x.id === id; })[0]; return g ? g.name : ''; };
      var list = r.shifts || [];
      // their rota: a team they're on, else the shop they're based at
      var home = rotaGroupsFor(e)[0];
      var open = home ? '<a class="btn small" href="#rota?group=' + esc(home.id) + '&month=' + today.slice(0, 7) + '">Open ' + esc(home.name) + ' rota</a>' : '';
      if (!list.length) { box.innerHTML = 'No shifts in the last week or the next five.' + (open ? '<p>' + open + '</p>' : ''); return; }
      box.className = '';
      box.innerHTML = '<table class="grid prota"><tbody>' + list.map(function (sh) {
        var d = new Date(sh.shift_date + 'T00:00:00');
        var hrs = Math.max(0, (toMin(sh.end_time) - toMin(sh.start_time) - (sh.break_minutes || 0)) / 60);
        return '<tr class="' + (sh.shift_date < today ? 'past' : sh.shift_date === today ? 'now' : '') + '"><td>' + esc(d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })) + '</td>' +
          '<td class="mono">' + esc(sh.start_time.slice(0, 5) + '–' + sh.end_time.slice(0, 5)) + '</td><td class="mono">' + (Math.round(hrs * 100) / 100) + 'h</td>' +
          '<td><a href="#rota?group=' + esc(sh.group_id || '') + '&month=' + sh.shift_date.slice(0, 7) + '">' + esc(groupName(sh.group_id)) + '</a></td></tr>';
      }).join('') + '</tbody></table>' + (open ? '<p>' + open + '</p>' : '');
    }).catch(function () { var box = $('p-rota'); if (box) box.textContent = 'Couldn’t load the rota.'; });
  }
  function toMin(t) { var x = String(t).split(':'); return +x[0] * 60 + +x[1]; }

  /* ---------- shared by Rota, Holiday and My page ---------- */
  // Shop rotas list shop-floor roles only (store manager, assistant manager, supervisor, sales assistant,
  // and floor manager, the Brick Lane equivalent of store manager). Senior and head-office roles never do.
  var SHOP_ROLE = /\b(store manager|assistant (store )?manager|floor manager|supervisor|sales assistant)\b/i;
  var NOT_SHOP = /\b(senior|head|area|regional)\b/i;
  function shopRole(p) { var t = (p && p.job_title) || ''; return SHOP_ROLE.test(t) && !NOT_SHOP.test(t); }
  function storeName(id) { var st = state.stores.filter(function (x) { return x.id === id; })[0]; return st ? st.name : ''; }
  // The rotas a person is on: a team with a rota that lists them, then the shops they work at.
  function rotaGroupsFor(p) {
    if (!p) return [];
    var teams = state.groups.filter(function (g) { return g.kind === 'team' && g.rota_mode !== 'none' && (g.member_ids || []).indexOf(p.id) >= 0; });
    var shops = !shopRole(p) ? [] : state.groups.filter(function (g) {
      var n = storeName(g.store_id); return g.kind === 'shop' && g.rota_mode !== 'none' && (p.location === n || (p.additional_locations || []).indexOf(n) >= 0);
    }).sort(function (a, b) { return (storeName(b.store_id) === p.location) - (storeName(a.store_id) === p.location); });
    return teams.concat(shops);
  }

  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], DAY3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function niceDay(str) { var d = new Date(str + 'T00:00:00Z'); return DAY3[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()]; }
  function niceRange(a, b) { return !b ? niceDay(a) + ' onwards' : a === b ? niceDay(a) : niceDay(a) + ' to ' + niceDay(b); }
  function days1(x) { var n = Math.round(Number(x || 0) * 10) / 10; return n + (n === 1 ? ' day' : ' days'); }

  function dialog(html, onReady) {
    var d = document.createElement('dialog'); d.className = 'dlg'; d.innerHTML = html;
    document.body.appendChild(d);
    d.addEventListener('close', function () { d.remove(); });
    d.addEventListener('click', function (e) { if (e.target === d) d.close(); });
    d.showModal(); if (onReady) onReady(d);
    return d;
  }

  // One waiting holiday request, with what a manager needs to decide and Approve / Decline buttons
  // (data-decide="<id>:1" or ":0"). r comes from the server with allowance, used and shift_days.
  // alsoOff: names of others in the same team or shop who are off (or have asked) on any of those days.
  function requestHtml(r, alsoOff, where) {
    var p = state.byId[r.employee_id], y = r.start_date.slice(0, 4), facts = [];
    if (r.allowance == null) facts.push('<span>No allowance set for ' + y + '</span>');
    else {
      var left = Math.round((r.allowance - r.used - Number(r.days || 0)) * 10) / 10;
      facts.push(left < 0 ? '<span class="bad">' + days1(-left) + ' over their ' + y + ' allowance</span>' : '<span>Leaves ' + days1(left) + ' of ' + r.allowance + '</span>');
    }
    facts.push(r.shift_days ? '<span class="bad">On a rota ' + (r.shift_days === 1 ? 'that day' : 'for ' + r.shift_days + ' of those days') + '</span>' : '<span>Not on a rota those days</span>');
    facts.push(alsoOff && alsoOff.length ? '<span class="bad">Also off: ' + esc(alsoOff.join(', ')) + '</span>' : '<span>Nobody else in ' + esc(where || 'the team') + ' is off</span>');
    return '<div class="req" data-req="' + esc(r.id) + '">' + avatar(p) +
      '<div class="req-main"><div><b>' + (p ? personLink(p) : 'Someone') + '</b> <span class="muted">asked for</span> <b>' + esc(niceRange(r.start_date, r.end_date)) + '</b> <span class="chip">' + esc(days1(r.days)) + '</span></div>' +
      (r.note ? '<div class="req-note">“' + esc(r.note) + '”</div>' : '') +
      '<div class="req-facts">' + facts.join('') + '</div></div>' +
      '<div class="req-acts"><button class="btn small" type="button" data-decide="' + esc(r.id) + ':0">Decline</button>' +
      '<button class="btn small primary" type="button" data-decide="' + esc(r.id) + ':1">Approve</button></div></div>';
  }
  // Wires the Approve / Decline buttons inside el; then(r, approved) runs after each decision.
  function onDecide(el, then) {
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-decide]'); if (!b) return;
      var x = b.getAttribute('data-decide').split(':'), ok = x[1] === '1';
      Array.prototype.forEach.call(b.parentNode.querySelectorAll('button'), function (z) { z.disabled = true; });
      api('holiday_decide', { id: x[0], approve: ok }).then(function (r) {
        toast(ok ? 'Holiday approved' : 'Request declined');
        then(r.holiday, ok);
      }).catch(function (err) {
        Array.prototype.forEach.call(b.parentNode.querySelectorAll('button'), function (z) { z.disabled = false; });
        toast(err.message);
      });
    });
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('#panel a[href^="#rota"]');
    if (a) closePanel();
    var b = e.target.closest && e.target.closest('[data-person]');
    if (b) { e.preventDefault(); showPerson(b.getAttribute('data-person')); }
  });

  /* ---------- tabs ---------- */
  function paintTabs(active) {
    $('tabs').innerHTML = TABS.map(function (t) {
      return '<button class="tab" type="button" data-tab="' + t.id + '"' + (t.id === active ? ' aria-current="page"' : '') + '>' + esc(t.label) + '</button>';
    }).join('');
  }
  $('tabs').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tab]'); if (b) location.hash = b.getAttribute('data-tab');
  });

  function loadTab(id) {
    if (window.Y2K.tabs[id]) return Promise.resolve(window.Y2K.tabs[id]);
    if (state.loaded[id]) return state.loaded[id];
    state.loaded[id] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = '/js/tabs/' + id + '.js'; s.defer = true;
      s.onload = function () { resolve(window.Y2K.tabs[id]); };
      s.onerror = function () { delete state.loaded[id]; reject(new Error('Couldn’t load this section. Check your connection.')); };
      document.head.appendChild(s);
    });
    return state.loaded[id];
  }

  function route() {
    if ($('app').hidden) return;
    var id = (location.hash || '#me').slice(1).split('?')[0];
    var tab = TABS.filter(function (t) { return t.id === id; })[0] || TABS[0];
    paintTabs(tab.id);
    var view = $('view');
    if (tab.phase) {
      view.innerHTML = window.Y2K.soon(tab);
      return;
    }
    view.innerHTML = '<div class="loading">Loading…</div>';
    loadTab(tab.id).then(function (mod) { if (mod) mod.render(view, window.Y2K); })
      .catch(function (err) { view.innerHTML = '<p class="err">' + esc(err.message) + '</p>'; });
  }
  window.addEventListener('hashchange', route);

  var SOON = {
    rota: 'Upload or type each store’s monthly rota, with warnings for clashes and too many days in a row. Names link to profiles.',
    holiday: 'Each person’s allowance, what they’ve used and what’s left, for the year 1 Jan to 31 Dec. Sick days logged here too.',
    clock: 'Staff clock in and out on their phone at the store. Works without signal and uploads later.',
    timesheets: 'Weekly timesheets built from clock-ins, with rota hours against hours worked, signed off by managers.',
    payroll: 'Month-end export in our own template, adding up the signed-off weekly timesheets. Hours only.'
  };

  function start() {
    $('gate').hidden = true; $('app').hidden = false;
    $('view').innerHTML = '<div class="loading">Loading…</div>';
    api('bootstrap').then(function (r) {
      state.employees = r.employees || [];
      state.byId = {}; state.employees.forEach(function (p) { state.byId[p.id] = p; });
      state.stores = r.stores || [];
      state.groups = r.groups || [];
      state.me_id = r.me_id || null;
      route();
    }).catch(function (err) {
      if (err.status !== 401) $('view').innerHTML = '<p class="err">' + esc(err.message) + '</p>';
    });
  }

  window.Y2K = {
    tabs: {},
    api: api, esc: esc, toast: toast, name: name, avatar: avatar, fmtDate: fmtDate,
    showPerson: showPerson, state: function () { return state; },
    shopRole: shopRole, rotaGroupsFor: rotaGroupsFor, niceDay: niceDay, niceRange: niceRange, days1: days1,
    dialog: dialog, requestHtml: requestHtml, onDecide: onDecide,
    setStores: function (s) { state.stores = s; },
    soon: function (tab) {
      return '<div class="card soon"><span class="eyebrow">Phase ' + tab.phase + '</span><h2>' + esc(tab.label) +
        '</h2><p class="muted">' + esc(SOON[tab.id] || '') + '</p></div>';
    }
  };

  if (token()) start();
  else api('status').then(function (s) { showGate(s.lock_set ? 'unlock' : 'setup'); })
    .catch(function () { showGate('unlock'); });
})();
