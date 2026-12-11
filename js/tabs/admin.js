/* Admin: how the company is set up.
 *  Teams and rotas   each shop and team: what kind of rota it has and who's on it.
 *  Shops and offices  address, opening hours and the map pin for clock-in.
 *  Holiday rules      the managers' manual rules the Time off checks use.
 *  Bank holidays      England and Wales, editable.
 *  Working patterns   days a week and usual days, for part-time allowances and office rotas.
 *  Logins and access  who can sign in, at what level, and which rotas each manager looks after.
 *  Passcode (the admin passcode only), and what's coming next. */
(function () {
  'use strict';
  var Y = window.Y2K, esc = Y.esc;
  var s = { sec: 'teams', groups: null };
  var view;
  var ALL_SECS = [['teams', 'Teams and rotas'], ['shops', 'Shops and offices'], ['rules', 'Holiday rules'], ['bank', 'Bank holidays'], ['work', 'Working patterns'], ['access', 'Logins and access'], ['lock', 'Passcode'], ['next', 'Coming next']];
  var SECS = ALL_SECS;
  var MODES = [['shifts', 'Shifts', 'Shift times, built in the Builder or Planner. For shops.'], ['days', 'Days in', 'Tap who’s in each day. For teams with set hours, like stock.'], ['none', 'Time off only', 'No shifts: shows usual days, bank holidays and time off, so you can see who’s off.']];
  var WEEK = [1, 2, 3, 4, 5, 6, 0];

  function passcode() { return Y.me().via === 'passcode'; }
  function render(el) {
    view = el;
    var q = Y.hashQuery();
    SECS = ALL_SECS.filter(function (x) { return x[0] !== 'lock' || passcode(); });
    if (SECS.some(function (x) { return x[0] === q.sec; })) s.sec = q.sec;
    if (!SECS.some(function (x) { return x[0] === s.sec; })) s.sec = 'teams';
    view.innerHTML = '<div class="admin"><nav class="admin-nav" aria-label="Admin sections">' + SECS.map(function (x) {
      return '<button type="button" data-sec="' + x[0] + '"' + (x[0] === s.sec ? ' aria-current="page"' : '') + '>' + esc(x[1]) + '</button>';
    }).join('') + '</nav><div id="a-body" class="admin-body"></div></div>';
    view.querySelector('.admin-nav').onclick = function (e) {
      var b = e.target.closest('[data-sec]'); if (!b) return;
      s.sec = b.getAttribute('data-sec');
      Array.prototype.forEach.call(view.querySelectorAll('.admin-nav button'), function (x) { x.toggleAttribute('aria-current', x === b); if (x === b) x.setAttribute('aria-current', 'page'); });
      history.replaceState(null, '', '#admin?sec=' + s.sec);
      paint();
    };
    paint();
  }
  function body() { return view.querySelector('#a-body'); }
  function paint() {
    body().onclick = null;
    ({ teams: teams, shops: shops, rules: rules, bank: bank, work: work, access: access, lock: lock, next: next })[s.sec]();
  }

  /* ---------- teams and rotas ---------- */
  function teams() {
    var b = body();
    if (!s.groups) {
      b.innerHTML = '<div class="loading">Loading…</div>';
      Y.api('groups_all').then(function (r) { s.groups = r.groups; teams(); }).catch(function (e) { b.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; });
      return;
    }
    var row = function (g) {
      var mem = Y.membersOf(g), mode = MODES.filter(function (m) { return m[0] === g.rota_mode; })[0];
      var extra = g.kind === 'shop' ? [(g.include_ids || []).length ? (g.include_ids.length + ' added') : '', (g.exclude_ids || []).length ? (g.exclude_ids.length + ' left out') : ''].filter(Boolean).join(', ') : '';
      return '<li class="' + (g.active === false ? 'archived' : '') + '"><div><b>' + esc(g.name) + '</b> <span class="chip">' + esc(mode ? mode[1] : g.rota_mode) + '</span>' + (g.active === false ? ' <span class="chip">Archived</span>' : '') +
        '<div class="muted small">' + (g.active === false ? 'Not shown anywhere' : mem.length ? esc(mem.map(Y.first).join(', ')) : 'Nobody on it yet') + (extra ? ' · ' + esc(extra) : '') + '</div></div><span class="grow"></span>' +
        '<button class="btn small" type="button" data-edit="' + esc(g.id) + '">Edit</button></li>';
    };
    b.innerHTML = '<section class="card"><div class="card-head"><h2>Teams and rotas</h2><span class="grow"></span><button class="btn small primary" type="button" data-x="new">Add a team</button></div>' +
      '<p class="muted">Every shop and team has a rota in the Rota tab. A shop’s rota lists its shop-floor staff (store managers, assistant and floor managers, supervisors and sales assistants) automatically: add cover from elsewhere, or leave someone out, here. A team lists the people you choose, in your order.</p>' +
      '<h3 class="eyebrow">Shops</h3><ul class="alist">' + s.groups.filter(function (g) { return g.kind === 'shop'; }).map(row).join('') + '</ul>' +
      '<h3 class="eyebrow">Head office teams</h3><ul class="alist">' + s.groups.filter(function (g) { return g.kind === 'team'; }).map(row).join('') + '</ul></section>';
    b.onclick = function (e) {
      var x = e.target.closest('[data-edit],[data-x="new"]'); if (!x) return;
      groupForm(x.hasAttribute('data-edit') ? s.groups.filter(function (g) { return g.id === x.getAttribute('data-edit'); })[0] : { kind: 'team', rota_mode: 'none', member_ids: [], active: true });
    };
  }
  function groupForm(g) {
    var isNew = !g.id, st = Y.state(), shop = g.kind === 'shop';
    var members = (g.member_ids || []).slice(), inc = (g.include_ids || []).slice(), exc = (g.exclude_ids || []).slice();
    var autoList = shop ? st.employees.filter(function (p) { var n = Y.storeName(g.store_id); return Y.live(p) && Y.shopRole(p) && (p.location === n || (p.additional_locations || []).indexOf(n) >= 0); }).sort(Y.byName) : [];
    Y.dialog('<form method="dialog" class="formgrid gform"><h2>' + (isNew ? 'Add a team' : esc(g.name)) + '</h2>' +
      '<label>Name<input name="name" required maxlength="60" value="' + esc(g.name || '') + '"></label>' +
      '<fieldset><legend>Kind of rota</legend>' + MODES.map(function (m) {
        return '<label class="check radio"><input type="radio" name="mode" value="' + m[0] + '"' + (g.rota_mode === m[0] ? ' checked' : '') + '><span><b>' + esc(m[1]) + '</b><small class="muted">' + esc(m[2]) + '</small></span></label>';
      }).join('') + '</fieldset>' +
      (shop ? '<fieldset><legend>On this rota automatically</legend><p class="muted small">Untick anyone who shouldn’t be on this shop’s rota.</p><div class="checks col">' + autoList.map(function (p) {
        return '<label class="check"><input type="checkbox" name="auto" value="' + esc(p.id) + '"' + (exc.indexOf(p.id) < 0 ? ' checked' : '') + '> ' + esc(Y.name(p)) + ' <small class="muted">' + esc(p.job_title || '') + '</small></label>';
      }).join('') + '</div></fieldset><fieldset><legend>Also on this rota</legend><p class="muted small">Cover from another shop, or anyone else who works here.</p><ol class="plist" data-list="inc"></ol>' + picker('inc') + '</fieldset>'
        : '<fieldset><legend>People, in rota order</legend><ol class="plist" data-list="mem"></ol>' + picker('mem') + '</fieldset>') +
      '<p class="err" role="alert"></p><div class="actions">' + (!isNew && !shop ? '<button class="btn danger-text" type="button" data-x="archive">' + (g.active === false ? 'Restore team' : 'Archive team') + '</button><span class="grow"></span>' : '') +
      '<button class="btn" value="close" formnovalidate>Close</button><button class="btn primary" type="submit">Save</button></div></form>', function (dl) {
      dl.classList.add('wide');
      var f = dl.querySelector('form'), err = f.querySelector('.err');
      function list(key) { return key === 'inc' ? inc : members; }
      function draw(key) {
        var ol = f.querySelector('[data-list="' + key + '"]'); if (!ol) return;
        var arr = list(key);
        ol.innerHTML = arr.length ? arr.map(function (id, i) {
          var p = st.byId[id];
          return '<li><span>' + esc(p ? Y.name(p) : 'Unknown') + ' <small class="muted">' + esc(p ? [p.job_title, p.location].filter(Boolean).join(' · ') : '') + '</small></span><span class="grow"></span>' +
            (key === 'mem' ? '<button class="btn small ghost" type="button" data-mv="' + key + ':' + i + ':-1" aria-label="Move up"' + (i ? '' : ' disabled') + '>↑</button><button class="btn small ghost" type="button" data-mv="' + key + ':' + i + ':1" aria-label="Move down"' + (i < arr.length - 1 ? '' : ' disabled') + '>↓</button>' : '') +
            '<button class="btn small ghost" type="button" data-rm="' + key + ':' + i + '" aria-label="Remove">×</button></li>';
        }).join('') : '<li class="muted">Nobody yet</li>';
      }
      draw('mem'); draw('inc');
      f.addEventListener('click', function (e) {
        var mv = e.target.closest('[data-mv]');
        if (mv) { var a = mv.getAttribute('data-mv').split(':'), arr = list(a[0]), i = +a[1], j = i + +a[2]; var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp; draw(a[0]); return; }
        var rm = e.target.closest('[data-rm]');
        if (rm) { var r = rm.getAttribute('data-rm').split(':'); list(r[0]).splice(+r[1], 1); draw(r[0]); }
      });
      Array.prototype.forEach.call(f.querySelectorAll('.pick'), function (box) {
        var key = box.getAttribute('data-pick'), q = box.querySelector('input'), ul = box.querySelector('ul');
        q.oninput = function () {
          var t = q.value.trim().toLowerCase(), arr = list(key);
          if (!t) { ul.hidden = true; return; }
          var hits = st.employees.filter(function (p) { return Y.live(p) && arr.indexOf(p.id) < 0 && [p.full_name, p.preferred_name, p.job_title, p.location].join(' ').toLowerCase().indexOf(t) >= 0; }).sort(Y.byName).slice(0, 8);
          ul.innerHTML = hits.length ? hits.map(function (p) { return '<li data-id="' + esc(p.id) + '">' + esc(Y.name(p)) + '<small>' + esc([p.job_title, p.location].filter(Boolean).join(' · ')) + '</small></li>'; }).join('') : '<li class="none">No match</li>';
          ul.hidden = false;
        };
        q.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); var li = ul.querySelector('[data-id]'); if (li) { list(key).push(li.getAttribute('data-id')); q.value = ''; ul.hidden = true; draw(key); } } };
        q.onblur = function () { setTimeout(function () { ul.hidden = true; }, 150); };
        ul.onmousedown = function (e) { var li = e.target.closest('[data-id]'); if (!li) return; e.preventDefault(); list(key).push(li.getAttribute('data-id')); q.value = ''; ul.hidden = true; draw(key); };
      });
      var ar = f.querySelector('[data-x="archive"]');
      if (ar) ar.onclick = function () {
        var restoring = g.active === false;
        if (!restoring && !window.confirm('Archive ' + g.name + '? It disappears from the Rota and Time off tabs. Its people and their time off aren’t touched, and you can restore it here.')) return;
        save({ active: restoring });
      };
      function save(extra) {
        err.textContent = '';
        var mode = (f.querySelector('input[name="mode"]:checked') || {}).value;
        var payload = { id: g.id || null, name: f.elements.namedItem('name').value, rota_mode: mode };
        if (shop) {
          payload.exclude_ids = autoList.filter(function (p) { return !f.querySelector('input[name="auto"][value="' + p.id + '"]').checked; }).map(function (p) { return p.id; });
          payload.include_ids = inc;
        } else payload.member_ids = members;
        Object.assign(payload, extra || {});
        Array.prototype.forEach.call(f.querySelectorAll('button'), function (x) { x.disabled = true; });
        Y.api('group_save', payload).then(function (r) {
          s.groups = r.groups; Y.setGroups(r.groups); dl.close(); Y.toast('Saved'); teams();
        }).catch(function (x) { Array.prototype.forEach.call(f.querySelectorAll('button'), function (z) { z.disabled = false; }); err.textContent = x.message; });
      }
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'close') return;
        e.preventDefault(); save();
      });
    });
  }
  function picker(key) { return '<div class="pick" data-pick="' + key + '"><input type="search" placeholder="Add someone: type a name" aria-label="Add someone" autocomplete="off"><ul class="mgr-list" hidden></ul></div>'; }

  /* ---------- shops and offices ---------- */
  var DAYS = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
  var KINDS = [['store', 'Shop'], ['head_office', 'Head office'], ['wholesale', 'Wholesale and office']];
  function hoursText(h) {
    if (!h) return 'Opening hours not set';
    var parts = [], run = null;
    DAYS.forEach(function (d) {
      var v = h[d[0]] || 'closed';
      if (run && run.v === v) run.to = d[1]; else { run = { from: d[1], to: d[1], v: v }; parts.push(run); }
    });
    return parts.map(function (r) { return (r.from === r.to ? r.from.slice(0, 3) : r.from.slice(0, 3) + ' to ' + r.to.slice(0, 3)) + ' ' + (r.v === 'closed' ? 'closed' : r.v.replace('-', ' to ')); }).join(', ');
  }
  function shops() {
    var st = Y.state();
    body().innerHTML = '<section class="card"><h2>Shops and offices</h2><p class="muted">Addresses and opening hours, and the map pin clock-in will check against. The easiest way to set a pin is to stand in the shop and press “Use my location”.</p>' +
      '<ul class="alist">' + st.stores.map(function (x) {
        var kind = KINDS.filter(function (k) { return k[0] === x.kind; })[0];
        return '<li><div><b>' + esc(x.name) + '</b> <span class="chip">' + esc(kind ? kind[1] : x.kind) + '</span>' +
          '<div class="muted small">' + esc([x.address, x.postcode].filter(Boolean).join(', ') || 'No address yet') + '</div>' +
          '<div class="muted small">' + esc(hoursText(x.opening_hours)) + '</div>' +
          '<div class="muted small">' + (x.lat != null ? 'Pin set, ' + x.radius_m + ' m radius · <a target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps?q=' + encodeURIComponent(x.lat + ',' + x.lng) + '">check on a map</a>' : 'No map pin yet') + '</div></div>' +
          '<span class="grow"></span><button class="btn small" type="button" data-store="' + esc(x.id) + '">Edit</button></li>';
      }).join('') + '</ul></section>';
    body().onclick = function (e) { var b = e.target.closest('[data-store]'); if (b) storeForm(Y.state().stores.filter(function (x) { return x.id === b.getAttribute('data-store'); })[0]); };
  }
  function storeForm(x) {
    var h = x.opening_hours || {};
    Y.dialog('<form method="dialog" class="formgrid"><h2>' + esc(x.name) + '</h2>' +
      '<label>Type<select name="kind">' + KINDS.map(function (k) { return '<option value="' + k[0] + '"' + (x.kind === k[0] ? ' selected' : '') + '>' + k[1] + '</option>'; }).join('') + '</select></label>' +
      '<label>Address<input name="address" maxlength="200" value="' + esc(x.address || '') + '"></label>' +
      '<label>Postcode<input name="postcode" maxlength="10" value="' + esc(x.postcode || '') + '"></label>' +
      '<fieldset><legend>Opening hours <small class="muted">(empty means closed)</small></legend><div class="hours">' + DAYS.map(function (d) {
        var v = (h[d[0]] || '').split('-');
        return '<span>' + d[1].slice(0, 3) + '</span><input type="time" name="o_' + d[0] + '" value="' + esc(v[0] || '') + '" aria-label="' + d[1] + ' opens"><input type="time" name="c_' + d[0] + '" value="' + esc(v[1] || '') + '" aria-label="' + d[1] + ' closes">';
      }).join('') + '</div><button class="btn small ghost" type="button" data-x="copy">Copy Monday to every day</button></fieldset>' +
      '<fieldset><legend>Map pin for clock-in</legend><div class="two"><label>Latitude<input name="lat" inputmode="decimal" value="' + esc(x.lat == null ? '' : x.lat) + '"></label><label>Longitude<input name="lng" inputmode="decimal" value="' + esc(x.lng == null ? '' : x.lng) + '"></label></div>' +
      '<label>Radius (metres)<input name="radius" type="number" min="25" max="2000" value="' + esc(x.radius_m || 150) + '"><small class="muted">Clock-ins further away are allowed but flagged to the manager.</small></label>' +
      '<p><button class="btn small" type="button" data-x="here">Use my location</button></p></fieldset>' +
      (x.square_location_id ? '<p class="muted small">Linked to its Square location.</p>' : '') +
      '<p class="err" role="alert"></p><div class="actions"><button class="btn" value="close" formnovalidate>Close</button><button class="btn primary" type="submit">Save</button></div></form>', function (dl) {
      var f = dl.querySelector('form'), err = f.querySelector('.err');
      f.querySelector('[data-x="copy"]').onclick = function () { DAYS.forEach(function (d) { f['o_' + d[0]].value = f.o_mon.value; f['c_' + d[0]].value = f.c_mon.value; }); };
      f.querySelector('[data-x="here"]').onclick = function () {
        if (!navigator.geolocation) { Y.toast('This device can’t share its location'); return; }
        navigator.geolocation.getCurrentPosition(function (pos) { f.lat.value = pos.coords.latitude.toFixed(6); f.lng.value = pos.coords.longitude.toFixed(6); Y.toast('Location filled in. Press Save.'); },
          function () { Y.toast('Couldn’t get your location'); }, { enableHighAccuracy: true, timeout: 15000 });
      };
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'close') return;
        e.preventDefault(); err.textContent = '';
        var hours = {}, bad = '';
        DAYS.forEach(function (d) {
          var a = f['o_' + d[0]].value, b = f['c_' + d[0]].value;
          if (a && b) hours[d[0]] = a + '-' + b; else if (a || b) bad = 'Give both times for ' + d[1] + ', or neither.';
        });
        if (bad) { err.textContent = bad; return; }
        Y.api('store_save', { id: x.id, kind: f.kind.value, address: f.address.value, postcode: f.postcode.value, opening_hours: hours, lat: f.lat.value.trim(), lng: f.lng.value.trim(), radius_m: f.radius.value })
          .then(function (r) { Y.setStores(r.stores); dl.close(); Y.toast('Saved'); shops(); })
          .catch(function (x2) { err.textContent = x2.message; });
      });
    });
  }

  /* ---------- holiday rules ---------- */
  function rules() {
    var p = Y.state().policy;
    body().innerHTML = '<section class="card"><h2>Holiday rules</h2><p class="muted">From the managers’ manual. Time off uses these to warn managers; nothing is ever blocked.</p>' +
      '<form class="formgrid wide-form" id="pol">' +
      '<div class="two"><label>Full-time allowance (days a year)<input name="ft_days" type="number" min="0" max="60" step="0.5" value="' + esc(p.ft_days) + '"></label>' +
      '<label>A full-time week (days)<input name="ft_days_per_week" type="number" min="1" max="7" step="0.5" value="' + esc(p.ft_days_per_week) + '"></label></div>' +
      '<label>Ask by this day of the month before<input name="deadline_day" type="number" min="1" max="28" value="' + esc(p.deadline_day) + '"><small class="muted">Rotas are built by the 20th and published by the 25th.</small></label>' +
      '<div class="two"><label>Shops: most off at one shop<input name="max_off_store" type="number" min="1" max="20" value="' + esc(p.max_off_store) + '"></label>' +
      '<label>Shops: most off across all shops<input name="max_off_retail" type="number" min="0" max="50" value="' + esc(p.max_off_retail) + '"><small class="muted">0 means no limit.</small></label></div>' +
      '<div class="two"><label>Christmas blackout from (MM-DD)<input name="blackout_from" pattern="\\d{2}-\\d{2}" placeholder="12-20" value="' + esc(p.blackout_from || '') + '"></label>' +
      '<label>to (MM-DD)<input name="blackout_to" pattern="\\d{2}-\\d{2}" placeholder="01-07" value="' + esc(p.blackout_to || '') + '"></label></div>' +
      '<label>Reply to requests within (days)<input name="decide_within_days" type="number" min="1" max="60" value="' + esc(p.decide_within_days) + '"></label>' +
      '<label class="check"><input type="checkbox" name="office_bank_holidays"' + (p.office_bank_holidays ? ' checked' : '') + '> Bank holidays come out of office staff’s allowance <small class="muted">(when the office is shut on a day they’d usually work)</small></label>' +
      '<p class="err" role="alert"></p><div><button class="btn primary" type="submit">Save rules</button></div></form></section>';
    var f = body().querySelector('#pol');
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var out = {};
      ['ft_days', 'ft_days_per_week', 'deadline_day', 'max_off_store', 'max_off_retail', 'decide_within_days'].forEach(function (k) { out[k] = Number(f[k].value); });
      out.blackout_from = f.blackout_from.value.trim(); out.blackout_to = f.blackout_to.value.trim();
      out.office_bank_holidays = f.office_bank_holidays.checked;
      Y.api('policy_save', { policy: out }).then(function (r) { Y.setPolicy(r.policy); Y.toast('Rules saved'); })
        .catch(function (x) { f.querySelector('.err').textContent = x.message; });
    });
  }

  /* ---------- bank holidays ---------- */
  function bank() {
    var list = Y.state().bankHolidays, t = Y.today(), years = {};
    list.forEach(function (b) { (years[b.date.slice(0, 4)] = years[b.date.slice(0, 4)] || []).push(b); });
    body().innerHTML = '<section class="card"><h2>Bank holidays</h2><p class="muted">England and Wales. They show on every rota and calendar. Office staff are off on them; shops usually open. Check the official list on gov.uk each year.</p>' +
      Object.keys(years).sort().map(function (y) {
        return '<h3 class="eyebrow">' + y + '</h3><ul class="alist tight">' + years[y].map(function (b) {
          return '<li class="' + (b.date < t ? 'past' : '') + '"><b>' + esc(Y.niceDay(b.date)) + '</b><span class="muted">' + esc(b.name) + '</span><span class="grow"></span><button class="btn small ghost" type="button" data-rm="' + b.date + '" aria-label="Remove ' + esc(b.name) + '">Remove</button></li>';
        }).join('') + '</ul>';
      }).join('') +
      '<form class="formgrid inline-form" id="bh-add"><div class="two"><label>Date<input type="date" name="date" required></label><label>Name<input name="name" required maxlength="80" placeholder="For example, Coronation bank holiday"></label></div><div><button class="btn small primary" type="submit">Add bank holiday</button></div></form></section>';
    var b = body();
    b.onclick = function (e) {
      var x = e.target.closest('[data-rm]'); if (!x) return;
      if (!window.confirm('Remove this bank holiday?')) return;
      Y.api('bank_holidays', { remove: true, date: x.getAttribute('data-rm') }).then(function (r) { Y.setBankHolidays(r.bank_holidays); bank(); }).catch(function (er) { Y.toast(er.message); });
    };
    b.querySelector('#bh-add').addEventListener('submit', function (e) {
      e.preventDefault();
      Y.api('bank_holidays', { add: true, date: e.target.elements.namedItem('date').value, name: e.target.elements.namedItem('name').value }).then(function (r) { Y.setBankHolidays(r.bank_holidays); Y.toast('Added'); bank(); }).catch(function (er) { Y.toast(er.message); });
    });
  }

  /* ---------- working patterns ---------- */
  function work() {
    var st = Y.state(), secs = Y.sections();
    body().innerHTML = '<section class="card"><h2>Working patterns</h2><p class="muted">Days a week sets part-time holiday allowances (pro rata). Usual days show office staff as in on their team’s rota and work out how many days a holiday uses. Shop staff can leave usual days empty: their rota says when they work.</p>' +
      '<div class="scroll"><table class="grid wp"><thead><tr><th>Name</th><th>Pattern</th><th>Days a week</th><th>Usual days</th><th></th></tr></thead>' + secs.map(function (sec) {
        return '<tbody><tr class="sec"><th colspan="5">' + esc(sec.name) + '</th></tr>' + sec.people.map(function (p) {
          var w = st.work[p.id] || {}, u = w.usual_days || [];
          return '<tr data-id="' + esc(p.id) + '"><td><button class="link" type="button" data-person="' + esc(p.id) + '">' + esc(Y.name(p)) + '</button></td><td class="muted">' + esc(p.working_pattern || '–') + '</td>' +
            '<td><input type="number" min="0.5" max="7" step="0.5" value="' + esc(w.days_per_week != null ? Y.num(w.days_per_week) : '') + '" placeholder="' + (p.working_pattern === 'Full-time' ? esc(st.policy.ft_days_per_week || 5) : '') + '" aria-label="Days a week"></td>' +
            '<td><span class="daypick">' + WEEK.map(function (d) { return '<label><input type="checkbox" value="' + d + '"' + (u.indexOf(d) >= 0 ? ' checked' : '') + '><span>' + Y.DAY3[d].slice(0, 2) + '</span></label>'; }).join('') + '</span></td>' +
            '<td><button class="btn small" type="button" data-save>Save</button></td></tr>';
        }).join('') + '</tbody>';
      }).join('') + '</table></div></section>';
    body().onclick = function (e) {
      var b = e.target.closest('[data-save]'); if (!b) return;
      var tr = b.closest('tr'), id = tr.getAttribute('data-id'), dpw = tr.querySelector('input[type=number]').value;
      var ud = [].map.call(tr.querySelectorAll('.daypick input:checked'), function (x) { return +x.value; });
      b.disabled = true;
      Y.api('work_save', { employee_id: id, days_per_week: dpw === '' ? null : Number(dpw), usual_days: ud.length ? ud : null })
        .then(function (r) { Y.setWork(r.work); b.disabled = false; Y.toast('Saved'); })
        .catch(function (x) { b.disabled = false; Y.toast(x.message); });
    };
  }

  /* ---------- passcode ---------- */
  function lock() {
    body().innerHTML = '<section class="card"><h2>Change passcode</h2>' +
      '<p class="muted">At least 16 characters, with upper and lower case letters, a number and a symbol. Changing it locks every other device.</p>' +
      '<form id="cp" class="formgrid" style="margin-top:12px" autocomplete="off">' +
      '<label>Current passcode<input id="cp-old" type="password" autocomplete="current-password" required></label>' +
      '<label>New passcode<input id="cp-new" type="password" autocomplete="new-password" required></label>' +
      '<label>Type it again<input id="cp-new2" type="password" autocomplete="new-password" required></label>' +
      '<p id="cp-err" class="err" role="alert"></p>' +
      '<div><button class="btn primary" type="submit">Change passcode</button></div></form></section>';
    body().querySelector('#cp').addEventListener('submit', function (e) {
      e.preventDefault();
      var a = body().querySelector('#cp-new').value, b = body().querySelector('#cp-new2').value, err = body().querySelector('#cp-err');
      err.textContent = '';
      if (a !== b) { err.textContent = 'The new passcodes don’t match.'; return; }
      Y.api('change_passcode', { passcode: body().querySelector('#cp-old').value, new_passcode: a }).then(function () {
        e.target.reset(); Y.toast('Passcode changed');
      }).catch(function (x) { err.textContent = x.message; });
    });
  }

  /* ---------- logins and access ----------
   * Each person can have one login: their email and a password they choose from a one-time link. Nothing is
   * emailed: you copy the link and send it yourself. Levels: staff (themselves), manager (the rotas ticked
   * here and everyone who reports to them), HR (everyone, can edit profiles), admin (everything). */
  var LEVELS = [['staff', 'Staff', 'Their own page, rota, time off and hours'], ['manager', 'Manager', 'Also the rotas ticked below, and everyone who reports to them'], ['hr', 'HR', 'Everyone: profiles, time off, timesheets and payroll hours'], ['admin', 'Admin', 'Everything, including this Admin tab']];
  var acc = { data: null, q: '', level: '', loc: '' };
  function levelName(l) { var x = LEVELS.filter(function (z) { return z[0] === l; })[0]; return x ? x[1] : l; }
  function access() {
    var b = body();
    if (!acc.data) {
      b.innerHTML = '<div class="loading">Loading…</div>';
      Y.api('access_list').then(function (r) { acc.data = r; access(); }).catch(function (e) { b.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; });
      return;
    }
    var d = acc.data, byEmp = {}, now = Date.now();
    d.accounts.forEach(function (a) { byEmp[a.employee_id] = a; });
    var live = d.people.filter(function (p) { return p.active !== false && p.role_status !== 'Hiring'; });
    var stat = function (a) { return !a ? 'none' : a.status === 'off' ? 'off' : a.status === 'active' ? 'active' : 'invited'; };
    var n = { active: 0, invited: 0, none: 0, pay: 0 };
    live.forEach(function (p) { var k = stat(byEmp[p.id]); if (n[k] != null) n[k]++; });
    d.accounts.forEach(function (a) { if (a.pay_access && a.status !== 'off') n.pay++; });
    var q = acc.q.trim().toLowerCase();
    var rows = d.people.filter(function (p) {
      var a = byEmp[p.id];
      if (acc.level === 'none' ? !!a : acc.level && (!a || a.level !== acc.level)) return false;
      if (acc.loc && p.location !== acc.loc) return false;
      return !q || [p.full_name, p.preferred_name, p.job_title, p.location, a ? a.email : ''].join(' ').toLowerCase().indexOf(q) >= 0;
    }).sort(Y.byName);
    var locs = d.people.map(function (p) { return p.location; }).filter(Boolean).filter(function (x, i, arr) { return arr.indexOf(x) === i; }).sort();
    var groupsById = {}; Y.state().groups.forEach(function (g) { groupsById[g.id] = g; });
    var looks = function (a) {
      if (!a) return '<span class="muted">–</span>';
      if (a.level === 'hr' || a.level === 'admin') return 'Everyone';
      if (a.level === 'staff') return '<span class="muted">Themselves</span>';
      var g = (a.group_ids || []).map(function (id) { return groupsById[id] ? groupsById[id].name : null; }).filter(Boolean);
      return g.length ? esc(g.join(', ')) : '<span class="muted">Their reports only</span>';
    };
    var login = function (a) {
      var k = stat(a);
      if (k === 'none') return '<span class="muted">Not invited</span>';
      if (k === 'off') return '<span class="chip">Turned off</span>';
      if (k === 'invited') {
        var exp = a.invite_expires_at && Date.parse(a.invite_expires_at) < now;
        return (a.invite_kind === 'reset' ? 'Reset link sent ' : 'Invited ') + esc(Y.ago(a.updated_at || a.created_at || '')) + (exp ? ' <span class="chip bad">Link expired</span>' : '');
      }
      var reset = a.invite_kind === 'reset' && a.invite_expires_at && Date.parse(a.invite_expires_at) > now;
      return a.last_sign_in_at ? 'Signed in ' + esc(Y.ago(a.last_sign_in_at)) + (reset ? ' <span class="chip warn">Reset link out</span>' : '') : 'Password set';
    };
    b.innerHTML = '<section class="card"><div class="card-head"><h2>Logins and access</h2></div>' +
      '<p class="muted">Everyone signs in with their email and a password they choose. You pick what each person can see: managers only see the rotas you tick for them and the people who report to them. Nothing is emailed: you copy each person’s link and send it to them yourself.</p>' +
      '<div class="tiles">' + tile('Signed in', n.active, 'have set a password') + tile('Invited', n.invited, 'link sent, no password yet', n.invited ? 'warn' : '') +
      tile('Not invited', n.none, 'current staff without a login') + tile('Can see pay', n.pay, 'admins only, switched on with the passcode') + '</div>' +
      '<div class="bar acc-bar"><input type="search" id="acc-q" placeholder="Search people or emails" value="' + esc(acc.q) + '" aria-label="Search">' +
      '<select id="acc-level" aria-label="Level"><option value="">All levels</option>' + LEVELS.map(function (l) { return '<option value="' + l[0] + '"' + (acc.level === l[0] ? ' selected' : '') + '>' + l[1] + '</option>'; }).join('') +
      '<option value="none"' + (acc.level === 'none' ? ' selected' : '') + '>No login</option></select>' +
      '<select id="acc-loc" aria-label="Shop or office"><option value="">All shops and offices</option>' + locs.map(function (l) { return '<option' + (acc.loc === l ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join('') + '</select></div>' +
      '<div class="scroll"><table class="grid acc"><thead><tr><th>Name</th><th>Access</th><th>Looks after</th><th>Login</th><th>Pay</th><th></th></tr></thead><tbody>' +
      rows.map(function (p) {
        var a = byEmp[p.id], you = a && d.you && d.you.account_id === a.id, leaver = p.active === false;
        return '<tr' + (leaver ? ' class="past"' : '') + '><td><div class="acc-who">' + Y.avatar(p) + '<div><b>' + esc(p.full_name || Y.name(p)) + '</b>' + (you ? ' <span class="muted small">(you)</span>' : '') +
          (p.preferred_name && p.full_name && p.full_name.toLowerCase().indexOf(p.preferred_name.toLowerCase()) !== 0 ? ' <span class="muted small">goes by ' + esc(p.preferred_name) + '</span>' : '') +
          '<div class="muted small">' + esc([p.job_title, p.location].filter(Boolean).join(' · ')) + (leaver ? ' · left' : '') + '</div>' + (a ? '<div class="muted small">' + esc(a.email) + '</div>' : '') + '</div></div></td>' +
          '<td>' + (a ? '<span class="chip lv-' + a.level + '">' + esc(levelName(a.level)) + '</span>' : '<span class="muted">–</span>') + '</td>' +
          '<td>' + looks(a) + '</td><td>' + login(a) + '</td>' +
          '<td>' + (a && a.pay_access ? '<span class="chip warn">Can see</span>' : '<span class="muted">No</span>') + '</td>' +
          '<td class="r">' + (you ? '' : a ? '<button class="btn small" type="button" data-acc="' + esc(p.id) + '">Change</button>'
            : leaver ? '' : '<button class="btn small primary" type="button" data-acc="' + esc(p.id) + '">Invite</button>') + '</td></tr>';
      }).join('') + '</tbody></table></div>' + (rows.length ? '' : '<p class="muted">No one matches.</p>') + '</section>' +
      '<section class="card"><h2>Who sees what</h2><div class="scroll"><table class="grid who-sees"><thead><tr><th></th><th>Staff</th><th>Manager</th><th>HR</th><th>Admin</th></tr></thead><tbody>' +
      [['Their own page, rota, time off and hours', 'Yes', 'Yes', 'Yes', 'Yes'],
        ['People: name, photo, role, shop, work email, manager, birthday', 'Yes', 'Yes', 'Yes', 'Yes'],
        ['Rotas', 'Their own, once published', 'Theirs to build and publish', 'Every rota, to read', 'Every rota'],
        ['Time off requests, sickness, timesheets', 'Their own', 'Their team', 'Everyone', 'Everyone'],
        ['Phone numbers and emergency contacts', 'Their own', 'Their team', 'Everyone', 'Everyone'],
        ['Edit anyone’s profile', 'Their own details only', 'Their own details only', 'Yes', 'Yes'],
        ['Payroll hours', 'No', 'No', 'Yes', 'Yes'],
        ['Pay and rates', 'No', 'No', 'No', 'Only admins you switch it on for']].map(function (r) {
        return '<tr><th>' + esc(r[0]) + '</th>' + r.slice(1).map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div><p class="muted small">Bank details, NI numbers, passports and new-starter documents stay in Zite.</p></section>';
    var qT = null, qi = b.querySelector('#acc-q');
    qi.oninput = function () { clearTimeout(qT); qT = setTimeout(function () { acc.q = qi.value; access(); var x = body().querySelector('#acc-q'); x.focus(); x.setSelectionRange(x.value.length, x.value.length); }, 150); };
    b.querySelector('#acc-level').onchange = function (e) { acc.level = e.target.value; access(); };
    b.querySelector('#acc-loc').onchange = function (e) { acc.loc = e.target.value; access(); };
    b.onclick = function (e) {
      var x = e.target.closest('[data-acc]'); if (!x) return;
      var pid = x.getAttribute('data-acc'), p = d.people.filter(function (z) { return z.id === pid; })[0];
      accessForm(p, byEmp[pid]);
    };
  }
  function tile(label, big, small, cls) {
    return '<div class="tile ' + (cls || '') + '"><span class="eyebrow">' + esc(label) + '</span><b>' + esc(String(big)) + '</b><span class="muted small">' + esc(small) + '</span></div>';
  }
  // A guess for someone new: shop managers and supervisors manage their shop's rota.
  function guessLevel(p) { return /\b(manager|supervisor|lead|head)\b/i.test(p.job_title || '') ? 'manager' : 'staff'; }
  function accessForm(p, a) {
    var st = Y.state(), full = st.byId[p.id] || p, isNew = !a, admin = a && a.level === 'admin';
    var lv = a ? a.level : guessLevel(p);
    var groups = a ? (a.group_ids || []).slice() : lv === 'manager' ? Y.rotaGroupsFor(full).map(function (g) { return g.id; }) : [];
    var email = a ? a.email : (p.work_email || full.work_email || '');
    var levels = LEVELS.filter(function (l) { return l[0] !== 'admin' || passcode(); });
    var locked = admin && !passcode();
    Y.dialog('<form method="dialog" class="formgrid wide accform"><h2>' + (isNew ? 'Give ' + esc(Y.first(p)) + ' a login' : esc(Y.name(p)) + '’s login') + '</h2>' +
      '<p class="muted small">' + esc([p.job_title, p.location].filter(Boolean).join(' · ')) + '</p>' +
      (locked ? '<p class="note">Only the admin passcode can change an admin’s login.</p>' : '') +
      '<label>Email they sign in with<input type="email" name="email" required maxlength="200" value="' + esc(email) + '"' + (locked ? ' disabled' : '') + '></label>' +
      (isNew && !email ? '<p class="muted small">There’s no work email on their profile. Use whichever email they’ll remember.</p>' : '') +
      '<fieldset><legend>What they can see</legend>' + levels.map(function (l) {
        return '<label class="check radio"><input type="radio" name="level" value="' + l[0] + '"' + (lv === l[0] ? ' checked' : '') + (locked ? ' disabled' : '') + '><span><b>' + l[1] + '</b><small class="muted">' + esc(l[2]) + '</small></span></label>';
      }).join('') + '</fieldset>' +
      '<fieldset class="acc-groups"><legend>Rotas they look after</legend><p class="muted small">They build and publish these rotas, decide their time off and sign their timesheets.</p><div class="checks col">' +
      st.groups.map(function (g) {
        return '<label class="check"><input type="checkbox" name="g" value="' + esc(g.id) + '"' + (groups.indexOf(g.id) >= 0 ? ' checked' : '') + (locked ? ' disabled' : '') + '> ' + esc(g.name) + '</label>';
      }).join('') + '</div></fieldset>' +
      (passcode() && a ? '<fieldset class="acc-pay"><legend>Pay</legend><label class="check"><input type="checkbox" name="pay"' + (a.pay_access ? ' checked' : '') + '> Can open Pay <small class="muted">(admins only; Pay stays locked and empty until its security is in place)</small></label></fieldset>' : '') +
      '<div class="acc-link" hidden></div>' +
      '<p class="err" role="alert"></p>' +
      '<div class="actions">' + (a && !locked ? (a.status === 'off' ? '<button class="btn" type="button" data-x="on">Turn login on</button>'
        : '<button class="btn danger-text" type="button" data-x="off">Turn login off</button>' + (a.status === 'active' ? '<button class="btn" type="button" data-x="reset">Password reset link</button>' : '<button class="btn" type="button" data-x="again">New invite link</button>')) + '<span class="grow"></span>' : '') +
      '<button class="btn" value="close" formnovalidate>Close</button>' + (locked ? '' : '<button class="btn primary" type="submit">' + (isNew ? 'Make invite link' : 'Save') + '</button>') + '</div></form>', function (dl) {
      dl.classList.add('wide');
      var f = dl.querySelector('form'), err = f.querySelector('.err');
      function level() { var c = f.querySelector('input[name="level"]:checked'); return c ? c.value : 'staff'; }
      function paintLevel() {
        var l = level();
        f.querySelector('.acc-groups').hidden = l !== 'manager';
        var pay = f.querySelector('.acc-pay'); if (pay) pay.hidden = l !== 'admin';
        if (l === 'manager' && !f.querySelector('input[name="g"]:checked')) {
          Y.rotaGroupsFor(full).forEach(function (g) { var box = f.querySelector('input[name="g"][value="' + g.id + '"]'); if (box) box.checked = true; });
        }
      }
      f.addEventListener('change', function (e) { if (e.target.name === 'level') paintLevel(); });
      paintLevel();
      function busy(on) { Array.prototype.forEach.call(f.querySelectorAll('button'), function (x) { x.disabled = on; }); }
      function picked() { return Array.prototype.map.call(f.querySelectorAll('input[name="g"]:checked'), function (x) { return x.value; }); }
      function showLink(code, expires, kind) {
        var url = location.origin + '/#invite=' + code, box = f.querySelector('.acc-link');
        box.hidden = false;
        box.innerHTML = '<p><b>' + (kind === 'reset' ? 'Send ' + esc(Y.first(p)) + ' this link to choose a new password.' : 'Send ' + esc(Y.first(p)) + ' this link to set their password.') + '</b> It works once, until ' + esc(Y.niceDay(expires.slice(0, 10))) + '. Anyone with the link can use it, so send it only to them.</p>' +
          '<div class="copyrow"><input type="text" readonly value="' + esc(url) + '" aria-label="Link"><button class="btn small primary" type="button" data-x="copy">Copy</button></div>';
        var inp = box.querySelector('input'); inp.focus(); inp.select();
        box.querySelector('[data-x="copy"]').onclick = function () {
          var done = function () { Y.toast('Link copied'); };
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, function () { inp.select(); document.execCommand('copy'); done(); });
          else { inp.select(); document.execCommand('copy'); done(); }
        };
        acc.data = null;   // the list reloads when the dialog closes
      }
      dl.addEventListener('close', function () { if (!acc.data && s.sec === 'access') access(); });
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'close') return;
        e.preventDefault(); err.textContent = '';
        var l = level(), g = l === 'manager' ? picked() : [];
        busy(true);
        var call = isNew
          ? Y.api('access_invite', { employee_id: p.id, email: f.email.value, level: l, group_ids: g }).then(function (r) { a = r.account; showLink(r.code, r.expires_at, 'invite'); })
          : Y.api('access_save', Object.assign({ account_id: a.id, level: l, group_ids: g, email: f.email.value }, passcode() && f.pay ? { pay_access: l === 'admin' && f.pay.checked } : {}))
            .then(function () { acc.data = null; Y.toast('Saved'); dl.close(); });
        call.catch(function (x) { err.textContent = x.message; }).then(function () { busy(false); });
      });
      f.addEventListener('click', function (e) {
        var x = e.target.closest('[data-x]'); if (!x || !a) return;
        var act = x.getAttribute('data-x');
        if (act === 'copy') return;
        err.textContent = '';
        if (act === 'off' && !window.confirm('Turn off ' + Y.name(p) + '’s login? They’re signed out everywhere straight away. You can turn it back on later.')) return;
        busy(true);
        var call = act === 'reset' ? Y.api('access_reset', { account_id: a.id }).then(function (r) { showLink(r.code, r.expires_at, 'reset'); })
          : act === 'again' ? Y.api('access_invite', { employee_id: p.id, email: f.email.value, level: level(), group_ids: level() === 'manager' ? picked() : [] }).then(function (r) { a = r.account; showLink(r.code, r.expires_at, 'invite'); })
          : Y.api('access_save', { account_id: a.id, off: act === 'off' }).then(function () { acc.data = null; Y.toast(act === 'off' ? 'Login turned off' : 'Login turned on'); dl.close(); });
        call.catch(function (z) { err.textContent = z.message; }).then(function () { busy(false); });
      });
    });
  }

  /* ---------- coming next ---------- */
  function next() {
    var items = [
      ['Pay', 'Pay for the two people allowed to see it', 'Rates and salaries only once its security is in place and checked: its own encryption key, a 2-step code to open it, every look logged, nothing kept on phones.'],
      ['Phones', 'iPhone and Android apps', 'The same app, installed from the stores, with shift reminders.'],
      ['Clock-in', 'Reminders and clock-in places', 'A nudge 30 minutes before a shift, and extra places to clock in (like London Fields for stock runs).']
    ];
    body().innerHTML = '<section class="card"><h2>Coming next</h2><ul class="alist">' + items.map(function (x) {
      return '<li><div><span class="eyebrow">' + esc(x[0]) + '</span><div><b>' + esc(x[1]) + '</b></div><div class="muted small">' + esc(x[2]) + '</div></div></li>';
    }).join('') + '</ul></section>';
  }

  Y.tabs.admin = { render: render };
})();
