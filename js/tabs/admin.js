/* Admin: how the company is set up.
 *  Teams and rotas   each shop and team: what kind of rota it has and who's on it.
 *  Shops and offices  address, opening hours and the map pin for clock-in.
 *  Holiday rules      the managers' manual rules the Time off checks use.
 *  Bank holidays      England and Wales, editable.
 *  Working patterns   days a week and usual days, for part-time allowances and office rotas.
 *  Passcode, and what's coming next. */
(function () {
  'use strict';
  var Y = window.Y2K, esc = Y.esc;
  var s = { sec: 'teams', groups: null };
  var view;
  var SECS = [['teams', 'Teams and rotas'], ['shops', 'Shops and offices'], ['rules', 'Holiday rules'], ['bank', 'Bank holidays'], ['work', 'Working patterns'], ['lock', 'Passcode'], ['next', 'Coming next']];
  var MODES = [['shifts', 'Shifts', 'Shift times, built in the Builder or Planner. For shops.'], ['days', 'Days in', 'Tap who’s in each day. For teams with set hours, like stock.'], ['none', 'Time off only', 'No shifts: shows usual days, bank holidays and time off, so you can see who’s off.']];
  var WEEK = [1, 2, 3, 4, 5, 6, 0];

  function render(el) {
    view = el;
    var q = Y.hashQuery();
    if (SECS.some(function (x) { return x[0] === q.sec; })) s.sec = q.sec;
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
    ({ teams: teams, shops: shops, rules: rules, bank: bank, work: work, lock: lock, next: next })[s.sec]();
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

  /* ---------- coming next ---------- */
  function next() {
    var items = [
      ['Phase 4', 'Logins and access levels', 'Everyone signs in with their email. You set who’s a manager or HR here. Staff see My page; managers see their team; pay stays with the two people allowed to see it.'],
      ['Phase 5', 'Clock in and out', 'Staff clock in on their phone at the shop. It works without signal and uploads later; clock-ins away from the pin are allowed but flagged; 5 minutes’ grace for lateness.'],
      ['Phase 5', 'Weekly timesheets', 'Built from clock-ins, rota hours against hours worked, signed off by each manager every week.'],
      ['Phase 6', 'Payroll export', 'Month end in our own template, adding up the signed-off weeks. Hours only.'],
      ['Phase 7', 'Pay, and the phone app', 'Pay rates only once security is checked (encryption, two-step sign-in, view logging), then iPhone and Android apps.']
    ];
    body().innerHTML = '<section class="card"><h2>Coming next</h2><ul class="alist">' + items.map(function (x) {
      return '<li><div><span class="eyebrow">' + esc(x[0]) + '</span><div><b>' + esc(x[1]) + '</b></div><div class="muted small">' + esc(x[2]) + '</div></div></li>';
    }).join('') + '</ul></section>';
  }

  Y.tabs.admin = { render: render };
})();
