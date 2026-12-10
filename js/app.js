/* Y2K Staff app shell.
 * Plain JS, no build step. Each tab's code lives in /js/tabs/<name>.js and is loaded only when
 * the tab is first opened, so the first screen stays small. Forms (profile editing, time off) live in
 * /js/forms.js and the company calendar in /js/overview.js, both loaded the first time they're needed.
 * Data is held in memory only. The browser keeps the lock session token and a few view settings
 * (which view, columns and zoom you last used): nothing about anyone. Locking clears the token. */
(function () {
  'use strict';

  var API = 'https://xotyvlaeuyujoqrtdxiy.supabase.co/functions/v1/staff-app';
  var TOKEN_KEY = 'staff.token';

  // Clock in, timesheets and payroll are listed under Admin > Coming next until they're built.
  var TABS = [
    { id: 'me', label: 'My page' },
    { id: 'people', label: 'People' },
    { id: 'rota', label: 'Rota' },
    { id: 'holiday', label: 'Time off' },
    { id: 'admin', label: 'Admin' }
  ];

  var $ = function (id) { return document.getElementById(id); };
  var state = blank({});
  function blank(loaded) {
    return { employees: [], byId: {}, stores: [], groups: [], me_id: null, loaded: loaded, policy: {}, bh: {}, bankHolidays: [], work: {}, pending: 0 };
  }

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
    state = blank(state.loaded);
    $('view').innerHTML = ''; closePanel(true);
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

  /* ---------- small helpers ---------- */
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], DAY3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function isoUTC(d) { return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function d0(str) { return new Date(str + 'T00:00:00Z'); }
  function addDays(str, n) { var d = d0(str); d.setUTCDate(d.getUTCDate() + n); return isoUTC(d); }
  function today() { var t = new Date(); return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()); }
  function dow(str) { return d0(str).getUTCDay(); }
  function daysBetween(a, b) { return Math.round((d0(b) - d0(a)) / 864e5); }
  function weekdays(a, b) { var n = 0; for (var d = a; d <= b; d = addDays(d, 1)) { var w = dow(d); if (w && w < 6) n++; } return n; }
  function niceDay(str) { var d = d0(str); return DAY3[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()]; }
  function niceRange(a, b) { return !b ? niceDay(a) + ' onwards' : a === b ? niceDay(a) : niceDay(a) + ' to ' + niceDay(b); }
  function days1(x) { var n = Math.round(Number(x || 0) * 10) / 10; return n + (n === 1 ? ' day' : ' days'); }
  function num(x) { return Math.round(Number(x || 0) * 10) / 10; }
  function ago(ts) {
    if (!ts) return '';
    var n = daysBetween(String(ts).slice(0, 10), today());
    return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n < 14 ? n + ' days ago' : 'on ' + niceDay(String(ts).slice(0, 10));
  }

  /* ---------- profile panel (shared by every tab) ---------- */
  var panelDirty = false, panelData = null;
  function openPanel(html) {
    $('panel-body').innerHTML = html; $('panel').hidden = false; $('scrim').hidden = false;
    $('panel').scrollTop = 0;
  }
  // Returns false if there are unsaved edits and the user wants to keep them.
  function closePanel(force) {
    if (!force && panelDirty && !window.confirm('You have changes that aren’t saved. Close without saving?')) return false;
    panelDirty = false; panelData = null;
    $('panel').hidden = true; $('scrim').hidden = true; $('panel-body').innerHTML = '';
    return true;
  }
  $('panel-close').addEventListener('click', function () { closePanel(); });
  $('scrim').addEventListener('click', function () { closePanel(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('panel').hidden && !document.querySelector('dialog[open]')) closePanel(); });

  function name(p) { return p ? (p.preferred_name || p.full_name || '') : ''; }
  function first(p) { return name(p).trim().split(/\s+/)[0] || '?'; }
  function byName(a, b) { return name(a).localeCompare(name(b), 'en-GB'); }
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
  var FIELD_LABELS = {
    preferred_name: 'preferred name', full_name: 'full name', pronouns: 'pronouns', photo_path: 'photo',
    birthday_day: 'birthday', birthday_month: 'birthday', date_of_birth: 'date of birth', job_title: 'job title', 'function': 'function',
    sub_function: 'sub function', seniority: 'seniority', location: 'store', additional_locations: 'other stores', start_date: 'start date',
    employment_type: 'contract', working_pattern: 'working pattern', line_manager_ids: 'line managers', old_profile: 'old profile tag',
    work_email: 'work email', probation_end_date: 'probation end', last_role_change_date: 'last role change', skills: 'skills',
    personal_mobile: 'personal mobile', personal_email: 'personal email', emergency_contact_name: 'emergency contact',
    emergency_contact_relationship: 'emergency contact', emergency_contact_number: 'emergency contact', documents_folder_url: 'employee folder',
    new_starter_checklist_url: 'new starter checklist', signed_contract_url: 'signed contract', right_to_work_url: 'right to work',
    active: 'status', role_status: 'role status'
  };
  function historyHtml(list) {
    if (!list || !list.length) return '<p class="muted">No changes logged yet.</p>';
    return '<ul class="hist">' + list.map(function (h) {
      var when = new Date(h.changed_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      var f = (h.fields || []).map(function (x) { return FIELD_LABELS[x] || x.replace(/_/g, ' '); }).filter(function (x, i, a) { return a.indexOf(x) === i; });
      var what = h.action === 'added' ? 'added this person' : h.action === 'edit' ? 'changed ' + f.join(', ') : h.action;
      return '<li><span class="muted">' + esc(when) + '</span> <b>' + esc(h.changed_by || '') + '</b> ' + esc(what) + '</li>';
    }).join('') + '</ul>';
  }
  // Keep the in-memory list in step after an edit, then tell any open tab.
  function mergeEmployee(e) {
    if (!e || !e.id) return;
    var old = state.byId[e.id];
    if (old) { Object.keys(e).forEach(function (k) { old[k] = e[k]; }); }
    else { state.employees.push(e); state.byId[e.id] = e; state.employees.sort(function (a, b) { return (a.full_name || '').localeCompare(b.full_name || ''); }); }
    emit('people');
  }

  // Opens a person's profile. Used by People, the rotas, Time off and My page.
  function showPerson(id, opts) {
    if (!$('panel').hidden && panelDirty && !closePanel()) return;
    panelDirty = false;
    var p = state.byId[id];
    openPanel('<div class="loading">Loading…</div>');
    api('get', { id: id }).then(function (r) {
      if (!r.employee) return;
      mergeEmployee(r.employee);
      if (r.work !== undefined) setWorkOne(id, r.work);
      panelData = r; paintPerson();
      if (opts && opts.edit) editPerson();
    }).catch(function (err) {
      openPanel('<p class="err">' + esc(err.message) + '</p>' + (p ? '<p>' + esc(name(p)) + '</p>' : ''));
    });
  }
  function paintPerson() {
    var e = panelData.employee, y = +today().slice(0, 4);
    var managers = (e.line_manager_ids || []).map(function (m) { return state.byId[m]; }).filter(Boolean);
    var reports = state.employees.filter(function (x) { return x.active !== false && (x.line_manager_ids || []).indexOf(e.id) >= 0; }).sort(byName);
    var status = e.active === false ? 'Leaver' : e.role_status === 'Hiring' ? 'Vacant role' : e.old_profile ? 'Old profile' : '';
    var bday = e.birthday_day && e.birthday_month ? e.birthday_day + ' ' + MONTHS[e.birthday_month - 1] : '';
    var usual = usualDays(e), dpw = daysPerWeek(e), ws = state.work[e.id];
    var fullShown = e.full_name && name(e) !== e.full_name;
    openPanel(
      '<div class="head">' + avatar(e, true) + '<div><h2>' + esc(name(e) || 'Vacant role') + (e.pronouns ? ' <span class="pro">' + esc(e.pronouns) + '</span>' : '') + '</h2>' +
      (fullShown ? '<div class="muted small">' + esc(e.full_name) + '</div>' : '') +
      '<div class="muted">' + esc([e.job_title, e.location].filter(Boolean).join(' · ')) + '</div>' +
      (status ? '<span class="chip warn">' + esc(status) + '</span>' : '') + '</div></div>' +
      '<div class="panel-acts"><button class="btn small primary" type="button" data-p="edit">Edit profile</button>' +
      (e.active === false ? '<button class="btn small" type="button" data-p="restore">Restore</button>'
        : e.role_status !== 'Hiring' ? '<button class="btn small ghost" type="button" data-p="leaver">Mark as leaver</button>' : '') + '</div>' +
      '<section class="sect"><h3>Role</h3>' + kv([
        ['Employee ID', esc(e.employee_id)],
        ['Function', esc([e['function'], e.sub_function].filter(Boolean).join(' / '))],
        ['Store', esc(e.location)],
        ['Also works at', esc((e.additional_locations || []).join(', '))],
        ['Line manager' + (managers.length > 1 ? 's' : ''), managers.map(personLink).join(', ')],
        ['Their team (' + reports.length + ')', reports.map(personLink).join(', ')]
      ]) + '</section>' +
      '<section class="sect"><h3>Employment</h3>' + kv([
        ['Start date', esc(fmtDate(e.start_date))],
        ['Contract', esc(e.employment_type)],
        ['Pattern', esc([e.working_pattern, dpw ? num(dpw) + ' days a week' : ''].filter(Boolean).join(', '))],
        ['Usual days', usual ? esc(usual.map(function (d) { return DAY3[d]; }).join(', ')) + (ws && ws.usual_days ? '' : ' <span class="muted small">(assumed)</span>') : ''],
        ['Probation ends', esc(fmtDate(e.probation_end_date))],
        ['Last role change', esc(fmtDate(e.last_role_change_date))],
        ['Skills', esc((e.skills || []).join(', '))]
      ]) + '</section>' +
      '<section class="sect"><h3>Contact</h3>' + kv([
        ['Work email', e.work_email ? '<a href="mailto:' + esc(e.work_email) + '">' + esc(e.work_email) + '</a>' : ''],
        ['Personal mobile', e.personal_mobile ? '<a href="tel:' + esc(String(e.personal_mobile).replace(/[^+\d]/g, '')) + '">' + esc(e.personal_mobile) + '</a>' : ''],
        ['Personal email', esc(e.personal_email)],
        ['Birthday', esc(bday)],
        ['Emergency contact', esc([e.emergency_contact_name, e.emergency_contact_relationship ? '(' + e.emergency_contact_relationship + ')' : '', e.emergency_contact_number].filter(Boolean).join(' '))]
      ]) + '</section>' +
      '<section class="sect"><h3>Documents</h3>' + kv([
        ['Folder', urlLink(e.documents_folder_url, 'Open folder')],
        ['New starter checklist', urlLink(e.new_starter_checklist_url, 'Open')],
        ['Signed contract', urlLink(e.signed_contract_url, 'Open')],
        ['Right to work', urlLink(e.right_to_work_url, 'Open')]
      ]) + '</section>' +
      '<section class="sect"><h3>Time off in ' + y + '</h3><div id="p-off" class="muted">Loading…</div></section>' +
      '<section class="sect"><h3>Rota</h3><div id="p-rota" class="muted">Loading…</div></section>' +
      '<section class="sect"><h3>Change history</h3>' + historyHtml(panelData.history) + '</section>'
    );
    personRota(e); personOff(e, y);
  }
  $('panel-body').addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-p]'); if (!b || !panelData) return;
    var act = b.getAttribute('data-p'), e = panelData.employee;
    if (act === 'edit') editPerson();
    if (act === 'leaver' || act === 'restore') {
      var leaving = act === 'leaver';
      if (!window.confirm(leaving ? 'Mark ' + name(e) + ' as a leaver? Their record is kept, and they drop off rotas and lists of current staff. You can restore them later.' : 'Restore ' + name(e) + ' as current staff?')) return;
      b.disabled = true;
      api('emp_save', { id: e.id, employee: { active: !leaving } }).then(function (r) {
        mergeEmployee(r.employee); panelData = r; paintPerson(); toast(leaving ? 'Marked as a leaver' : 'Restored');
      }).catch(function (x) { b.disabled = false; toast(x.message); });
    }
    if (act === 'timeoff') { closePanel(); location.hash = 'holiday?person=' + e.id; }
  });
  function editPerson() {
    form('person', panelData, function (r) {
      if (!r) { panelDirty = false; paintPerson(); return; }      // cancelled
      mergeEmployee(r.employee); panelData = r; panelDirty = false; paintPerson();
    });
  }
  function newPerson(defaults) {
    if (!$('panel').hidden && panelDirty && !closePanel()) return;
    panelData = { employee: Object.assign({ id: null, active: true }, defaults || {}), history: [], work: null };
    openPanel('<div class="loading">Loading…</div>');
    form('person', panelData, function (r) {
      if (!r) { closePanel(true); return; }
      mergeEmployee(r.employee); panelData = r; panelDirty = false; paintPerson(); toast('Added to the directory');
    });
  }
  // This year's holiday and sickness for the profile.
  function personOff(e, y) {
    api('me_get', { employee_id: e.id, year: y, from: today(), to: today() }).then(function (r) {
      var box = $('p-off'); if (!box) return;
      var hol = r.holidays.filter(function (h) { return h.status === 'approved'; });
      var used = usedDays(hol.filter(function (h) { return h.start_date <= today(); }), y) + bhUsed(e, y, true);
      var ahead = usedDays(hol.filter(function (h) { return h.start_date > today(); }), y);
      var waiting = r.holidays.filter(function (h) { return h.status === 'requested'; });
      var sick = sickDays(r.sickness, y);
      var left = r.allowance == null ? null : num(r.allowance - used - ahead - bhUsed(e, y, false));
      box.className = '';
      box.innerHTML = '<div class="mini-tiles">' +
        mini('Allowance', r.allowance == null ? '–' : num(r.allowance)) + mini('Taken', num(used)) + mini('Booked', num(ahead)) +
        mini('Left', left == null ? '–' : left, left != null && left < 0 ? 'bad' : '') + mini('Asked', waiting.length) + mini('Sick days', sick) + '</div>' +
        '<p><button class="btn small" type="button" data-p="timeoff">Open in Time off</button></p>';
    }).catch(function () { var box = $('p-off'); if (box) box.textContent = 'Couldn’t load their time off.'; });
  }
  function mini(k, v, cls) { return '<div class="mini ' + (cls || '') + '"><b>' + esc(String(v)) + '</b><span>' + esc(k) + '</span></div>'; }

  // The last week and the next five, from every rota, each linking back to that rota.
  function personRota(e) {
    var day = function (n) { return addDays(today(), n); };
    var t = today();
    api('person_rota', { employee_id: e.id, from: day(-7), to: day(35) }).then(function (r) {
      var box = $('p-rota'); if (!box) return;
      var groupName = function (id) { var g = state.groups.filter(function (x) { return x.id === id; })[0]; return g ? g.name : ''; };
      var list = r.shifts || [];
      var home = rotaGroupsFor(e)[0];
      var open = home ? '<a class="btn small" href="#rota?group=' + esc(home.id) + '&month=' + t.slice(0, 7) + '">Open ' + esc(home.name) + ' rota</a>' : '';
      if (!list.length) { box.innerHTML = (home && home.rota_mode === 'none' ? esc(home.name) + ' has no shifts: it shows usual days and time off.' : 'No shifts in the last week or the next five.') + (open ? '<p>' + open + '</p>' : ''); return; }
      box.className = '';
      box.innerHTML = '<table class="grid prota"><tbody>' + list.map(function (sh) {
        var hrs = Math.max(0, (toMin(sh.end_time) - toMin(sh.start_time) - (sh.break_minutes || 0)) / 60);
        return '<tr class="' + (sh.shift_date < t ? 'past' : sh.shift_date === t ? 'now' : '') + '"><td>' + esc(niceDay(sh.shift_date)) + '</td>' +
          '<td class="mono">' + esc(sh.start_time.slice(0, 5) + '–' + sh.end_time.slice(0, 5)) + '</td><td class="mono">' + (Math.round(hrs * 100) / 100) + 'h</td>' +
          '<td><a href="#rota?group=' + esc(sh.group_id || '') + '&month=' + sh.shift_date.slice(0, 7) + '">' + esc(groupName(sh.group_id)) + '</a></td></tr>';
      }).join('') + '</tbody></table>' + (open ? '<p>' + open + '</p>' : '');
    }).catch(function () { var box = $('p-rota'); if (box) box.textContent = 'Couldn’t load the rota.'; });
  }
  function toMin(t) { var x = String(t).split(':'); return +x[0] * 60 + +x[1]; }

  /* ---------- how the company is organised (shared by Rota, Time off and My page) ---------- */
  // Shop rotas list shop-floor roles only (store manager, assistant manager, supervisor, sales assistant,
  // and floor manager, the Brick Lane equivalent of store manager). Senior and head-office roles never do.
  var SHOP_ROLE = /\b(store manager|assistant (store )?manager|floor manager|supervisor|sales assistant)\b/i;
  var NOT_SHOP = /\b(senior|head|area|regional)\b/i;
  function shopRole(p) { var t = (p && p.job_title) || ''; return SHOP_ROLE.test(t) && !NOT_SHOP.test(t); }
  function isManager(p) { return /manager|supervisor/i.test((p && p.job_title) || ''); }
  function isRetail(p) { return !!p && (p['function'] === 'Retail' || shopRole(p)); }
  function storeName(id) { var st = state.stores.filter(function (x) { return x.id === id; })[0]; return st ? st.name : ''; }
  function live(p) { return !!p && p.active !== false && p.role_status !== 'Hiring' && !!p.full_name; }
  // Who is on a rota: a team's own list in its order; a shop's shop-floor staff (managers first), plus
  // anyone added to it and minus anyone left out in Admin > Teams and rotas.
  function membersOf(g) {
    if (!g) return [];
    if (g.kind === 'team') return (g.member_ids || []).map(function (id) { return state.byId[id]; }).filter(live);
    var n = storeName(g.store_id), ex = g.exclude_ids || [];
    var list = state.employees.filter(function (p) {
      return live(p) && shopRole(p) && ex.indexOf(p.id) < 0 && (p.location === n || (p.additional_locations || []).indexOf(n) >= 0);
    }).sort(function (a, b) { return (isManager(b) - isManager(a)) || byName(a, b); });
    (g.include_ids || []).forEach(function (id) { var p = state.byId[id]; if (live(p) && list.indexOf(p) < 0 && ex.indexOf(id) < 0) list.push(p); });
    return list;
  }
  // The rotas a person is on: the teams that list them, then the shops (their home shop first).
  function rotaGroupsFor(p) {
    if (!p) return [];
    var teams = state.groups.filter(function (g) { return g.kind === 'team' && (g.member_ids || []).indexOf(p.id) >= 0; });
    var shops = state.groups.filter(function (g) { return g.kind === 'shop' && membersOf(g).indexOf(state.byId[p.id] || p) >= 0; })
      .sort(function (a, b) { return (storeName(b.store_id) === p.location) - (storeName(a.store_id) === p.location); });
    return teams.concat(shops);
  }
  // Everyone once, grouped the way the company runs: each shop, then each head-office team, then anyone else.
  function sections() {
    var placed = {}, take = function (list) { return list.filter(function (p) { if (placed[p.id]) return false; placed[p.id] = 1; return true; }); };
    var mk = function (g) { return { id: g.id, name: g.name, kind: g.kind, group: g, people: [] }; };
    var teams = state.groups.filter(function (g) { return g.kind === 'team'; }).map(function (g) { var x = mk(g); x.people = take(membersOf(g)); return x; });
    var shops = state.groups.filter(function (g) { return g.kind === 'shop'; }).map(function (g) { var x = mk(g); x.people = take(membersOf(g)); return x; });
    var out = shops.concat(teams);
    var rest = state.employees.filter(function (p) { return live(p) && !placed[p.id]; }).sort(byName);
    if (rest.length) out.push({ id: 'other', name: 'Everyone else', kind: 'other', group: null, people: rest });
    out.forEach(function (x) { x.ids = {}; x.people.forEach(function (p) { x.ids[p.id] = 1; }); });
    return out.filter(function (x) { return x.people.length; });
  }
  function sectionOf(pid, secs) { return (secs || sections()).filter(function (x) { return x.ids[pid]; })[0] || null; }

  /* ---------- holiday rules ---------- */
  var TYPES = {
    holiday: { label: 'Holiday', short: 'H' }, day_off: { label: 'Day off', short: 'D' }, unpaid: { label: 'Unpaid leave', short: 'U' },
    dependants: { label: 'Time off for dependants', short: 'Dp' }, medical: { label: 'Medical appointment', short: 'M' },
    bereavement: { label: 'Bereavement', short: 'B' }, jury: { label: 'Jury service', short: 'J' }, other: { label: 'Other leave', short: 'O' }
  };
  function typeOf(h) { return (h && h.type) || 'holiday'; }
  // Usual working days (0 = Sunday). Set per person in their profile; office staff default to Monday to Friday.
  // Shop staff have no usual days: their rota says when they work.
  function usualDays(p) {
    var w = p && state.work[p.id];
    if (w && w.usual_days && w.usual_days.length) return w.usual_days.slice();
    if (!p || shopRole(p)) return null;
    return [1, 2, 3, 4, 5];
  }
  function daysPerWeek(p) {
    var w = p && state.work[p.id];
    if (w && w.days_per_week != null) return Number(w.days_per_week);
    if (p && p.working_pattern === 'Full-time') return Number(state.policy.ft_days_per_week || 5);
    return w && w.usual_days && w.usual_days.length ? w.usual_days.length : null;
  }
  function bankHoliday(date) { return state.bh[date] || ''; }
  // Holiday days used in a year: each booking's days, split by how many of its weekdays fall in the year.
  // Only "holiday" uses the allowance; days off, unpaid and compassionate leave don't.
  function usedDays(list, y) {
    var a = y + '-01-01', b = y + '-12-31';
    return list.filter(function (h) { return typeOf(h) === 'holiday'; }).reduce(function (t, h) {
      var from = h.start_date < a ? a : h.start_date, to = h.end_date > b ? b : h.end_date;
      if (from > to) return t;
      var all = weekdays(h.start_date, h.end_date);
      return t + (all ? Number(h.days || 0) * weekdays(from, to) / all : Number(h.days || 0));
    }, 0);
  }
  // Bank holidays that come out of an office worker's allowance (only if the policy says so).
  // past=true counts those already gone, false those still to come, undefined all of them.
  function bhUsed(p, y, past) {
    if (!state.policy.office_bank_holidays || !p || shopRole(p)) return 0;
    var u = usualDays(p) || [], t = today();
    return state.bankHolidays.filter(function (b) {
      return b.date.slice(0, 4) === String(y) && u.indexOf(dow(b.date)) >= 0 && (past == null || (past ? b.date <= t : b.date > t));
    }).length;
  }
  // Days a booking takes from someone: their usual days in the range (office staff skip bank holidays,
  // when the office is shut), else weekdays, scaled for part-timers. A starting point the form lets you change.
  function autoDays(p, a, b) {
    if (!a || !b || b < a) return 0;
    var u = usualDays(p), n = 0;
    if (u) { for (var d = a; d <= b; d = addDays(d, 1)) if (u.indexOf(dow(d)) >= 0 && !bankHoliday(d)) n++; return n; }
    var wd = weekdays(a, b), dpw = daysPerWeek(p);
    return dpw && dpw < 5 ? Math.ceil(wd * dpw / 5 * 2) / 2 : wd;
  }
  function sickDays(list, y) {
    var a = y + '-01-01', b = y + '-12-31', t = today();
    return list.reduce(function (n, x) {
      var e = x.end_date || (t < b ? t : b), from = x.start_date < a ? a : x.start_date, to = e > b ? b : e;
      return n + (from > to ? 0 : weekdays(from, to));
    }, 0);
  }
  // Requests are due by the deadline day of the month before (the 10th, so rotas can be built by the 20th).
  function deadlineFor(start) {
    var y = +start.slice(0, 4), m = +start.slice(5, 7) - 1;
    if (!m) { y--; m = 12; }
    return y + '-' + pad(m) + '-' + pad(state.policy.deadline_day || 10);
  }
  function blackoutDays(a, b) {
    var f = state.policy.blackout_from, t = state.policy.blackout_to, n = 0;
    if (!f || !t) return 0;
    for (var d = a; d <= b && n < 400; d = addDays(d, 1)) { var md = d.slice(5); if (f <= t ? md >= f && md <= t : md >= f || md <= t) n++; }
    return n;
  }
  function blackoutLabel() {
    var f = state.policy.blackout_from, t = state.policy.blackout_to;
    var nice = function (md) { return +md.slice(3) + ' ' + MON[+md.slice(0, 2) - 1]; };
    return f && t ? nice(f) + ' to ' + nice(t) : '';
  }
  // What a manager should know before deciding. Warnings only: nothing here blocks a decision.
  function requestFlags(r, secs) {
    var p = state.byId[r.employee_id], pol = state.policy, out = [], t = today(), type = typeOf(r);
    if (!p) return out;
    secs = secs || sections();
    var sec = sectionOf(p.id, secs), retail = isRetail(p), y = r.start_date.slice(0, 4);
    var flag = function (lvl, text) { out.push({ lvl: lvl, text: text }); };
    var names = function (list) {
      var seen = {}, n = [];
      list.forEach(function (o) { if (!seen[o.employee_id]) { seen[o.employee_id] = 1; var q = state.byId[o.employee_id]; if (q) n.push(first(q)); } });
      return n;
    };
    if (type !== 'holiday') flag('info', TYPES[type].label + ': doesn’t come out of their allowance');
    else if (r.allowance == null) flag('info', 'No allowance set for ' + y);
    else {
      var left = num(r.allowance - r.used - bhUsed(p, +y) - Number(r.days || 0));
      flag(left < 0 ? 'bad' : 'ok', left < 0 ? days1(-left) + ' over their ' + y + ' allowance' : 'Leaves ' + days1(left) + ' of ' + num(r.allowance));
    }
    if (retail && pol.blackout_from && blackoutDays(r.start_date, r.end_date)) flag('bad', 'In the Christmas blackout (' + blackoutLabel() + ')');
    if (retail && r.requested_at && r.requested_at.slice(0, 10) > deadlineFor(r.start_date)) flag('warn', 'Asked after the deadline (' + niceDay(deadlineFor(r.start_date)) + ')');
    var others = r.others || [];
    var mates = sec ? others.filter(function (o) { return sec.ids[o.employee_id]; }) : [];
    var mateNames = names(mates);
    if (mateNames.length) {
      var full = sec.kind === 'shop' && mateNames.length >= (pol.max_off_store || 1);
      flag(full ? 'bad' : 'warn', (full ? 'Already off at ' : 'Also off in ') + sec.name + ': ' + mateNames.join(', '));
    } else if (sec) flag('ok', 'Nobody else in ' + sec.name + ' is off');
    if (retail && pol.max_off_retail) {
      var wider = names(others.filter(function (o) { return isRetail(state.byId[o.employee_id]) && !(sec && sec.ids[o.employee_id]); }));
      if (wider.length >= pol.max_off_retail) flag('warn', wider.length + ' other shop staff off then: ' + wider.slice(0, 4).join(', ') + (wider.length > 4 ? '…' : ''));
    }
    var earlier = names(mates.filter(function (o) { return o.status === 'requested' && o.requested_at && r.requested_at && o.requested_at < r.requested_at; }));
    if (earlier.length) flag('info', earlier.join(', ') + ' asked first');
    if (r.shift_days) flag('warn', 'On a rota for ' + (r.shift_days === 1 ? '1 of those days' : r.shift_days + ' of those days'));
    if (retail && isManager(p)) {
      var we = false; for (var d = r.start_date; d <= r.end_date && !we; d = addDays(d, 1)) we = dow(d) % 6 === 0;
      if (we) flag('info', 'Includes a weekend: another ' + (sec ? sec.name + ' ' : '') + 'manager must be in');
    }
    if (retail && (({ unpaid: 1, dependants: 1, medical: 1, bereavement: 1, other: 1 })[type] || /\b(store manager|assistant (store )?manager)\b/i.test(p.job_title || '')))
      flag('info', 'Senior Store Manager decides this one');
    if (r.status === 'requested' && r.requested_at) {
      var waited = daysBetween(r.requested_at.slice(0, 10), t);
      if (waited > (pol.decide_within_days || 7)) flag('warn', 'Waiting ' + waited + ' days (reply within ' + (pol.decide_within_days || 7) + ')');
    }
    return out;
  }

  function dialog(html, onReady) {
    var d = document.createElement('dialog'); d.className = 'dlg'; d.innerHTML = html;
    document.body.appendChild(d);
    d.addEventListener('close', function () { d.remove(); });
    d.addEventListener('click', function (e) { if (e.target === d) d.close(); });
    d.showModal(); if (onReady) onReady(d);
    return d;
  }

  // One waiting request with the checks a manager needs and Approve / Decline buttons (data-decide="<id>:1" or ":0").
  // r comes from the server with allowance, used, shift_days and others (who else is off).
  function requestHtml(r, secs) {
    var p = state.byId[r.employee_id], type = typeOf(r);
    var flags = requestFlags(r, secs);
    var order = { bad: 0, warn: 1, info: 2, ok: 3 };
    flags.sort(function (a, b) { return order[a.lvl] - order[b.lvl]; });
    return '<div class="req" data-req="' + esc(r.id) + '">' + avatar(p) +
      '<div class="req-main"><div><b>' + (p ? personLink(p) : 'Someone') + '</b>' + (p && p.location ? ' <span class="muted small">' + esc(p.job_title ? p.job_title + ', ' + p.location : p.location) + '</span>' : '') + '</div>' +
      '<div><span class="muted">' + (type === 'holiday' ? 'Holiday' : esc(TYPES[type].label)) + '</span> <b>' + esc(niceRange(r.start_date, r.end_date)) + '</b> <span class="chip">' + esc(days1(r.days)) + '</span>' +
      (r.requested_at ? ' <span class="muted small">asked ' + esc(ago(r.requested_at)) + '</span>' : '') + '</div>' +
      (r.note ? '<div class="req-note">“' + esc(r.note) + '”</div>' : '') +
      '<ul class="flags">' + flags.map(function (f) { return '<li class="' + f.lvl + '">' + esc(f.text) + '</li>'; }).join('') + '</ul></div>' +
      '<div class="req-acts"><button class="btn small" type="button" data-decide="' + esc(r.id) + ':0">Decline</button>' +
      '<button class="btn small primary" type="button" data-decide="' + esc(r.id) + ':1">Approve</button></div></div>';
  }
  // Wires Approve / Decline inside el; then(holiday, approved) runs after each decision. Declining asks for
  // the reason, which the person sees on their page (the manual says always give the real reason).
  function onDecide(el, then) {
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-decide]'); if (!b) return;
      var x = b.getAttribute('data-decide').split(':'), ok = x[1] === '1';
      if (ok) { decide(x[0], true, null, b, then); return; }
      dialog('<form method="dialog" class="formgrid"><h2>Decline this request</h2>' +
        '<p class="muted small">They’ll see this on their page. Give the real reason, for example that someone else at the shop is already off.</p>' +
        '<label>Reason<textarea name="why" rows="3" maxlength="300" required></textarea></label>' +
        '<div class="actions"><button class="btn" value="close" formnovalidate>Cancel</button><button class="btn primary" type="submit">Decline</button></div></form>', function (d) {
        var f = d.querySelector('form'); f.why.focus();
        f.addEventListener('submit', function (ev) {
          if (ev.submitter && ev.submitter.value === 'close') return;
          ev.preventDefault();
          var why = f.why.value.trim(); if (!why) return;
          d.close(); decide(x[0], false, why, b, then);
        });
      });
    });
  }
  function decide(id, ok, note, b, then) {
    var btns = b.parentNode.querySelectorAll('button');
    Array.prototype.forEach.call(btns, function (z) { z.disabled = true; });
    api('holiday_decide', { id: id, approve: ok, note: note }).then(function (r) {
      toast(ok ? 'Approved' : 'Declined'); bumpPending(-1);
      then(r.holiday, ok);
    }).catch(function (err) {
      Array.prototype.forEach.call(btns, function (z) { z.disabled = false; });
      toast(err.message);
    });
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('#panel a[href^="#"]');
    if (a && !closePanel()) { e.preventDefault(); return; }
    var b = e.target.closest && e.target.closest('[data-person]');
    if (b) { e.preventDefault(); showPerson(b.getAttribute('data-person')); }
  });

  /* ---------- extra code loaded when first needed ---------- */
  var scripts = {};
  function need(src) {
    if (!scripts[src]) scripts[src] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src; s.defer = true;
      s.onload = resolve;
      s.onerror = function () { delete scripts[src]; reject(new Error('Couldn’t load that. Check your connection.')); };
      document.head.appendChild(s);
    });
    return scripts[src];
  }
  // form('holiday' | 'sick' | 'allowance' | 'person', data, done): the shared forms in /js/forms.js
  function form(kind, data, done) {
    need('/js/forms.js').then(function () { window.Y2K.forms[kind](data || {}, done || function () {}); })
      .catch(function (e) { toast(e.message); });
  }
  var listeners = {};
  function on(evt, fn) { (listeners[evt] = listeners[evt] || []).push(fn); }
  function emit(evt) { (listeners[evt] || []).forEach(function (fn) { try { fn(); } catch (e) { /* a tab that isn't showing */ } }); }

  function setWorkOne(id, w) { if (w) state.work[id] = Object.assign({ employee_id: id }, w); else delete state.work[id]; }
  function setPending(n) { state.pending = Math.max(0, n || 0); paintBadge(); }
  function bumpPending(d) { setPending(state.pending + d); }

  /* ---------- tabs ---------- */
  var activeTab = '';
  function paintTabs(active) {
    if (active) activeTab = active;
    $('tabs').innerHTML = TABS.map(function (t) {
      var badge = t.id === 'holiday' && state.pending ? ' <span class="badge" title="Requests waiting">' + state.pending + '</span>' : '';
      return '<button class="tab" type="button" data-tab="' + t.id + '"' + (t.id === activeTab ? ' aria-current="page"' : '') + '>' + esc(t.label) + badge + '</button>';
    }).join('');
  }
  function paintBadge() { if (!$('app').hidden) paintTabs(); }
  $('tabs').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tab]'); if (b) location.hash = b.getAttribute('data-tab');
  });

  function loadTab(id) {
    if (window.Y2K.tabs[id]) return Promise.resolve(window.Y2K.tabs[id]);
    return need('/js/tabs/' + id + '.js').then(function () { return window.Y2K.tabs[id]; });
  }

  // #tab?key=value&... : the part after ? is the tab's own (which rota, which view, which person).
  function hashQuery() {
    return (location.hash.split('?')[1] || '').split('&').reduce(function (o, kv) {
      var x = kv.split('='); if (x[0]) o[decodeURIComponent(x[0])] = decodeURIComponent(x[1] || ''); return o;
    }, {});
  }
  var lastRoute = '', lastHash = '';
  function route() {
    if ($('app').hidden) return;
    var id = (location.hash || '#me').slice(1).split('?')[0];
    var tab = TABS.filter(function (t) { return t.id === id; })[0] || TABS[0];
    // a tab can update its own query part without being drawn again
    if (window.Y2K.quiet && window.Y2K.quiet === location.hash) { window.Y2K.quiet = ''; lastHash = location.hash; return; }
    // a tab with unsaved changes can keep you on it
    if (lastRoute && window.Y2K.leaving && !window.Y2K.leaving()) { window.Y2K.quiet = lastHash; location.hash = lastHash; return; }
    window.Y2K.leaving = null;
    lastRoute = tab.id; lastHash = location.hash;
    paintTabs(tab.id);
    document.body.setAttribute('data-tab', tab.id);   // lets wide tabs (rota, people, time off) use more of the screen
    var view = $('view');
    view.innerHTML = '<div class="loading">Loading…</div>';
    loadTab(tab.id).then(function (mod) { if (mod && lastRoute === tab.id) mod.render(view, window.Y2K); })
      .catch(function (err) { view.innerHTML = '<p class="err">' + esc(err.message) + '</p>'; });
  }
  window.addEventListener('hashchange', route);

  function start() {
    $('gate').hidden = true; $('app').hidden = false;
    $('view').innerHTML = '<div class="loading">Loading…</div>';
    api('bootstrap').then(function (r) {
      state.employees = r.employees || [];
      state.byId = {}; state.employees.forEach(function (p) { state.byId[p.id] = p; });
      state.stores = r.stores || [];
      state.groups = r.groups || [];
      state.me_id = r.me_id || null;
      state.policy = r.policy || {};
      setBankHolidays(r.bank_holidays || []);
      state.work = {}; (r.work || []).forEach(function (w) { state.work[w.employee_id] = w; });
      state.pending = r.pending_count || 0;
      lastRoute = '';
      route();
    }).catch(function (err) {
      if (err.status !== 401) $('view').innerHTML = '<p class="err">' + esc(err.message) + '</p>';
    });
  }

  function setBankHolidays(list) {
    state.bankHolidays = list.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    state.bh = {}; state.bankHolidays.forEach(function (b) { state.bh[b.date] = b.name; });
  }

  window.Y2K = {
    tabs: {}, quiet: '', leaving: null,
    api: api, esc: esc, toast: toast, name: name, first: first, byName: byName, avatar: avatar, fmtDate: fmtDate, personLink: personLink,
    showPerson: showPerson, newPerson: newPerson, closePanel: closePanel, setPanelDirty: function (v) { panelDirty = !!v; },
    state: function () { return state; }, hashQuery: hashQuery, need: need, form: form, on: on, emit: emit, mergeEmployee: mergeEmployee,
    shopRole: shopRole, isRetail: isRetail, isManager: isManager, live: live, membersOf: membersOf, rotaGroupsFor: rotaGroupsFor,
    sections: sections, sectionOf: sectionOf, storeName: storeName,
    TYPES: TYPES, typeOf: typeOf, usualDays: usualDays, daysPerWeek: daysPerWeek, bankHoliday: bankHoliday, usedDays: usedDays,
    bhUsed: bhUsed, autoDays: autoDays, sickDays: sickDays, deadlineFor: deadlineFor, blackoutDays: blackoutDays, blackoutLabel: blackoutLabel, requestFlags: requestFlags,
    pad: pad, d0: d0, iso: isoUTC, addDays: addDays, today: today, dow: dow, weekdays: weekdays, daysBetween: daysBetween,
    niceDay: niceDay, niceRange: niceRange, days1: days1, num: num, ago: ago, MONTHS: MONTHS, MON: MON, DAY3: DAY3,
    dialog: dialog, requestHtml: requestHtml, onDecide: onDecide, historyHtml: historyHtml,
    setStores: function (s) { state.stores = s; },
    setGroups: function (g) { state.groups = g.filter(function (x) { return x.active !== false; }); emit('groups'); },
    setPolicy: function (p) { state.policy = p; },
    setBankHolidays: setBankHolidays,
    setWork: function (list) { state.work = {}; list.forEach(function (w) { state.work[w.employee_id] = w; }); },
    setWorkOne: setWorkOne, setPending: setPending, bumpPending: bumpPending
  };

  if (token()) start();
  else api('status').then(function (s) { showGate(s.lock_set ? 'unlock' : 'setup'); })
    .catch(function () { showGate('unlock'); });
})();
