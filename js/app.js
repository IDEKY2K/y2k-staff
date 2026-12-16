/* Y2K Staff app shell.
 * Plain JS, no build step. Each tab's code lives in /js/tabs/<name>.js and is loaded only when
 * the tab is first opened, so the first screen stays small. Forms (profile editing, time off) live in
 * /js/forms.js and the company calendar in /js/overview.js, both loaded the first time they're needed.
 * Data is held in memory only. The browser keeps the sign-in token, a few view settings (which view,
 * columns and zoom you last used) and, on a phone with no signal, clock-ins waiting to send. Signing out
 * clears the token.
 * Everyone signs in with their email and password; Sameer can also use the admin passcode, and "view as"
 * anyone (read only) to see exactly what they'd see. What shows depends on the level the server returns:
 * staff (themselves), manager (their team), HR (everyone) and admin (everything). The server checks
 * every action again, so hiding a button here is only for tidiness. */
(function () {
  'use strict';

  var API = 'https://xotyvlaeuyujoqrtdxiy.supabase.co/functions/v1/staff-app-v2';

  // Demo mode (?demo=1, kept for this browser tab): the same app on a made-up company. The server code runs
  // inside this tab (demo/demo-api.js), so nothing reaches the real database, and everything it keeps on
  // this device (sign-in, view as, clock-ins waiting to send) is stored under separate "demo." names.
  var DEMO = (function () {
    try {
      if (/[?&]demo=1\b/.test(location.search)) sessionStorage.setItem('staff.demo', '1');
      if (/[?&]demo=0\b/.test(location.search)) sessionStorage.removeItem('staff.demo');
      return sessionStorage.getItem('staff.demo') === '1';
    } catch (e) { return false; }
  })();
  var KEY = function (k) { return DEMO ? 'demo.' + k : k; };
  var demoLoad = null;
  function demo() {
    if (!demoLoad) demoLoad = new Promise(function (resolve, reject) {
      var sc = document.createElement('script'); sc.type = 'module'; sc.src = '/demo/demo-api.js';
      sc.onload = function () { window.Y2K_DEMO.ready.then(function () { resolve(window.Y2K_DEMO); }, reject); };
      sc.onerror = function () { demoLoad = null; reject(new Error('The demo didn’t load. Try again.')); };
      document.head.appendChild(sc);
    });
    return demoLoad;
  }
  function send(url, init) { return DEMO ? demo().then(function (d) { return d.fetch(url, init); }) : fetch(url, init); }

  var TOKEN_KEY = KEY('staff.token');

  // Who sees which tab: min = lowest level (0 staff, 1 manager, 2 HR, 3 admin), max = highest,
  // self = only with a directory record of their own, pay = only with pay access.
  var TABS = [
    { id: 'today', label: 'Today', min: 2 },
    { id: 'team', label: 'My team', min: 1, max: 1, phone: 'My team' },
    { id: 'me', label: 'My page', self: true, phone: 'Me' },
    { id: 'clock', label: 'Clock in', self: true },
    { id: 'people', label: 'People' },
    { id: 'rota', label: 'Rota' },
    { id: 'holiday', label: 'Time off' },
    { id: 'timesheets', label: 'Timesheets', min: 1 },
    { id: 'payroll', label: 'Payroll', min: 2 },
    { id: 'pay', label: 'Pay', pay: true },
    { id: 'admin', label: 'Admin', min: 3 }
  ];
  // The phone's bottom menu for each level; any other tabs go under More.
  var PHONE = [['me', 'rota', 'clock', 'holiday', 'people'], ['me', 'team', 'rota', 'clock', 'holiday'], ['today', 'me', 'rota', 'holiday'], ['today', 'me', 'rota', 'holiday', 'people']];
  var FILES = { team: 'today', pay: 'payroll' };    // tabs that share a file
  var RANK = { staff: 0, manager: 1, hr: 2, admin: 3 };
  var OPEN = ['status', 'setup', 'unlock', 'signin', 'invite_get', 'invite_accept'];   // no sign-in needed

  var $ = function (id) { return document.getElementById(id); };
  var state = blank({});
  function blank(loaded) {
    return { employees: [], byId: {}, stores: [], storesAll: [], groups: [], me_id: null, loaded: loaded, policy: {}, bh: {}, bankHolidays: [], work: {}, pending: 0, me: null, unread: 0, settings: null, presets: null };
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function token() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function setToken(t) { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch (e) {} }

  // Sameer looking as someone else: { id, level } (read only), kept for this browser tab only.
  var viewAs = null;
  try { viewAs = JSON.parse(sessionStorage.getItem(KEY('staff.viewas')) || 'null'); } catch (e) { viewAs = null; }
  function setViewAs(v) {
    viewAs = v && v.id ? { id: v.id, level: v.level || '' } : null;
    try { if (viewAs) sessionStorage.setItem(KEY('staff.viewas'), JSON.stringify(viewAs)); else sessionStorage.removeItem(KEY('staff.viewas')); } catch (e) { /* private mode */ }
  }

  /* ---------- the last copy, kept on this device ----------
   * What the server last sent for a screen (the start-up call, a rota) is kept in this browser so the screen can
   * show at once and refresh behind. Only for the person signed in on this device: kept under their sign-in, read
   * for at most 12 hours, a dozen entries and about 2 MB at most, and wiped on sign-out or when the sign-in is no longer good.
   * Never used in demo mode (its "server" is already in the tab). */
  var CACHE = 'staff.cache.', CACHE_MS = 12 * 3600e3;
  function cacheName(action, data) { return action + ':' + JSON.stringify(data || {}); }
  function cacheKey(name) { var t = token(); return t ? CACHE + t.slice(-10) + (viewAs ? '.' + viewAs.id + '.' + (viewAs.level || '') : '') + '.' + name : ''; }
  function cacheIndex() { try { return JSON.parse(localStorage.getItem(CACHE + 'index') || '[]'); } catch (e) { return []; } }
  function cacheGet(name) {
    if (DEMO) return null;
    try {
      var k = cacheKey(name), x = k && JSON.parse(localStorage.getItem(k) || 'null');
      return x && Date.now() - x.t < CACHE_MS ? x.v : null;
    } catch (e) { return null; }
  }
  function cacheSet(name, v) {
    if (DEMO) return;
    try {
      var k = cacheKey(name); if (!k) return;
      var idx = cacheIndex().filter(function (e) { return e[0] !== k; }), now = Date.now(), text = JSON.stringify({ t: now, v: v });
      if (text.length > 600000) { localStorage.removeItem(k); localStorage.setItem(CACHE + 'index', JSON.stringify(idx)); return; }
      idx.push([k, now, text.length]);
      // out with anything too old to be read, then the oldest until it's a dozen and about 2 MB at most
      var size = function () { return idx.reduce(function (n, e) { return n + (e[2] || 0); }, 0); };
      while (idx.length > 1 && (idx.length > 12 || size() > 2e6 || now - idx[0][1] > CACHE_MS)) localStorage.removeItem(idx.shift()[0]);
      localStorage.setItem(k, text);
      localStorage.setItem(CACHE + 'index', JSON.stringify(idx));
    } catch (e) { cacheClear(); }   // storage full or switched off: carry on without
  }
  function cacheClear() {
    try {
      Object.keys(localStorage).forEach(function (k) { if (k.indexOf(CACHE) === 0) localStorage.removeItem(k); });
    } catch (e) { /* private mode */ }
  }
  // Show the kept copy at once (fresh = false), then the server's (fresh = true; same = it's what was shown).
  function swr(action, data, onData, onError) {
    var name = cacheName(action, data), kept = cacheGet(name), was = kept == null ? null : JSON.stringify(kept);
    if (kept != null) onData(kept, false, false);
    return api(action, data).then(function (r) {
      cacheSet(name, r);
      onData(r, true, was != null && was === JSON.stringify(r));
    }, function (e) { if (onError) onError(e, kept != null); });
  }
  // A call sent ahead of the screen that will ask for it (the rota named in the address, while the app starts)
  var ahead = {};
  function prefetch(action, data) {
    var k = cacheName(action, data), pr = ahead[k] = api(action, data);
    pr.catch(function () {});
    setTimeout(function () { if (ahead[k] === pr) delete ahead[k]; }, 10000);
  }

  function api(action, data) {
    var early = ahead[cacheName(action, data)];
    if (early) { delete ahead[cacheName(action, data)]; return early; }
    var body = Object.assign({ action: action }, data || {});
    if (viewAs && OPEN.indexOf(action) < 0 && action !== 'lock') { body.view_as = viewAs.id; if (viewAs.level) body.view_level = viewAs.level; }
    var headers = { 'Content-Type': 'application/json' };
    var t = token();
    if (t && OPEN.indexOf(action) < 0) headers.Authorization = 'Bearer ' + t;
    return send(API, { method: 'POST', headers: headers, body: JSON.stringify(body) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (r.status === 401 && OPEN.indexOf(action) < 0) { lockNow(true); }
          if (!r.ok) { var e = new Error(j.error || 'Something went wrong. Try again.'); e.status = r.status; throw e; }
          return j;
        });
      });
  }

  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.hidden = true; }, 2600);
  }

  /* ---------- signing in ---------- */
  var mode = 'signin', inviteCode = '';
  function showForm(which) {
    $('app').hidden = true; $('gate').hidden = false;
    $('signin-form').hidden = which !== 'signin';
    $('invite-form').hidden = which !== 'invite';
    $('gate-form').hidden = which !== 'unlock' && which !== 'setup';
    if ($('demo-pick')) $('demo-pick').hidden = which !== 'demo';
  }
  function showSignin() {
    mode = 'signin'; showForm('signin'); $('si-err').textContent = '';
    setTimeout(function () { ($('si-email').value ? $('si-pass') : $('si-email')).focus(); }, 0);
  }
  $('si-show').addEventListener('click', function () {
    var p = $('si-pass'), show = p.type === 'password';
    p.type = show ? 'text' : 'password'; this.textContent = show ? 'Hide' : 'Show';
  });
  $('signin-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = $('si-btn'); $('si-err').textContent = ''; btn.disabled = true;
    setViewAs(null);
    api('signin', { email: $('si-email').value, password: $('si-pass').value, keep: $('si-keep').checked }).then(function (r) {
      setToken(r.token); $('si-pass').value = ''; start();
    }).catch(function (err) { $('si-err').textContent = err.message; }).then(function () { btn.disabled = false; });
  });
  $('to-passcode').addEventListener('click', function () {
    api('status').then(function (st) { showGate(st.lock_set ? 'unlock' : 'setup'); }).catch(function () { showGate('unlock'); });
  });
  $('to-signin').addEventListener('click', showSignin);

  // A link from an admin (#invite=<code>): set a password, then straight in. Links work once, for 7 days.
  function invRules() {
    var p = $('inv-pass').value, p2 = $('inv-pass2').value;
    var r = { len: p.length >= 10, mix: /[A-Za-z]/.test(p) && /[0-9]/.test(p), match: !!p && p === p2 };
    Array.prototype.forEach.call(document.querySelectorAll('#inv-rules li'), function (li) { li.classList.toggle('ok', !!r[li.getAttribute('data-rule')]); });
    return r.len && r.mix && r.match;
  }
  function showInvite(code) {
    inviteCode = code; mode = 'invite'; showForm('invite');
    $('inv-err').textContent = ''; $('inv-help').textContent = 'Checking your link…'; $('inv-btn').disabled = true;
    api('invite_get', { code: code }).then(function (r) {
      var reset = r.kind === 'reset';
      $('inv-title').textContent = reset ? 'Choose a new password' : 'Welcome' + (r.name ? ', ' + r.name : '');
      $('inv-help').textContent = reset ? 'Choose a new password for ' + r.email + '.' : 'Choose a password. From now on you sign in with ' + r.email + ' and this password.';
      $('inv-email').value = r.email;
      $('inv-btn').disabled = false; $('inv-pass').focus();
    }).catch(function (err) { $('inv-help').textContent = ''; $('inv-err').textContent = err.message; });
  }
  $('inv-pass').addEventListener('input', invRules);
  $('inv-pass2').addEventListener('input', invRules);
  $('invite-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!invRules()) { $('inv-err').textContent = 'The password doesn’t meet every rule yet.'; return; }
    var btn = $('inv-btn'); btn.disabled = true; $('inv-err').textContent = '';
    setViewAs(null);
    api('invite_accept', { code: inviteCode, password: $('inv-pass').value, keep: $('inv-keep').checked }).then(function (r) {
      setToken(r.token); $('inv-pass').value = ''; $('inv-pass2').value = ''; inviteCode = '';
      history.replaceState(null, '', location.pathname + '#me');
      start();
    }).catch(function (err) { $('inv-err').textContent = err.message; btn.disabled = false; });
  });

  // The admin passcode: one-time setup, or unlock.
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
    mode = m; showForm(m);
    var setup = m === 'setup';
    $('gate-title').textContent = setup ? 'Set your passcode' : 'Admin passcode';
    $('gate-help').textContent = setup
      ? 'This is a one-time step. Confirm it is you with your current directory passcode, then choose a new passcode for this site. Only you will have it.'
      : 'For Sameer. Everyone else signs in with their email.';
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
    cacheClear();
    setToken(''); setViewAs(null);
    state = blank(state.loaded);
    clearPhotos();
    $('view').innerHTML = ''; closePanel(true);
    if (had && !silent) api('lock').catch(function () {});
    if (DEMO) showDemo(); else showSignin();
  }
  $('lock-btn').addEventListener('click', function () {
    // Send the sign-out while the token is still set, then clear everything.
    var t = token();
    if (t) send(API, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: '{"action":"lock"}' }).catch(function () {});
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
  function since(ts) {
    var m = Math.round((Date.now() - Date.parse(ts)) / 60000);
    return m < 1 ? 'just now' : m < 60 ? m + ' min' : m < 1440 ? Math.round(m / 60) + ' hr' : ago(ts);
  }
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
  /* ---------- photos kept on this device ----------
   * The server hands out photo links that change every time the app opens, so the browser can't reuse
   * yesterday's download and fetched every face again (about 1.7 MB) on each visit. Instead each photo is
   * kept in this browser's Cache Storage under its file name, which changes whenever a new photo is
   * uploaded, and shown from there. Signing out clears them. */
  var PHOTOS = 'staff-photos-v1', photoMem = {}, photoFill = null;
  function photoKey(path) { return location.origin + '/__photo/' + encodeURIComponent(path); }
  function photoSrc(p) { return (p.photo_path && photoMem[p.photo_path]) || p.photo_url; }
  // Before the first paint: load the photos this device already has (gives up waiting after 400 ms).
  function warmPhotos(list) {
    if (DEMO || !window.caches) return Promise.resolve();
    var want = {};
    list.forEach(function (p) { if (p.photo_path) want[photoKey(p.photo_path)] = p.photo_path; });
    var job = caches.open(PHOTOS).then(function (c) {
      return c.keys().then(function (keys) {
        return Promise.all(keys.map(function (req) {
          var path = want[req.url];
          if (!path) return c.delete(req);                        // replaced or removed photo
          if (photoMem[path]) return null;
          return c.match(req).then(function (r) { return r && r.blob(); }).then(function (b) { if (b && b.size) photoMem[path] = URL.createObjectURL(b); });
        }));
      });
    }).catch(function () { /* private mode or storage full: just use the links */ });
    return Promise.race([job, new Promise(function (r) { setTimeout(r, 400); })]);
  }
  // After the page is up: save any photo this device doesn't have yet, four at a time, when the browser is idle.
  function fillPhotos() {
    if (DEMO || !window.caches || photoFill) return;
    var todo = state.employees.filter(function (p) { return p.photo_path && p.photo_url && !photoMem[p.photo_path]; });
    if (!todo.length) return;
    var idle = window.requestIdleCallback || function (f) { return setTimeout(f, 1500); };
    photoFill = new Promise(function (done) {
      idle(function () {
        caches.open(PHOTOS).then(function (c) {
          function next() {
            var p = todo.shift(); if (!p) return Promise.resolve();
            return fetch(p.photo_url, { mode: 'cors', credentials: 'omit', cache: 'force-cache' }).then(function (r) {
              if (!r.ok) return null;
              return r.blob().then(function (b) {
                if (!b.size) return null;
                photoMem[p.photo_path] = URL.createObjectURL(b);
                return c.put(photoKey(p.photo_path), new Response(b, { headers: { 'Content-Type': b.type || 'image/jpeg' } }));
              });
            }).catch(function () { /* try again next visit */ }).then(next);
          }
          return Promise.all([next(), next(), next(), next()]);
        }).catch(function () {}).then(function () { photoFill = null; done(); });
      });
    });
  }
  function clearPhotos() {
    Object.keys(photoMem).forEach(function (k) { URL.revokeObjectURL(photoMem[k]); });
    photoMem = {};
    if (window.caches) caches.delete(PHOTOS).catch(function () {});
  }
  function avatar(p, big) {
    var cls = 'av' + (big ? ' lg' : '');
    if (p && p.photo_url) return '<span class="' + cls + '"><img src="' + esc(photoSrc(p)) + '" alt="" loading="lazy" decoding="async"></span>';
    var c = p && p.role_status !== 'Hiring' && p.location ? placeColour(p.location) : '';
    return '<span class="' + cls + (c ? ' tint' : '') + '" aria-hidden="true"' + (c ? ' style="--pc:' + esc(c) + '"' : '') + '>' + esc(p && p.role_status === 'Hiring' ? '?' : initials(p)) + '</span>';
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
    var p = state.byId[id], y = +today().slice(0, 4);
    // Show who it is straight away from the list we already have, and ask for the profile, their time off
    // and their rota all at once (one wait instead of two).
    openPanel(p ? '<div class="head">' + avatar(p, true) + '<div><h2>' + esc(name(p) || 'Vacant role') + '</h2><div class="muted">' +
      esc([p.job_title, p.location].filter(Boolean).join(' · ')) + '</div></div></div><div class="loading">Loading…</div>' : '<div class="loading">Loading…</div>');
    var early = rank() >= 1 || id === state.me_id;
    panelPre = early ? { id: id, off: offCall(id, y), rota: rotaCall(id) } : null;
    if (panelPre) { panelPre.off.catch(function () {}); panelPre.rota.catch(function () {}); }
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
  var panelPre = null;
  function offCall(id, y) { return api('me_get', { employee_id: id, year: y, from: today(), to: today() }); }
  function rotaCall(id) { return api('person_rota', { employee_id: id, from: addDays(today(), -7), to: addDays(today(), 35) }); }
  // the early request if it's for this person, otherwise a fresh one (after an edit, say)
  function pre(kind, id, make) {
    if (panelPre && panelPre.id === id && panelPre[kind]) { var x = panelPre[kind]; panelPre[kind] = null; return x; }
    return make();
  }
  function paintPerson() {
    var e = panelData.employee, y = +today().slice(0, 4);
    var access = panelData.access || 'full', canEdit = rank() >= 2 && !viewAs, team = access !== 'public';
    var managers = (e.line_manager_ids || []).map(function (m) { return state.byId[m]; }).filter(Boolean);
    var reports = state.employees.filter(function (x) { return x.active !== false && (x.line_manager_ids || []).indexOf(e.id) >= 0; }).sort(byName);
    var status = e.active === false ? 'Leaver' : e.role_status === 'Hiring' ? 'Vacant role' : e.old_profile ? 'Old profile' : '';
    var bday = e.birthday_day && e.birthday_month ? e.birthday_day + ' ' + MONTHS[e.birthday_month - 1] : '';
    var usual = usualDays(e), dpw = daysPerWeek(e), ws = state.work[e.id];
    var fullShown = e.full_name && name(e) !== e.full_name;
    var phone = e.personal_mobile ? String(e.personal_mobile).replace(/[^+\d]/g, '') : '';
    function sect(title, rows) { var b = kv(rows); return b.indexOf('<dl') === 0 ? '<section class="sect"><h3>' + title + '</h3>' + b + '</section>' : ''; }
    var quick = (e.work_email ? '<a class="btn small quick" href="mailto:' + esc(e.work_email) + '">Email</a>' : '') + (phone ? '<a class="btn small quick" href="tel:' + esc(phone) + '">Call</a>' : '');
    openPanel(
      '<div class="head">' + avatar(e, true) + '<div><h2>' + esc(name(e) || 'Vacant role') + (e.pronouns ? ' <span class="pro">' + esc(e.pronouns) + '</span>' : '') + '</h2>' +
      (fullShown ? '<div class="muted small">' + esc(e.full_name) + '</div>' : '') +
      '<div class="muted">' + esc([e.job_title, e.location].filter(Boolean).join(' · ')) + '</div>' +
      (status ? '<span class="chip warn">' + esc(status) + '</span>' : '') + '</div></div>' +
      (canEdit ? '<div class="panel-acts">' + quick + '<button class="btn small primary" type="button" data-p="edit">Edit profile</button>' +
        (e.active === false ? '<button class="btn small" type="button" data-p="restore">Restore</button>'
          : e.role_status !== 'Hiring' ? '<button class="btn small ghost" type="button" data-p="leaver">Mark as leaver</button>' : '') + '</div>'
        : e.id === state.me_id && !viewAs ? '<div class="panel-acts">' + quick + '<a class="btn small" href="#me?edit=1">Change my details</a></div>' : quick ? '<div class="panel-acts">' + quick + '</div>' : '') +
      sect('Role', [
        ['Employee ID', esc(e.employee_id)],
        ['Function', esc([e['function'], e.sub_function].filter(Boolean).join(' / '))],
        ['Store', esc(e.location)],
        ['Also works at', esc((e.additional_locations || []).join(', '))],
        ['Line manager' + (managers.length > 1 ? 's' : ''), managers.map(personLink).join(', ')],
        ['Their team (' + reports.length + ')', reports.map(personLink).join(', ')]
      ]) +
      (!team ? '' : sect('Employment', [
        ['Start date', esc(fmtDate(e.start_date))],
        ['Contract', esc(e.employment_type)],
        ['Pattern', esc([e.working_pattern, dpw ? num(dpw) + ' days a week' : ''].filter(Boolean).join(', '))],
        ['Usual days', usual ? esc(usual.map(function (d) { return DAY3[d]; }).join(', ')) + (ws && ws.usual_days ? '' : ' <span class="muted small">(assumed)</span>') : ''],
        ['Probation ends', esc(fmtDate(e.probation_end_date))],
        ['Last role change', esc(fmtDate(e.last_role_change_date))],
        ['Skills', esc((e.skills || []).join(', '))]
      ])) +
      sect('Contact', [
        ['Work email', e.work_email ? '<a href="mailto:' + esc(e.work_email) + '">' + esc(e.work_email) + '</a>' : ''],
        ['Personal mobile', e.personal_mobile ? '<a href="tel:' + esc(String(e.personal_mobile).replace(/[^+\d]/g, '')) + '">' + esc(e.personal_mobile) + '</a>' : ''],
        ['Personal email', esc(e.personal_email)],
        ['Birthday', esc(bday)],
        ['Emergency contact', esc([e.emergency_contact_name, e.emergency_contact_relationship ? '(' + e.emergency_contact_relationship + ')' : '', e.emergency_contact_number].filter(Boolean).join(' '))]
      ]) +
      (access !== 'full' ? '' : sect('Documents', [
        ['Folder', urlLink(e.documents_folder_url, 'Open folder')],
        ['New starter checklist', urlLink(e.new_starter_checklist_url, 'Open')],
        ['Signed contract', urlLink(e.signed_contract_url, 'Open')],
        ['Right to work', urlLink(e.right_to_work_url, 'Open')]
      ])) +
      (!team ? '' : '<section class="sect"><h3>Time off in ' + y + '</h3><div id="p-off" class="muted">Loading…</div></section>' +
        '<section class="sect"><h3>Rota</h3><div id="p-rota" class="muted">Loading…</div></section>') +
      (access !== 'full' ? '' : '<section class="sect"><h3>Change history</h3>' + historyHtml(panelData.history) + '</section>')
    );
    if (team) { personRota(e); personOff(e, y); }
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
    pre('off', e.id, function () { return offCall(e.id, y); }).then(function (r) {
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
        (rank() >= 1 ? '<p><button class="btn small" type="button" data-p="timeoff">Open in Time off</button></p>' : '');
    }).catch(function () { var box = $('p-off'); if (box) box.textContent = 'Couldn’t load their time off.'; });
  }
  function mini(k, v, cls) { return '<div class="mini ' + (cls || '') + '"><b>' + esc(String(v)) + '</b><span>' + esc(k) + '</span></div>'; }

  // The last week and the next five, from every rota, each linking back to that rota.
  function personRota(e) {
    var t = today();
    pre('rota', e.id, function () { return rotaCall(e.id); }).then(function (r) {
      var box = $('p-rota'); if (!box) return;
      var groupName = function (id) { var g = state.groups.filter(function (x) { return x.id === id; })[0]; return g ? g.name : ''; };
      var list = r.shifts || [];
      var home = rotaGroupsFor(e)[0];
      var open = home ? '<a class="btn small" href="#rota?group=' + esc(home.id) + '&month=' + t.slice(0, 7) + '">Open ' + esc(home.name) + ' rota</a>' : '';
      if (!list.length) { box.innerHTML = (home && home.rota_mode !== 'shifts' ? (hoursOf(e.id) == null ? 'Their set hours aren’t in yet: set them on the ' + esc(home.name) + ' rota.' : esc(home.name) + ': nothing planned in the last week or the next five.') : 'No shifts in the last week or the next five.') + (open ? '<p>' + open + '</p>' : ''); return; }
      box.className = '';
      box.innerHTML = '<table class="grid prota"><tbody>' + list.map(function (sh) {
        var hrs = Math.max(0, (toMin(sh.end_time) - toMin(sh.start_time) - (sh.break_minutes || 0)) / 60);
        return '<tr class="' + (sh.shift_date < t ? 'past' : sh.shift_date === t ? 'now' : '') + '"><td>' + esc(niceDay(sh.shift_date)) + '</td>' +
          '<td class="mono">' + esc(shiftTime(sh.start_time, sh.end_time)) + '</td><td class="mono">' + (Math.round(hrs * 100) / 100) + 'h</td>' +
          '<td><a href="#rota?group=' + esc(sh.group_id || '') + '&month=' + sh.shift_date.slice(0, 7) + '">' + esc(groupName(sh.group_id)) + '</a></td></tr>';
      }).join('') + '</tbody></table>' + (open ? '<p>' + open + '</p>' : '');
    }).catch(function () { var box = $('p-rota'); if (box) box.textContent = 'Couldn’t load the rota.'; });
  }
  function toMin(t) { var x = String(t).split(':'); return +x[0] * 60 + +x[1]; }

  /* ---------- how the company is organised (shared by Rota, Time off and My page) ----------
   * The rules come from Admin (Job titles), over a preset that is how the company works today. The server
   * uses the same rules, so a change there shows everywhere at once. */
  var ROLE_FALLBACK = { shop_titles: ['Store Manager', 'Assistant Manager', 'Assistant Store Manager', 'Floor Manager', 'Supervisor', 'Sales Assistant'], not_shop_words: ['Senior', 'Head', 'Area', 'Regional'], manager_words: ['Manager', 'Supervisor', 'Lead', 'Head'], retail_functions: ['Retail'] };
  // "Store Manager" finds "Assistant Store Manager" but not "Storemanager". Same as the server.
  function phraseRe(list) {
    var parts = (list || []).map(function (x) { return String(x).trim(); }).filter(Boolean).map(function (x) { return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'); });
    if (!parts.length) return null;
    try { return new RegExp('(^|[^\\p{L}\\p{N}])(' + parts.join('|') + ')(?![\\p{L}\\p{N}])', 'iu'); }
    catch (e) { return new RegExp('(^|[^A-Za-z0-9])(' + parts.join('|') + ')(?![A-Za-z0-9])', 'i'); }   // older phones
  }
  function roleRules(r) {
    r = r || ROLE_FALLBACK;
    return { shop: phraseRe(r.shop_titles), notShop: phraseRe(r.not_shop_words), mgr: phraseRe(r.manager_words), retail: (r.retail_functions || []).map(function (f) { return String(f).trim().toLowerCase(); }) };
  }
  var RULES = roleRules(null);
  function shopRole(p, R) { R = R || RULES; var t = (p && p.job_title) || ''; return !!t && !!R.shop && R.shop.test(t) && !(R.notShop && R.notShop.test(t)); }
  function isManager(p, R) { R = R || RULES; var t = (p && p.job_title) || ''; return !!t && !!R.mgr && R.mgr.test(t); }
  // Shop staff: their function is one of the shop functions, or they're on shop rotas and based at a shop.
  function isRetail(p) {
    if (!p) return false;
    if (RULES.retail.indexOf(String(p['function'] || '').toLowerCase()) >= 0) return true;
    return shopRole(p) && placeKind(p.location) === 'store';
  }
  function placeOf(id) { return state.storesAll.filter(function (x) { return x.id === id; })[0] || null; }
  function placeKind(name) { var st = state.storesAll.filter(function (x) { return x.name === name; })[0]; return st ? st.kind : ''; }
  function storeName(id) { var st = placeOf(id); return st ? st.name : ''; }
  function live(p) { return !!p && p.active !== false && p.role_status !== 'Hiring' && !!p.full_name; }
  // Who is on a rota: a team's own list in its order; a shop's shop-floor staff (the people based there first,
  // managers at the top, then the people who have it as an extra place), plus anyone added to it and minus
  // anyone left out in Admin > Teams and rotas.
  function membersOf(g) {
    if (!g) return [];
    if (g.kind === 'team') return (g.member_ids || []).map(function (id) { return state.byId[id]; }).filter(live);
    var n = storeName(g.store_id), ex = g.exclude_ids || [];
    var list = state.employees.filter(function (p) {
      return live(p) && shopRole(p) && ex.indexOf(p.id) < 0 && (p.location === n || (p.additional_locations || []).indexOf(n) >= 0);
    }).sort(function (a, b) { return ((b.location === n) - (a.location === n)) || (isManager(b) - isManager(a)) || byName(a, b); });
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
    // shops: everyone under their home shop first, then anyone only on a shop as an extra place
    var shopGs = state.groups.filter(function (g) { return g.kind === 'shop'; }), home = {};
    shopGs.forEach(function (g) { take(membersOf(g).filter(function (p) { return storeName(g.store_id) === p.location; })).forEach(function (p) { home[p.id] = g.id; }); });
    shopGs.forEach(function (g) { take(membersOf(g)).forEach(function (p) { home[p.id] = g.id; }); });
    var shops = shopGs.map(function (g) { var x = mk(g); x.people = membersOf(g).filter(function (p) { return home[p.id] === g.id; }); return x; });
    var out = shops.concat(teams);
    var rest = state.employees.filter(function (p) { return live(p) && !placed[p.id]; }).sort(byName);
    if (rest.length) out.push({ id: 'other', name: 'Everyone else', kind: 'other', group: null, people: rest });
    out.forEach(function (x) { x.ids = {}; x.people.forEach(function (p) { x.ids[p.id] = 1; }); });
    return out.filter(function (x) { return x.people.length; });
  }
  function sectionOf(pid, secs) { return (secs || sections()).filter(function (x) { return x.ids[pid]; })[0] || null; }
  // The same, cut down to a manager's own team (HR and admin see everyone).
  function mySections() {
    var team = state.me && state.me.team;
    if (!team) return sections();
    var ok = {}; team.forEach(function (id) { ok[id] = 1; });
    return sections().map(function (x) {
      var people = x.people.filter(function (p) { return ok[p.id]; }), ids = {};
      people.forEach(function (p) { ids[p.id] = 1; });
      return { id: x.id, name: x.name, kind: x.kind, group: x.group, people: people, ids: ids };
    }).filter(function (x) { return x.people.length; });
  }

  /* ---------- holiday rules ----------
   * Kinds of time off come from Admin (Kinds of time off). TYPES keeps the same object, so tabs holding it
   * see changes. Only the kinds marked "comes out of the allowance" use it (Holiday, unless Admin says so). */
  var TYPES = {};
  var LEAVE_FALLBACK = [['holiday', 'Holiday', 'H', 1, 1], ['day_off', 'Day off', 'D', 0, 1], ['unpaid', 'Unpaid leave', 'U', 0, 0], ['dependants', 'Time off for dependants', 'Dp', 0, 1],
    ['medical', 'Medical appointment', 'M', 0, 1], ['bereavement', 'Bereavement', 'B', 0, 1], ['jury', 'Jury service', 'J', 0, 1], ['other', 'Other leave', 'O', 0, 1]]
    .map(function (x) { return { key: x[0], label: x[1], short: x[2], allowance: !!x[3], paid: !!x[4], on: true, base: true }; });
  function setLeaveTypes(list) {
    Object.keys(TYPES).forEach(function (k) { delete TYPES[k]; });
    (list && list.length ? list : LEAVE_FALLBACK).forEach(function (t) { TYPES[t.key] = { key: t.key, label: t.label, short: t.short, allowance: !!t.allowance, paid: t.paid !== false, on: t.on !== false, base: !!t.base }; });
  }
  setLeaveTypes(null);
  function leave(key) { return TYPES[key || 'holiday'] || TYPES.other || { key: 'other', label: 'Time off', short: 'O', allowance: false, paid: true, on: true }; }
  // The kinds someone can pick: the ones offered, plus the one a booking already has.
  function leaveChoices(current) { return Object.keys(TYPES).filter(function (k) { return TYPES[k].on || k === current; }); }
  function typeOf(h) { return (h && h.type) || 'holiday'; }
  function blackoutName() { return state.policy.blackout_name || 'Blackout'; }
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
  // Only the kinds that come out of the allowance count (Admin > Kinds of time off).
  function usedDays(list, y) {
    var a = y + '-01-01', b = y + '-12-31';
    return list.filter(function (h) { return leave(typeOf(h)).allowance; }).reduce(function (t, h) {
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
    if (!leave(type).allowance) flag('info', leave(type).label + ': doesn’t come out of their allowance');
    else if (r.allowance == null) flag('info', 'No allowance set for ' + y);
    else {
      var left = num(r.allowance - r.used - bhUsed(p, +y) - Number(r.days || 0));
      flag(left < 0 ? 'bad' : 'ok', left < 0 ? days1(-left) + ' over their ' + y + ' allowance' : 'Leaves ' + days1(left) + ' of ' + num(r.allowance));
    }
    if (retail && pol.blackout_from && blackoutDays(r.start_date, r.end_date)) flag('bad', 'In the ' + blackoutName() + ' (' + blackoutLabel() + ')');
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
    // From the managers' manual: leave that isn't holiday or a day off, and managers' own time off, go further up.
    if (retail && pol.escalate_to && ((!leave(type).allowance && type !== 'day_off') || isManager(p))) flag('info', pol.escalate_to + ' decides this one');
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
  function fl(f) { return '<li class="' + f.lvl + '">' + esc(f.text) + '</li>'; }
  function requestHtml(r, secs) {
    var p = state.byId[r.employee_id], type = typeOf(r);
    var flags = requestFlags(r, secs);
    var order = { bad: 0, warn: 1, info: 2, ok: 3 };
    flags.sort(function (a, b) { return order[a.lvl] - order[b.lvl]; });
    return '<div class="req" data-req="' + esc(r.id) + '"' + (r.mine === false ? ' data-step="1"' : '') + '>' + avatar(p) +
      '<div class="req-main"><div><b>' + (p ? personLink(p) : 'Someone') + '</b>' + (p && p.location ? ' <span class="muted small">' + esc(p.job_title ? p.job_title + ', ' + p.location : p.location) + '</span>' : '') + '</div>' +
      '<div><span class="muted">' + esc(leave(type).label) + '</span> <b>' + esc(niceRange(r.start_date, r.end_date)) + '</b> <span class="chip">' + esc(days1(r.days)) + '</span>' +
      (r.requested_at ? ' <span class="muted small">asked ' + esc(ago(r.requested_at)) + '</span>' : '') + '</div>' +
      (r.note ? '<div class="req-note">“' + esc(r.note) + '”</div>' : '') +
      (r.mine === false ? '<div class="muted small req-step">Their own manager decides this. You can step in.</div>' : '') +
      // the two that matter most, the rest one tap away, so a list of requests stays short
      '<ul class="flags">' + flags.slice(0, 2).map(fl).join('') + '</ul>' +
      (flags.length > 2 ? '<details class="flag-more"><summary>' + (flags.length - 2) + ' more</summary><ul class="flags">' + flags.slice(2).map(fl).join('') + '</ul></details>' : '') + '</div>' +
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
      toast(ok ? 'Approved' : 'Declined'); if (!b.closest('[data-step]')) bumpPending(-1);
      then(r.holiday, ok);
    }).catch(function (err) {
      Array.prototype.forEach.call(btns, function (z) { z.disabled = false; });
      toast(err.message);
    });
  }
  // Add a missing clock-in, clock-out or both for someone (managers), always with a reason. Their week's
  // timesheet goes back to open if it was signed. o: { employee_id, date, kind: 'in' | 'out' | 'both', time, end, reason }
  function fixTime(o, done) {
    var p = state.byId[o.employee_id], both = o.kind === 'both';
    dialog('<form method="dialog" class="formgrid"><h2>' + (both ? 'Add the times' : o.kind === 'in' ? 'Add a clock-in' : 'Add a clock-out') + '</h2>' +
      '<p class="muted">' + esc((p ? name(p) + ', ' : '') + niceDay(o.date)) + '</p>' +
      (both ? '<div class="two"><label>Came in<input type="time" name="t" required value="' + esc(o.time || '') + '"></label><label>Left<input type="time" name="t2" required value="' + esc(o.end || '') + '"></label></div>'
        : '<label>' + (o.kind === 'in' ? 'Came in at' : 'Left at') + '<input type="time" name="t" required value="' + esc(o.time || '') + '"></label>') +
      '<label>Why<input name="why" required maxlength="200" value="' + esc(o.reason || '') + '" placeholder="For example: forgot to clock out"></label>' +
      '<p class="muted small">This is logged with your name. If the week was signed off, it goes back to be signed again.</p>' +
      '<p class="err" role="alert"></p><div class="actions"><button class="btn" value="close" formnovalidate>Cancel</button><button class="btn primary" type="submit">Save</button></div></form>', function (d) {
      var f = d.querySelector('form'), err = f.querySelector('.err');
      f.t.focus();
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'close') return;
        e.preventDefault(); err.textContent = '';
        if (both && f.t2.value <= f.t.value) { err.textContent = 'They need to leave after they came in.'; return; }
        var btns = f.querySelectorAll('button'); Array.prototype.forEach.call(btns, function (x) { x.disabled = true; });
        var base = { employee_id: o.employee_id, date: o.date, reason: f.why.value };
        var call = api('ts_fix', Object.assign({ kind: both ? 'in' : o.kind, time: f.t.value }, base));
        if (both) call = call.then(function () { return api('ts_fix', Object.assign({ kind: 'out', time: f.t2.value }, base)); });
        call.then(function () { d.close(); toast('Saved'); if (done) done(); })
          .catch(function (x) { err.textContent = x.message; Array.prototype.forEach.call(btns, function (z) { z.disabled = false; }); });
      });
    });
  }
  // A manager says a flagged clock-in is fine (away from the shop, or no location).
  function clockFine(id, btn, done) {
    if (btn) btn.disabled = true;
    api('clock_check', { id: id }).then(function () { toast('Marked as fine'); if (done) done(); })
      .catch(function (x) { if (btn) btn.disabled = false; toast(x.message); });
  }
  function far(m) { return m == null ? '' : m >= 1000 ? (Math.round(m / 100) / 10) + ' km' : (Math.round(m / 10) * 10) + ' m'; }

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
  // The requests waiting for this person: their direct reports'. Ones further down the line they can step in on.
  function mineOnly(list) { return (list || []).filter(function (r) { return r.mine !== false; }); }
  function setPending(n) { state.pending = Math.max(0, n || 0); paintBadge(); }
  function bumpPending(d) { setPending(state.pending + d); }

  /* ---------- tabs: the header on a computer, a bottom menu on a phone ---------- */
  function rank() { return state.me ? RANK[state.me.level] || 0 : 0; }
  function tabsFor() {
    var r = rank(), me = state.me || {};
    return TABS.filter(function (t) {
      return !(t.min != null && r < t.min) && !(t.max != null && r > t.max) && !(t.self && !state.me_id) && !(t.pay && !me.pay);
    });
  }
  function homeTab() { var r = rank(); return r >= 2 ? 'today' : state.me_id ? 'me' : 'people'; }
  var ICON = {
    me: 'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9Zm0 2c-4.4 0-8 2.2-8 5v2h16v-2c0-2.8-3.6-5-8-5Z',
    team: 'M8 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM8 13c-3.3 0-6 1.8-6 4v2h12v-2c0-2.2-2.7-4-6-4Zm8 0c-.6 0-1.2.1-1.8.2 1.1.9 1.8 2.1 1.8 3.8v2h6v-2c0-2.2-2.7-4-6-4Z',
    today: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm-1-6h2v3h-2V1Zm0 19h2v3h-2v-3ZM1 11h3v2H1v-2Zm19 0h3v2h-3v-2Z',
    rota: 'M7 2h2v2h6V2h2v2h3a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3V2Zm12 8H5v9h14v-9Z',
    clock: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm1 5v5.4l3.6 2.1-1 1.7L11 13.6V7h2Z',
    holiday: 'M3 20h18v2H3v-2Zm8.2-16.9c3.6-1 7.4.9 8.8 4.3l-6.5 1.8 2.8 9.8h-2.1l-2.6-9.2-6.5 1.8c-.4-3.7 2.4-7.5 6.1-8.5Z',
    people: 'M5 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5V3Zm6 5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm-4 10h8c0-2.2-1.8-3.5-4-3.5S7 15.8 7 18ZM20 6h2v3h-2V6Zm0 5h2v3h-2v-3Z',
    timesheets: 'M5 2h10l5 5v15H5V2Zm9 1.5V8h4.5L14 3.5ZM8 12v2h8v-2H8Zm0 4v2h8v-2H8Z',
    payroll: 'M4 4h16v16H4V4Zm2 2v3h12V6H6Zm0 5v2h3v-2H6Zm5 0v2h3v-2h-3Zm5 0v2h2v-2h-2ZM6 15v2h3v-2H6Zm5 0v2h3v-2h-3Zm5 0v2h2v-2h-2Z',
    pay: 'M7 10V7a5 5 0 0 1 10 0v3h1a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V11a1 1 0 0 1 1-1h1Zm2 0h6V7a3 3 0 0 0-6 0v3Z',
    admin: 'M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.8 7.8 0 0 0-1.7-1L15 3h-4l-.4 2.9a7.8 7.8 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.7 1.7 1L11 21h4l.4-2.9c.6-.3 1.2-.6 1.7-1l2.5 1 2-3.5-2.2-1.6ZM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z',
    more: 'M5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z'
  };
  function icon(id) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + ICON[id] + '" fill="currentColor"/></svg>'; }
  var activeTab = '';
  function badgeFor(id) {
    return id === 'holiday' && state.pending && rank() >= 1 ? '<span class="badge" title="Requests waiting">' + state.pending + '</span>' : '';
  }
  function paintTabs(active) {
    if (active) activeTab = active;
    var list = tabsFor();
    // On a computer the menu is grouped: the day to day, then hours and money, then Admin. Managers and up
    // find My page and Clock in under their name on the right; staff keep them in the menu.
    var GROUP = { today: 1, team: 1, me: 1, clock: 1, rota: 1, holiday: 1, people: 1, timesheets: 2, payroll: 2, pay: 2, admin: 3 };
    var under = rank() >= 1 && state.me_id ? ['me', 'clock'] : [];
    var last = 0;
    $('tabs').innerHTML = list.filter(function (t) { return under.indexOf(t.id) < 0; }).map(function (t) {
      var gap = last && GROUP[t.id] !== last; last = GROUP[t.id];
      return (gap ? '<span class="tab-gap" aria-hidden="true"></span>' : '') + '<button class="tab" type="button" data-tab="' + t.id + '"' + (t.id === activeTab ? ' aria-current="page"' : '') + '>' + esc(t.label) + ' ' + badgeFor(t.id) + '</button>';
    }).join('');
    var mm = $('me-menu');
    if (!mm) { mm = document.createElement('details'); mm.id = 'me-menu'; mm.className = 'me-menu'; $('bell').parentNode.insertBefore(mm, $('bell')); }
    var mp = state.me_id && state.byId[state.me_id];
    mm.hidden = !under.length || !mp;
    if (!mm.hidden) {
      var wasOpen = mm.open;
      mm.innerHTML = '<summary aria-label="Your page and clock in">' + avatar(mp) + '<span>' + esc(first(mp)) + '</span><span class="chev" aria-hidden="true"></span></summary><div class="me-pop">' +
        under.map(function (id) { var t = TABS.filter(function (x) { return x.id === id; })[0]; return '<a href="#' + id + '"' + (id === activeTab ? ' aria-current="page"' : '') + '>' + icon(id) + esc(t.label) + '</a>'; }).join('') + '</div>';
      mm.open = wasOpen;
      mm.classList.toggle('on', under.indexOf(activeTab) >= 0);
    }
    // phone: up to five at the bottom, the rest under More
    var ids = list.map(function (t) { return t.id; });
    var main = PHONE[rank()].filter(function (id) { return ids.indexOf(id) >= 0; });
    var more = ids.filter(function (id) { return main.indexOf(id) < 0; });
    if (more.length === 1 && main.length < 5) { main.push(more[0]); more = []; }
    var lab = function (id) { var t = TABS.filter(function (x) { return x.id === id; })[0]; return t.phone || t.label; };
    $('bnav').innerHTML = main.map(function (id) {
      return '<button type="button" data-tab="' + id + '"' + (id === activeTab ? ' aria-current="page"' : '') + '>' + icon(id) + '<span>' + esc(lab(id)) + '</span>' + badgeFor(id) + '</button>';
    }).join('') + (more.length ? '<button type="button" data-more="' + more.join(',') + '"' + (more.indexOf(activeTab) >= 0 ? ' aria-current="page"' : '') + '>' + icon('more') + '<span>More</span></button>' : '');
  }
  function paintBadge() { if (!$('app').hidden) paintTabs(); }
  document.addEventListener('click', function (e) { var mm = $('me-menu'); if (mm && mm.open && (!mm.contains(e.target) || e.target.closest('a'))) mm.open = false; });
  $('tabs').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-tab]'); if (b) location.hash = b.getAttribute('data-tab');
  });
  $('bnav').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-tab]'); if (b) { location.hash = b.getAttribute('data-tab'); return; }
    var m = e.target.closest('[data-more]'); if (!m) return;
    var ids = m.getAttribute('data-more').split(',');
    dialog('<div class="more-sheet"><h2>More</h2><div class="more-grid">' + ids.map(function (id) {
      var t = TABS.filter(function (x) { return x.id === id; })[0];
      return '<a href="#' + id + '" data-close="1"' + (id === activeTab ? ' aria-current="page"' : '') + '>' + icon(id) + '<span>' + esc(t.label) + '</span></a>';
    }).join('') + '</div><div class="actions"><button class="btn" type="button" data-close="1">Close</button></div></div>', function (d) {
      d.classList.add('sheet');
      d.addEventListener('click', function (ev) { if (ev.target.closest('[data-close]')) d.close(); });
    });
  });

  function loadTab(id) {
    if (window.Y2K.tabs[id]) return Promise.resolve(window.Y2K.tabs[id]);
    return need('/js/tabs/' + (FILES[id] || id) + '.js').then(function () { return window.Y2K.tabs[id]; });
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
    var list = tabsFor();
    var id = (location.hash || '').slice(1).split('?')[0] || homeTab();
    var tab = list.filter(function (t) { return t.id === id; })[0] || list.filter(function (t) { return t.id === homeTab(); })[0] || list[0];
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
  window.addEventListener('hashchange', function () {
    var inv = /^#invite=([A-Za-z0-9_-]+)/.exec(location.hash);
    if (inv) { showInvite(inv[1]); return; }
    route();
  });

  /* ---------- notifications ---------- */
  function setUnread(n) {
    state.unread = Math.max(0, n || 0);
    $('bell-n').textContent = state.unread > 9 ? '9+' : String(state.unread); $('bell-n').hidden = !state.unread;
  }
  $('bell').addEventListener('click', function () {
    dialog('<div class="notes"><h2>Notifications</h2><div id="notes-body" class="loading">Loading…</div>' +
      '<div class="actions"><button class="btn" type="button" data-close="1">Close</button></div></div>', function (d) {
      d.addEventListener('click', function (ev) { if (ev.target.closest('[data-close]')) d.close(); });
      api('notes_list').then(function (r) {
        var b = d.querySelector('#notes-body'); b.className = '';
        b.innerHTML = r.notes.length ? '<ul class="notes-list">' + r.notes.map(function (n) {
          return '<li class="' + (n.read_at ? '' : 'unread') + '"><a href="#' + esc(n.link || 'me') + '" data-close="1"><b>' + esc(n.title) + '</b>' +
            (n.body ? '<span>' + esc(n.body) + '</span>' : '') + '<small class="muted">' + esc(since(n.created_at)) + '</small></a></li>';
        }).join('') + '</ul>' : '<p class="muted">Nothing yet. Answers to time off, new rotas and requests from your team show up here.</p>';
        if (r.unread && !viewAs) api('notes_read').then(function () { setUnread(0); }).catch(function () {});
      }).catch(function (e) { d.querySelector('#notes-body').innerHTML = '<p class="err">' + esc(e.message) + '</p>'; });
    });
  });

  /* ---------- view as (the admin passcode only) ---------- */
  $('viewas-btn').addEventListener('click', viewAsDialog);
  function viewAsDialog() {
    var people = state.employees.filter(live).sort(byName);
    dialog('<form method="dialog" class="formgrid"><h2>View as someone</h2>' +
      '<p class="muted small">See the app exactly as they would: their page, their rotas and only what their level allows. Read only: nothing can be changed while you look.</p>' +
      '<label>Who<input type="search" name="q" placeholder="Type a name, role or shop" autocomplete="off"></label>' +
      '<ul class="pick-list" role="listbox"></ul>' +
      '<label>As<select name="level"><option value="">Their level (or a best guess)</option><option value="staff">Staff</option><option value="manager">Manager of their shop or team</option><option value="hr">HR</option></select></label>' +
      '<div class="actions">' + (viewAs ? '<button class="btn" type="button" data-x="back">Back to you</button><span class="grow"></span>' : '') + '<button class="btn" value="close" formnovalidate>Close</button></div></form>', function (d) {
      var f = d.querySelector('form'), ul = f.querySelector('.pick-list');
      function draw() {
        var q = f.q.value.trim().toLowerCase();
        var hits = people.filter(function (p) { return !q || [p.full_name, p.preferred_name, p.job_title, p.location].join(' ').toLowerCase().indexOf(q) >= 0; }).slice(0, 40);
        ul.innerHTML = hits.map(function (p) {
          var you = p.id === selfId;
          return '<li><button type="button" data-id="' + esc(p.id) + '">' + avatar(p) + '<span><b>' + esc(name(p)) + (you ? ' (you, full admin)' : '') + '</b><small>' + esc([p.job_title, p.location].filter(Boolean).join(' · ')) + '</small></span></button></li>';
        }).join('') || '<li class="muted small">No one matches.</li>';
      }
      f.q.oninput = draw; draw(); f.q.focus();
      ul.onclick = function (e) {
        var b = e.target.closest('[data-id]'); if (!b) return;
        var id = b.getAttribute('data-id');
        setViewAs(id === selfId ? null : { id: id, level: f.level.value }); d.close(); location.hash = ''; start();
      };
      var back = f.querySelector('[data-x="back"]');
      if (back) back.onclick = function () { setViewAs(null); d.close(); location.hash = ''; start(); };
    });
  }
  // The passcode's own person (kept for this browser tab), so "View as" yourself means the full admin view.
  var selfId = null;
  try { selfId = sessionStorage.getItem(KEY('staff.self')) || null; } catch (e) { selfId = null; }
  function paintChrome() {
    var me = state.me || {}, looking = me.via === 'view_as';
    if (me.via === 'passcode' && state.me_id && selfId !== state.me_id) { selfId = state.me_id; try { sessionStorage.setItem(KEY('staff.self'), selfId); } catch (e) { /* private mode */ } }
    $('viewas-btn').hidden = !(me.via === 'passcode' || looking);
    $('viewas-btn').textContent = looking ? 'Switch person' : 'View as…';
    $('lock-btn').textContent = me.via === 'passcode' || looking ? 'Lock' : 'Sign out';
    var bar = $('viewbar');
    bar.hidden = !looking;
    document.body.classList.toggle('looking', looking);
    if (looking) {
      var p = state.byId[state.me_id] || {};
      var lv = { staff: 'staff', manager: 'manager', hr: 'HR' }[me.level] || me.level;
      bar.innerHTML = '<span>Looking as <b>' + esc(name(p) || 'someone') + '</b> · ' + esc([p.job_title, p.location].filter(Boolean).join(', ')) + ' · ' + esc(lv) + ' view, read only</span>' +
        '<button class="btn small" type="button" data-x="back">Back to you</button>';
      bar.querySelector('[data-x="back"]').onclick = function () { setViewAs(null); location.hash = ''; start(); };
    }
  }

  // What the server sends on start (and on each quiet refresh), into memory.
  function load(r) {
    state.employees = r.employees || [];
    state.byId = {}; state.employees.forEach(function (p) { state.byId[p.id] = p; });
    setStores(r.stores || []);
    state.groups = r.groups || [];
    state.me_id = r.me_id || null;
    state.me = r.me || { level: 'admin', via: 'passcode', manage: [], member: [], team: null, pay: false };
    state.policy = r.policy || {};
    setSettings(r.settings || null, r.presets || null);
    setBankHolidays(r.bank_holidays || []);
    state.work = {}; (r.work || []).forEach(function (w) { state.work[w.employee_id] = w; });
    state.pending = r.pending_count || 0;
    setUnread(r.unread || 0);
    sig = signature(r); lastLoad = Date.now();
  }
  // Places: every one for Admin and old records, the open ones for everything else.
  function setStores(list) { state.storesAll = list.slice(); state.stores = list.filter(function (x) { return x.active !== false; }); }
  function setSettings(st, presets) {
    state.settings = st || { roles: ROLE_FALLBACK, leave_types: LEAVE_FALLBACK, clock: { grace_min: 5, missed_out_hours: 16, default_radius_m: 150 },
      profile: { skills: ['First Aid', 'Fire Marshal'], self_edit: ['preferred_name', 'pronouns', 'photo', 'personal_mobile', 'personal_email', 'emergency_contact'] }, bank_holidays: { auto: true } };
    if (presets) state.presets = presets;
    RULES = roleRules(state.settings.roles);
    setLeaveTypes(state.settings.leave_types);
  }

  /* ---------- keeping up by itself ----------
   * While the app is open (every few minutes, and whenever you come back to it) it quietly reloads what
   * everyone shares: people, places, rotas and settings. If anything changed, the screen redraws, unless
   * you're in the middle of something: a form or panel open, typing, or changes not saved yet. */
  var lastLoad = 0, sig = '', REFRESH_MS = 4 * 60000;
  function signature(r) {
    var people = (r.employees || []).map(function (e) { var x = {}; Object.keys(e).forEach(function (k) { if (k !== 'photo_url') x[k] = e[k]; }); return x; });
    return JSON.stringify([people, r.stores, r.groups, r.policy, r.settings, r.bank_holidays, r.work, r.pending_count, r.me]);
  }
  function busy() {
    if (document.querySelector('dialog[open]') || !$('panel').hidden || window.Y2K.leaving) return true;
    var a = document.activeElement;
    return !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && $('app').contains(a));
  }
  function refresh() {
    if ($('app').hidden || busy()) return;
    var was = lastLoad;
    lastLoad = Date.now();
    api('bootstrap').then(function (r) {
      cacheSet('bootstrap', r);
      // photo links last an hour, so redraw at least that often
      if (signature(r) === sig && Date.now() - was < 45 * 60000) { setUnread(r.unread || 0); state.pending = r.pending_count || 0; return; }
      if (busy()) { lastLoad = was; return; }
      return warmPhotos(r.employees || []).then(function () {
        load(r); paintChrome();
        lastRoute = ''; route();
        fillPhotos();
      });
    }).catch(function () { lastLoad = was; });
  }
  setInterval(function () { if (document.visibilityState === 'visible' && Date.now() - lastLoad >= REFRESH_MS - 5000) refresh(); }, 60000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && Date.now() - lastLoad > 90000) refresh(); });

  function start() {
    $('gate').hidden = true; $('app').hidden = false;
    paintDemoBar();
    // The last copy kept on this device paints the app at once; the server's follows, and the screen is drawn
    // again only if something in it changed (or the kept copy is old enough for its photo links to have run out).
    var kept = cacheGet('bootstrap'), keptAt = 0, started = false;
    // Photos this device already keeps are looked up first (a few ms), so faces show even when the kept
    // copy's photo links have run out. Only the latest call draws, if a slower one finishes after it.
    var showing = 0;
    function show(r) {
      var mine = ++showing;
      return warmPhotos(r.employees || []).then(function () {
        if (mine !== showing) return;
        load(r); paintChrome(); lastRoute = ''; route();
        fillPhotos();
        if (!started && window.Y2K.afterStart) window.Y2K.afterStart();
        started = true;
      });
    }
    if (kept) {
      try { keptAt = JSON.parse(localStorage.getItem(cacheKey('bootstrap'))).t; } catch (e) { keptAt = 0; }
      show(kept); lastLoad = 0;
    } else {
      $('view').innerHTML = '<div class="loading">Loading…</div>';
      // a rota named in the address is asked for alongside, not after
      var q = /^#rota\?group=([0-9a-f-]{36})&month=(\d{4}-\d{2})/.exec(location.hash);
      if (q && !DEMO) prefetch('rota_get', { group_id: q[1], month: q[2] });
    }
    api('bootstrap').then(function (r) {
      // picking yourself in "View as" gives you your own admin view back, so drop the preview
      if (viewAs && r.me && r.me.via === 'passcode') { setViewAs(null); toast('That’s you: full admin view'); }
      cacheSet('bootstrap', r);
      if (!kept) { show(r); return; }
      if (signature(r) === sig && Date.now() - keptAt < 45 * 60000) { load(r); fillPhotos(); return; }
      if (busy()) return;   // in the middle of something: the next quiet refresh brings it in
      show(r);
    }).catch(function (err) {
      if (err.status === 404 && viewAs) { setViewAs(null); start(); return; }   // the person they looked as has gone
      if (err.status !== 401 && !kept) $('view').innerHTML = '<p class="err">' + esc(err.message) + '</p>';
    });
  }

  function setBankHolidays(list) {
    state.bankHolidays = list.slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    state.bh = {}; state.bankHolidays.forEach(function (b) { state.bh[b.date] = b.name; });
  }


  /* ---------- times: one way everywhere, the 24-hour clock ("07:15 to 15:45"; "07:15–15:45" in a tight grid) ---------- */
  function hhmm(t) { t = String(t || ''); return t.length >= 5 ? t.slice(0, 5) : t; }
  function shiftTime(a, b, tight) { return hhmm(a) + (tight ? '–' : ' to ') + hhmm(b); }
  // Opens, middle or closes: the earliest start that day opens, the latest finish closes (nothing hard-coded,
  // so it follows each shop's own hours). list = that day's shifts at one place.
  function shiftKind(sh, list) {
    var st = list.map(function (x) { return hhmm(x.start_time); }).sort(), en = list.map(function (x) { return hhmm(x.end_time); }).sort();
    if (list.length < 2) return '';
    if (hhmm(sh.start_time) === st[0] && st[0] !== st[st.length - 1]) return 'open';
    if (hhmm(sh.end_time) === en[en.length - 1] && en[0] !== en[en.length - 1]) return 'close';
    return 'mid';
  }
  var KIND_NAME = { open: 'Opening', mid: 'Middle shift', close: 'Closing' };
  // A shop's name short enough for a rota cell: "Brick Lane Mens" is "BL Mens", "Notting Hill" is "NH".
  // Cover wins: a shift at their own shop that overlaps a shift they have at another shop that day doesn't stand
  // (they can't be in both). Shifts that don't overlap (morning here, afternoon there) both stand.
  function coveredOver(here, away) {
    return (here || []).filter(function (h) {
      return (away || []).some(function (c) { return String(c.start_time).slice(0, 5) < String(h.end_time).slice(0, 5) && String(h.start_time).slice(0, 5) < String(c.end_time).slice(0, 5); });
    });
  }
  function shortPlace(n) { var w = String(n || '').trim().split(/\s+/); return w.length < 2 ? w[0] || '' : (w[0][0] + w[1][0]).toUpperCase() + (w.length > 2 ? ' ' + w.slice(2).join(' ') : ''); }

  /* ---------- a colour for each shop and office: set in Admin, Shops and offices; until then each shop's own
   * logo colour (the same as the sold items app), so "that's Brick Lane" shows before you read it ---------- */
  var BRAND_COLOURS = [[/mssy/i, '#6e5fa6'], [/brighton/i, '#556aa0'], [/leeds/i, '#c56a2f'], [/\bmen|mens\b/i, '#622602'],
    [/women|womens/i, '#7e3339'], [/notting/i, '#b0476b'], [/london fields|wholesale/i, '#2f6b6b']];
  var SPARE_COLOURS = ['#3d7a5a', '#8a6d3b', '#4b6a88', '#9a4f7c', '#5d7a2f', '#7a5a9a'];
  function placeColour(idOrName, logoOnly) {
    var st = placeOf(idOrName) || state.storesAll.filter(function (x) { return x.name === idOrName; })[0];
    if (!st) return '';
    var set = (state.settings && state.settings.colours && state.settings.colours.places) || {};
    if (!logoOnly && /^#[0-9a-f]{6}$/i.test(set[st.id] || '')) return set[st.id];
    if (st.kind === 'head_office') return '#6f625b';
    for (var i = 0; i < BRAND_COLOURS.length; i++) if (BRAND_COLOURS[i][0].test(st.name)) return BRAND_COLOURS[i][1];
    var n = 0; for (var j = 0; j < st.name.length; j++) n = (n * 31 + st.name.charCodeAt(j)) >>> 0;
    return SPARE_COLOURS[n % SPARE_COLOURS.length];
  }
  function groupColour(g) { return g ? placeColour(g.store_id) : ''; }
  function swatch(c) { return c ? '<i class="swatch" style="background:' + esc(c) + '"></i>' : ''; }

  /* ---------- set hours (office teams), in a few words: "Mo–Fr 8–4:30", "Hours not set", "No set hours" ---------- */
  var WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
  function hoursText(h) {
    if (h == null) return { t: 'Hours not set', cls: 'warn' };
    var days = WEEK_ORDER.filter(function (d) { return h[d]; });
    if (!days.length) return { t: 'No set hours', cls: 'muted' };
    var key = function (d) { return h[d].s + h[d].e; }, same = days.every(function (d) { return key(d) === key(days[0]); });
    var names = days.map(function (d) { return DAY3[d].slice(0, 2); });
    var run = days.length > 2 && days.every(function (d, i) { return !i || WEEK_ORDER.indexOf(d) === WEEK_ORDER.indexOf(days[i - 1]) + 1; });
    var dl = run ? names[0] + '–' + names[names.length - 1] : names.join(' ');
    return { t: dl + (same ? ' ' + shiftTime(h[days[0]].s, h[days[0]].e) : ', times vary'), cls: '' };
  }
  // Their own set hours, or null when not set (state.work comes with bootstrap and changes with Set hours)
  function hoursOf(id) { var w = state.work[id]; return w && w.hours !== undefined ? w.hours : null; }
  // People on an office team (a team that isn't a shop rota)
  function officeTeams(p) { return rotaGroupsFor(p).filter(function (g) { return g.rota_mode !== 'shifts'; }); }

  /* ---------- a month calendar for picking a run of days, linked both ways to two date boxes ----------
   * Tap a day to start, tap another to finish (tap again to start over); typing in either box moves the
   * calendar. Bank holidays, the shops' blackout and the person's non-working days are marked. */
  function rangePicker(box, o) {
    var a = o.a, b = o.b, min = o.min || '', pickEnd = false;
    var shown = (a.value || today()).slice(0, 7);
    function set(x, y) {
      a.value = x; b.value = y;
      [a, b].forEach(function (el) { el.dispatchEvent(new Event('change', { bubbles: true })); });
    }
    function paint() {
      var y = +shown.slice(0, 4), m = +shown.slice(5, 7), first = shown + '-01', lead = (dow(first) + 6) % 7;
      var days = new Date(Date.UTC(y, m, 0)).getUTCDate(), from = a.value, to = b.value || a.value, t = today();
      var cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(function (x) { return '<span class="rp-dow">' + x + '</span>'; });
      for (var i = 0; i < lead; i++) cells.push('<span></span>');
      for (var dd = 1; dd <= days; dd++) {
        var d = shown + '-' + pad(dd), cls = ['rp-day'];
        if (min && d < min) cls.push('past');
        if (from && d >= from && d <= to) cls.push('in');
        if (d === from) cls.push('start'); if (d === to) cls.push('end');
        if (d === t) cls.push('today');
        if (o.mark) cls.push(o.mark(d) || '');
        var bh = bankHoliday(d);
        cells.push('<button type="button" class="' + cls.join(' ') + '" data-d="' + d + '"' + (min && d < min ? ' disabled' : '') + ' title="' + esc(niceDay(d) + (bh ? ' · ' + bh : '')) + '">' + dd + '</button>');
      }
      var prevOk = !min || shown > min.slice(0, 7);
      box.innerHTML = '<div class="rp-head"><button type="button" class="btn small ghost" data-m="-1" aria-label="Previous month"' + (prevOk ? '' : ' disabled') + '>‹</button><b>' + MONTHS[m - 1] + ' ' + y + '</b>' +
        '<button type="button" class="btn small ghost" data-m="1" aria-label="Next month">›</button></div><div class="rp-grid">' + cells.join('') + '</div>' +
        '<div class="rp-key"><span><i class="rp-k bh"></i>Bank holiday</span>' + (o.keyBlackout ? '<span><i class="rp-k black"></i>' + esc(blackoutName()) + '</span>' : '') + (o.keyNowork ? '<span><i class="rp-k off"></i>Not a working day</span>' : '') + '</div>';
    }
    box.addEventListener('click', function (e) {
      var mv = e.target.closest('[data-m]');
      if (mv) { var y = +shown.slice(0, 4), m = +shown.slice(5, 7) + Number(mv.getAttribute('data-m')); if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } shown = y + '-' + pad(m); paint(); return; }
      var c = e.target.closest('[data-d]'); if (!c || c.disabled) return;
      var d = c.getAttribute('data-d');
      if (min && d < min) return;
      if (pickEnd && a.value && d >= a.value) { set(a.value, d); pickEnd = false; }
      else { set(d, d); pickEnd = true; }
      paint();
    });
    function fromBoxes() { if (a.value) shown = a.value.slice(0, 7); pickEnd = false; paint(); }
    a.addEventListener('input', fromBoxes); b.addEventListener('input', function () { if (b.value) shown = b.value.slice(0, 7); paint(); });
    a.addEventListener('change', function () { if (a.value && a.value.slice(0, 7) !== shown && !pickEnd) shown = a.value.slice(0, 7); paint(); });
    b.addEventListener('change', paint);
    paint();
    return { paint: paint };
  }

  /* ---------- demo mode: pick who to be, and a bar to switch or leave ---------- */
  var DEMO_PEOPLE = [
    ['passcode', 'Admin', 'Everything, like your passcode'],
    ['Bea', 'HR', 'Bea, People and Culture Manager'],
    ['Cam', 'Shop manager', 'Cam, Store Manager at Notting Hill'],
    ['Rory', 'Office team manager', 'Rory, Stock Manager'],
    ['Dani', 'Sales assistant', 'Dani at Notting Hill'],
    ['Jules', 'Stock coordinator', 'Jules on the Stock team']
  ];
  function showDemo() {
    var box = $('demo-pick');
    if (!box) { box = document.createElement('div'); box.id = 'demo-pick'; box.className = 'gate-card'; $('gate').appendChild(box); }
    showForm('demo');
    box.innerHTML = '<div class="brand big"><span class="logo" role="img" aria-label="Y2K Vintage"></span><span class="brand-sub">Staff</span></div><h1>Demo</h1>' +
      '<p class="muted">A made-up company with shifts, clock-ins and time off, so every screen has something in it. Nothing here is real, nothing is saved, and reloading starts it again.</p>' +
      '<p class="small"><b>See the app as</b></p><ul class="demo-list">' + DEMO_PEOPLE.map(function (d) {
        return '<li><button class="btn" type="button" data-demo="' + esc(d[0]) + '"><b>' + esc(d[1]) + '</b><small>' + esc(d[2]) + '</small></button></li>';
      }).join('') + '</ul><p id="demo-err" class="err" role="alert"></p><button class="link small gate-switch" type="button" data-x="leave">Leave the demo</button>';
    box.onclick = function (e) {
      var b = e.target.closest('[data-demo]');
      if (b) {
        b.disabled = true;
        demo().then(function (d) { return d.ready; }).then(function (s) { setViewAs(null); setToken(s.TOKENS[b.getAttribute('data-demo')]); location.hash = ''; start(); })
          .catch(function (err) { b.disabled = false; $('demo-err').textContent = err.message; });
      }
      if (e.target.closest('[data-x="leave"]')) leaveDemo();
    };
  }
  function leaveDemo() {
    try { localStorage.removeItem(KEY('staff.token')); sessionStorage.removeItem(KEY('staff.viewas')); sessionStorage.removeItem('staff.demo'); } catch (e) { /* private mode */ }
    location.replace(location.pathname);
  }
  function paintDemoBar() {
    var bar = $('demobar');
    document.body.classList.toggle('demo', DEMO);
    if (!DEMO) { if (bar) bar.hidden = true; return; }
    if (!bar) { bar = document.createElement('div'); bar.id = 'demobar'; bar.className = 'demobar'; $('app').insertBefore(bar, $('app').firstChild); }
    bar.hidden = false;
    bar.innerHTML = '<span><b>Demo</b> · made-up data</span><button class="btn small" type="button" data-x="who">Switch person</button><button class="btn small" type="button" data-x="leave">Leave</button>';
    bar.onclick = function (e) {
      if (e.target.closest('[data-x="who"]')) { setToken(''); setViewAs(null); state = blank(state.loaded); $('view').innerHTML = ''; closePanel(true); showDemo(); }
      if (e.target.closest('[data-x="leave"]')) leaveDemo();
    };
  }

  window.Y2K = {
    tabs: {}, quiet: '', leaving: null, demo: DEMO, key: KEY,
    api: api, esc: esc, toast: toast, name: name, first: first, byName: byName, avatar: avatar, fmtDate: fmtDate, personLink: personLink,
    showPerson: showPerson, newPerson: newPerson, closePanel: closePanel, setPanelDirty: function (v) { panelDirty = !!v; },
    state: function () { return state; }, hashQuery: hashQuery, need: need, form: form, on: on, emit: emit, mergeEmployee: mergeEmployee,
    shopRole: shopRole, isRetail: isRetail, isManager: isManager, live: live, membersOf: membersOf, rotaGroupsFor: rotaGroupsFor,
    sections: sections, sectionOf: sectionOf, storeName: storeName, placeOf: placeOf, placeKind: placeKind, roleRules: roleRules,
    TYPES: TYPES, typeOf: typeOf, leave: leave, leaveChoices: leaveChoices, blackoutName: blackoutName, usualDays: usualDays, daysPerWeek: daysPerWeek, bankHoliday: bankHoliday, usedDays: usedDays,
    bhUsed: bhUsed, autoDays: autoDays, sickDays: sickDays, deadlineFor: deadlineFor, blackoutDays: blackoutDays, blackoutLabel: blackoutLabel, requestFlags: requestFlags,
    pad: pad, d0: d0, iso: isoUTC, addDays: addDays, today: today, dow: dow, weekdays: weekdays, daysBetween: daysBetween,
    niceDay: niceDay, niceRange: niceRange, days1: days1, num: num, ago: ago, MONTHS: MONTHS, MON: MON, DAY3: DAY3,
    dialog: dialog, requestHtml: requestHtml, onDecide: onDecide, historyHtml: historyHtml, rangePicker: rangePicker,
    hoursText: hoursText, hoursOf: hoursOf, officeTeams: officeTeams,
    setStores: setStores, setSettings: function (st) { setSettings(st, null); emit('settings'); }, refresh: refresh,
    setGroups: function (g) { state.groups = g.filter(function (x) { return x.active !== false; }); emit('groups'); },
    setPolicy: function (p) { state.policy = p; },
    setBankHolidays: setBankHolidays,
    setWork: function (list) { state.work = {}; list.forEach(function (w) { state.work[w.employee_id] = w; }); },
    setWorkOne: setWorkOne, setPending: setPending, mineOnly: mineOnly, coveredOver: coveredOver, bumpPending: bumpPending,
    rank: rank, me: function () { return state.me || {}; }, viewing: function () { return !!viewAs; }, mySections: mySections,
    hhmm: hhmm, shiftTime: shiftTime, shiftKind: shiftKind, KIND_NAME: KIND_NAME, shortPlace: shortPlace, placeColour: placeColour, groupColour: groupColour, swatch: swatch,
    since: since, setUnread: setUnread, icon: icon, API: API, token: token, fixTime: fixTime, clockFine: clockFine, far: far,
    swr: swr, cacheName: cacheName, cache: { get: cacheGet, set: cacheSet }
  };

  var firstInvite = /^#invite=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (firstInvite && !DEMO) showInvite(firstInvite[1]);
  else if (token()) start();
  else if (DEMO) showDemo();
  else showSignin();
})();
