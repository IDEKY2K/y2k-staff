/* Admin: how the company is set up. None of it is fixed in code: each part is saved here, over a preset that
 * is how the company works today, and every page picks up a change by itself (no developer, no redeploy).
 *  Shops and offices   add, rename, reorder and archive places: address, opening hours, clock-in pin.
 *  Teams and rotas     each shop and team: what kind of rota it has, who's on it and where it's based.
 *  Job titles          which titles put someone on their shop's rota, and which count as managers.
 *  Holiday rules       the managers' manual rules the Time off checks use.
 *  Kinds of time off   names, short codes, paid or unpaid, and which come out of the allowance.
 *  Bank holidays       England and Wales, kept up to date from GOV.UK.
 *  Working patterns    days a week, usual days and office teams' set hours.
 *  Clock-in            when someone counts as late, missed clock-outs, the radius for new places.
 *  Profiles            skills, and what people can change about themselves.
 *  Form updates        HR fields the Zite form disagreed on (held back, accept or keep), and new starters to check.
 *                      HR see this section only.
 *  Logins and access   who can sign in, at what level, and which rotas each manager looks after.
 *  Passcode (the admin passcode only), and what's coming next. */
(function () {
  'use strict';
  var Y = window.Y2K, esc = Y.esc;
  var s = { sec: 'shops', groups: null };
  var view;
  var ALL_SECS = [['shops', 'Shops and offices'], ['teams', 'Teams and rotas'], ['roles', 'Job titles'], ['rules', 'Holiday rules'], ['leave', 'Kinds of time off'],
    ['bank', 'Bank holidays'], ['work', 'Working patterns'], ['clock', 'Clock-in'], ['profile', 'Profiles'], ['forms', 'Form updates'], ['access', 'Logins and access'], ['lock', 'Passcode'], ['next', 'Coming next']];
  var SECS = ALL_SECS;
  // Shops build a rota each month; office teams work set hours (saved as "none", or "days" from before).
  var MODES = [['shifts', 'Shop rota', 'Shifts built each month in the Builder or Planner, then published. For shops.'], ['office', 'Set hours', 'Everyone works set hours each week, and a day that’s different is changed on the rota. For office teams.']];
  function modeOf(g) { return g.rota_mode === 'shifts' ? 'shifts' : 'office'; }
  var WEEK = [1, 2, 3, 4, 5, 6, 0];

  function passcode() { return Y.me().via === 'passcode'; }
  function render(el) {
    view = el; s.groups = null; dirty(false);
    view.oninput = view.onchange = function (e) { if (e.target.closest('#a-body form')) dirty(true); };
    var q = Y.hashQuery();
    var hrOnly = Y.rank() < 3;
    SECS = ALL_SECS.filter(function (x) { return hrOnly ? x[0] === 'forms' : (x[0] !== 'lock' || passcode()); });
    if (SECS.some(function (x) { return x[0] === q.sec; })) s.sec = q.sec;
    if (!SECS.some(function (x) { return x[0] === s.sec; })) s.sec = SECS[0][0];
    view.innerHTML = '<div class="admin"><nav class="admin-nav" aria-label="Admin sections">' + SECS.map(function (x) {
      return '<button type="button" data-sec="' + x[0] + '"' + (x[0] === s.sec ? ' aria-current="page"' : '') + '>' + esc(x[1]) + '</button>';
    }).join('') + '</nav><div id="a-body" class="admin-body"></div></div>';
    view.querySelector('.admin-nav').onclick = function (e) {
      var b = e.target.closest('[data-sec]'); if (!b) return;
      if (Y.leaving && !Y.leaving()) return;
      dirty(false);
      s.sec = b.getAttribute('data-sec');
      Array.prototype.forEach.call(view.querySelectorAll('.admin-nav button'), function (x) { x.removeAttribute('aria-current'); if (x === b) x.setAttribute('aria-current', 'page'); });
      history.replaceState(null, '', '#admin?sec=' + s.sec);
      paint();
    };
    paint();
  }
  function body() { return view.querySelector('#a-body'); }
  function paint() {
    body().onclick = null;
    ({ shops: shops, teams: teams, roles: roles, rules: rules, leave: leaveKinds, bank: bank, work: work, clock: clock, profile: profile, forms: forms, access: access, lock: lock, next: next })[s.sec]();
  }

  /* ---------- shared bits ---------- */
  // Changes typed here but not saved yet: the app doesn't redraw over them by itself, and asks before you leave.
  function dirty(on) { Y.leaving = on ? function () { return window.confirm('You have changes here that aren’t saved. Leave without saving?'); } : null; }
  function busyOn(f, on) { Array.prototype.forEach.call(f.querySelectorAll('button'), function (x) { x.disabled = on; }); }
  // The preset for an area (how the company worked when this was built), as a copy to fill a form with.
  function presetOf(key) { var p = Y.state().presets; return p && p[key] ? JSON.parse(JSON.stringify(p[key])) : null; }
  function presetBtn(pre) { return pre ? '<button class="btn ghost" type="button" data-x="preset">Back to the preset</button>' : ''; }
  function presetFilled() { dirty(true); Y.toast('The preset is filled in. Press Save to use it.'); }
  // Save one area of settings. Every page uses it straight away, and other people's pages within a few minutes.
  function saveSettings(key, value, f, msg, after) {
    var err = f.querySelector('.err'); err.textContent = '';
    busyOn(f, true);
    Y.api('settings_save', { key: key, value: value }).then(function (r) {
      busyOn(f, false); dirty(false); Y.setSettings(r.settings); Y.toast(msg || 'Saved'); if (after) after(r);
    }).catch(function (x) { busyOn(f, false); err.textContent = x.message; });
  }
  /* A list of words or titles as tags: type one and press Enter (or a comma) to add it, × to take it off. */
  function tagHtml(t) { return '<span class="tag" data-v="' + esc(t) + '">' + esc(t) + '<button type="button" aria-label="Take off ' + esc(t) + '">×</button></span>'; }
  function tagBox(name, list, label, hint) {
    return '<div class="field"><span class="flabel" id="tl-' + name + '">' + esc(label) + '</span><div class="tags" data-tags="' + name + '">' + (list || []).map(tagHtml).join('') +
      '<input type="text" maxlength="60" aria-labelledby="tl-' + name + '" placeholder="Add, then press Enter" autocomplete="off"></div>' + (hint ? '<small class="muted">' + esc(hint) + '</small>' : '') + '</div>';
  }
  function tagValues(box) {
    var out = Array.prototype.map.call(box.querySelectorAll('.tag'), function (t) { return t.getAttribute('data-v'); });
    var v = box.querySelector('input').value.trim();
    if (v && !out.some(function (x) { return x.toLowerCase() === v.toLowerCase(); })) out.push(v);
    return out;
  }
  function tagsOf(root, name) { return tagValues(root.querySelector('[data-tags="' + name + '"]')); }
  function setTags(root, name, list) {
    var box = root.querySelector('[data-tags="' + name + '"]'), inp = box.querySelector('input');
    Array.prototype.forEach.call(box.querySelectorAll('.tag'), function (t) { t.remove(); });
    inp.value = '';
    (list || []).forEach(function (t) { inp.insertAdjacentHTML('beforebegin', tagHtml(t)); });
  }
  function wireTags(root, onChange) {
    Array.prototype.forEach.call(root.querySelectorAll('.tags'), function (box) {
      var inp = box.querySelector('input');
      function add() {
        var v = inp.value.replace(/,/g, ' ').trim().replace(/\s+/g, ' ');
        inp.value = '';
        if (!v) return;
        var had = Array.prototype.some.call(box.querySelectorAll('.tag'), function (t) { return t.getAttribute('data-v').toLowerCase() === v.toLowerCase(); });
        if (!had) { inp.insertAdjacentHTML('beforebegin', tagHtml(v)); dirty(true); if (onChange) onChange(); }
      }
      inp.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } });
      inp.addEventListener('blur', add);
      box.addEventListener('click', function (e) {
        var b = e.target.closest('.tag button');
        if (b) { b.parentNode.remove(); dirty(true); if (onChange) onChange(); inp.focus(); return; }
        if (e.target === box) inp.focus();
      });
    });
  }

  /* ---------- shops and offices ----------
   * Adding a place makes it usable everywhere straight away; a shop also gets its own rota. Renaming renames it on
   * everyone's profile. A place can only be archived once nobody is based there; its history is kept. */
  var DAYS = [['mon', 'Monday'], ['tue', 'Tuesday'], ['wed', 'Wednesday'], ['thu', 'Thursday'], ['fri', 'Friday'], ['sat', 'Saturday'], ['sun', 'Sunday']];
  var KINDS = [['store', 'Shop', 'Gets its own rota: shop-floor staff based here are on it by their job title, and the shop rules apply to their time off.'],
    ['head_office', 'Head office', 'Where the office teams are based.'],
    ['wholesale', 'Wholesale or other office', 'Anywhere else people work from.']];
  function kindName(k) { var x = KINDS.filter(function (z) { return z[0] === k; })[0]; return x ? x[1] : k; }
  function hoursText(h) {
    if (!h) return 'Opening hours not set';
    var parts = [], run = null;
    DAYS.forEach(function (d) {
      var v = h[d[0]] || 'closed';
      if (run && run.v === v) run.to = d[1]; else { run = { from: d[1], to: d[1], v: v }; parts.push(run); }
    });
    return parts.map(function (r) { return (r.from === r.to ? r.from.slice(0, 3) : r.from.slice(0, 3) + ' to ' + r.to.slice(0, 3)) + ' ' + (r.v === 'closed' ? 'closed' : r.v.replace('-', ' to ')); }).join(', ');
  }
  function byOrder(a, b) { return ((a.sort || 0) - (b.sort || 0)) || (a.name < b.name ? -1 : 1); }
  // Every change to places comes back with all the places and the rotas, so the whole app follows it.
  function placeCall(action, payload) {
    return Y.api(action, payload).then(function (r) { Y.setStores(r.stores); Y.setGroups(r.groups); s.groups = null; return r; });
  }
  function shops(focus) {
    var st = Y.state(), all = st.storesAll.slice().sort(byOrder);
    var open = all.filter(function (x) { return x.active !== false; }), shut = all.filter(function (x) { return x.active === false; });
    var based = {}, also = {};
    st.employees.forEach(function (p) {
      if (!Y.live(p)) return;
      if (p.location) based[p.location] = (based[p.location] || 0) + 1;
      (p.additional_locations || []).forEach(function (n) { if (n !== p.location) also[n] = (also[n] || 0) + 1; });
    });
    var who = function (x) {
      var n = based[x.name] || 0, m = also[x.name] || 0;
      return (n ? n + (n === 1 ? ' person' : ' people') + ' based here' : 'Nobody based here') + (m ? ', ' + m + ' more also work here' : '');
    };
    var row = function (x, i) {
      return '<li data-id="' + esc(x.id) + '"><div>' + Y.swatch(Y.placeColour(x.id)) + '<b>' + esc(x.name) + '</b> <span class="chip">' + esc(kindName(x.kind)) + '</span>' +
        '<div class="muted small">' + esc([x.address, x.postcode].filter(Boolean).join(', ') || 'No address yet') + '</div>' +
        '<div class="muted small">' + esc(hoursText(x.opening_hours)) + '</div>' +
        '<div class="muted small">' + (x.lat != null ? 'Pin set, ' + esc(x.radius_m) + ' m radius · <a target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps?q=' + encodeURIComponent(x.lat + ',' + x.lng) + '">check on a map</a>' : 'No map pin yet') + ' · ' + esc(who(x)) + '</div></div>' +
        '<span class="grow"></span><span class="ord"><button class="btn small ghost" type="button" data-mv="-1" aria-label="Move ' + esc(x.name) + ' up"' + (i ? '' : ' disabled') + '>↑</button>' +
        '<button class="btn small ghost" type="button" data-mv="1" aria-label="Move ' + esc(x.name) + ' down"' + (i < open.length - 1 ? '' : ' disabled') + '>↓</button></span>' +
        '<button class="btn small" type="button" data-store="' + esc(x.id) + '">Edit</button></li>';
    };
    body().innerHTML = '<section class="card"><div class="card-head"><h2>Shops and offices</h2><span class="grow"></span><button class="btn small primary" type="button" data-x="new">Add a shop or office</button></div>' +
      '<p class="muted">Every place people work. A new one is ready straight away in profiles, the Rota and Time off tabs and clock-in, and a shop gets its own rota. Renaming a place renames it on everyone’s profile too. Shops are listed everywhere in this order.</p>' +
      '<ul class="alist places">' + open.map(row).join('') + '</ul>' +
      (shut.length ? '<h3 class="eyebrow">Archived</h3><ul class="alist">' + shut.map(function (x) {
        return '<li class="archived"><div><b>' + esc(x.name) + '</b> <span class="chip">' + esc(kindName(x.kind)) + '</span><div class="muted small">Hidden everywhere. Its rotas, time off and history are kept.</div></div>' +
          '<span class="grow"></span><button class="btn small" type="button" data-restore="' + esc(x.id) + '">Restore</button></li>';
      }).join('') + '</ul>' : '') +
      '<p class="muted small">New starters choose where they work on the Zite form. If that form has a list of shops, add a new shop there too, with the same name.</p></section>';
    if (focus) { var fb = body().querySelector('[data-id="' + focus[0] + '"] [data-mv="' + focus[1] + '"]'); if (fb && !fb.disabled) fb.focus(); }
    body().onclick = function (e) {
      var t = e.target.closest('[data-x="new"],[data-store],[data-mv],[data-restore]'); if (!t) return;
      if (t.hasAttribute('data-store')) { storeForm(Y.placeOf(t.getAttribute('data-store'))); return; }
      if (t.getAttribute('data-x') === 'new') { storeForm(null); return; }
      t.disabled = true;
      if (t.hasAttribute('data-restore')) {
        placeCall('store_archive', { id: t.getAttribute('data-restore'), active: true }).then(function () { Y.toast('Restored'); shops(); })
          .catch(function (x) { t.disabled = false; Y.toast(x.message); });
        return;
      }
      var ids = open.map(function (x) { return x.id; }), id = t.closest('li').getAttribute('data-id'), i = ids.indexOf(id), j = i + Number(t.getAttribute('data-mv'));
      if (i < 0 || j < 0 || j >= ids.length) return;
      ids.splice(j, 0, ids.splice(i, 1)[0]);
      placeCall('store_order', { ids: ids.concat(shut.map(function (x) { return x.id; })) }).then(function () { shops([id, t.getAttribute('data-mv')]); })
        .catch(function (x) { t.disabled = false; Y.toast(x.message); });
    };
  }
  function storeForm(x) {
    var isNew = !x, set = Y.state().settings || {};
    x = x || { kind: 'store', radius_m: (set.clock && set.clock.default_radius_m) || 150 };
    var h = x.opening_hours || {};
    Y.dialog('<form method="dialog" class="formgrid"><h2>' + (isNew ? 'Add a shop or office' : esc(x.name)) + '</h2>' +
      '<label>Name<input name="name" required minlength="2" maxlength="60" autocomplete="off" value="' + esc(x.name || '') + '">' + (isNew ? '' : '<small class="muted">Renaming it renames it on everyone’s profile and on its rota.</small>') + '</label>' +
      '<fieldset><legend>What it is</legend>' + KINDS.map(function (k) {
        return '<label class="check radio"><input type="radio" name="kind" value="' + k[0] + '"' + (x.kind === k[0] ? ' checked' : '') + '><span><b>' + esc(k[1]) + '</b><small class="muted">' + esc(k[2]) + '</small></span></label>';
      }).join('') + '</fieldset>' +
      (isNew || !(Y.state().settings || {}).colours ? '' : '<label>Colour<span class="colour-row"><input name="colour" type="color" value="' + esc(Y.placeColour(x.id) || '#7e3339') + '"><button class="btn small ghost" type="button" data-x="colour0">Back to the logo colour</button></span>' +
        '<small class="muted">Shows on its rota, the Today page, people’s initials and the time off calendar.</small></label>') +
      '<label>Address<input name="address" maxlength="200" value="' + esc(x.address || '') + '"></label>' +
      '<label>Postcode<input name="postcode" maxlength="10" value="' + esc(x.postcode || '') + '"></label>' +
      '<fieldset><legend>Opening hours <small class="muted">(empty means closed)</small></legend><div class="hours">' + DAYS.map(function (d) {
        var v = (h[d[0]] || '').split('-');
        return '<span>' + d[1].slice(0, 3) + '</span><input type="time" name="o_' + d[0] + '" value="' + esc(v[0] || '') + '" aria-label="' + d[1] + ' opens"><input type="time" name="c_' + d[0] + '" value="' + esc(v[1] || '') + '" aria-label="' + d[1] + ' closes">';
      }).join('') + '</div><button class="btn small ghost" type="button" data-x="copy">Copy Monday to every day</button></fieldset>' +
      '<fieldset><legend>Map pin for clock-in</legend><div class="two"><label>Latitude<input name="lat" inputmode="decimal" value="' + esc(x.lat == null ? '' : x.lat) + '"></label><label>Longitude<input name="lng" inputmode="decimal" value="' + esc(x.lng == null ? '' : x.lng) + '"></label></div>' +
      '<label>Radius (metres)<input name="radius" type="number" min="25" max="2000" value="' + esc(x.radius_m || 150) + '"><small class="muted">Clock-ins further away are allowed but flagged to the manager.</small></label>' +
      '<p><button class="btn small" type="button" data-x="here">Use my location</button> <small class="muted">The easiest way: stand in the shop and press this.</small></p></fieldset>' +
      '<label>Square location id <small class="muted">(optional)</small><input name="square" maxlength="32" autocomplete="off" placeholder="Like L1A2B3C4D5E6F" value="' + esc(x.square_location_id || '') + '"></label>' +
      '<p class="err" role="alert"></p><div class="actions">' + (isNew ? '' : '<button class="btn danger-text" type="button" data-x="archive">Archive</button><span class="grow"></span>') +
      '<button class="btn" value="close" formnovalidate>Close</button><button class="btn primary" type="submit">' + (isNew ? 'Add' : 'Save') + '</button></div></form>', function (dl) {
      var f = dl.querySelector('form'), err = f.querySelector('.err');
      if (isNew) f.elements.namedItem('name').focus();
      var colour0 = isNew ? '' : Y.placeColour(x.id).toLowerCase(), colourReset = false;
      var cb = f.querySelector('[data-x="colour0"]');
      if (cb) { cb.onclick = function () { colourReset = true; f.colour.value = Y.placeColour(x.id, true); }; f.colour.oninput = function () { colourReset = false; }; }
      f.querySelector('[data-x="copy"]').onclick = function () { DAYS.forEach(function (d) { f['o_' + d[0]].value = f.o_mon.value; f['c_' + d[0]].value = f.c_mon.value; }); };
      f.querySelector('[data-x="here"]').onclick = function () {
        if (!navigator.geolocation) { Y.toast('This device can’t share its location'); return; }
        navigator.geolocation.getCurrentPosition(function (pos) { f.lat.value = pos.coords.latitude.toFixed(6); f.lng.value = pos.coords.longitude.toFixed(6); Y.toast('Location filled in. Press Save.'); },
          function () { Y.toast('Couldn’t get your location'); }, { enableHighAccuracy: true, timeout: 15000 });
      };
      var ar = f.querySelector('[data-x="archive"]');
      if (ar) ar.onclick = function () {
        if (!window.confirm('Archive ' + x.name + '? It’s hidden everywhere' + (x.kind === 'store' ? ', with its rota' : '') + '. Its rotas, time off and history are kept, and you can restore it here.')) return;
        err.textContent = ''; busyOn(f, true);
        placeCall('store_archive', { id: x.id, active: false }).then(function () { dl.close(); Y.toast('Archived'); shops(); })
          .catch(function (x2) { busyOn(f, false); err.textContent = x2.message; });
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
        var kind = (f.querySelector('input[name="kind"]:checked') || {}).value || 'store';
        if (!isNew && x.kind === 'store' && kind !== 'store' && !window.confirm(x.name + ' won’t be a shop any more, so its shop rota is hidden. Shifts already on it are kept. Carry on?')) return;
        var payload = { name: f.elements.namedItem('name').value, kind: kind, address: f.address.value, postcode: f.postcode.value, opening_hours: hours,
          lat: f.lat.value.trim(), lng: f.lng.value.trim(), radius_m: f.radius.value, square_location_id: f.square.value.trim() };
        if (!isNew) payload.id = x.id;
        busyOn(f, true);
        var newColour = f.colour ? f.colour.value.toLowerCase() : '';
        var saved = !isNew && ((Y.state().settings || {}).colours || { places: {} }).places[x.id];
        var colourCall = isNew ? null : colourReset ? (saved ? { id: x.id, colour: '' } : null) : newColour !== colour0 ? { id: x.id, colour: newColour } : null;
        placeCall('store_save', payload).then(function () {
          return colourCall ? Y.api('settings_save', { key: 'colours', value: colourCall }).then(function (r) { Y.setSettings(r.settings); }) : null;
        }).then(function () {
          dl.close();
          Y.toast(isNew ? (kind === 'store' ? 'Added. Its rota is ready in Teams and rotas.' : 'Added') : 'Saved');
          shops();
        }).catch(function (x2) { busyOn(f, false); err.textContent = x2.message; });
      });
    });
  }

  /* ---------- teams and rotas ---------- */
  function teams() {
    var b = body();
    if (!s.groups) {
      b.innerHTML = '<div class="loading">Loading…</div>';
      Y.api('groups_all').then(function (r) { s.groups = r.groups; if (s.sec === 'teams') teams(); }).catch(function (e) { b.innerHTML = '<p class="err">' + esc(e.message) + '</p>'; });
      return;
    }
    var row = function (g) {
      var mem = Y.membersOf(g), mode = MODES.filter(function (m) { return m[0] === modeOf(g); })[0];
      var extra = g.kind === 'shop' ? [(g.include_ids || []).length ? (g.include_ids.length + ' added') : '', (g.exclude_ids || []).length ? (g.exclude_ids.length + ' left out') : '']
        : [g.store_id && Y.storeName(g.store_id) ? 'Based at ' + Y.storeName(g.store_id) : ''];
      if (modeOf(g) === 'office') extra.push('team hours ' + (g.day ? g.day.start + ' to ' + g.day.end : '09:00 to 17:30'));
      extra = extra.filter(Boolean).join(', ');
      return '<li class="' + (g.active === false ? 'archived' : '') + '"><div><b>' + esc(g.name) + '</b> <span class="chip">' + esc(mode ? mode[1] : g.rota_mode) + '</span>' + (g.active === false ? ' <span class="chip">Archived</span>' : '') +
        '<div class="muted small">' + (g.active === false ? 'Not shown anywhere' : mem.length ? esc(mem.map(Y.first).join(', ')) : 'Nobody on it yet') + (extra ? ' · ' + esc(extra) : '') + '</div></div><span class="grow"></span>' +
        '<button class="btn small" type="button" data-edit="' + esc(g.id) + '">Edit</button></li>';
    };
    var shopList = s.groups.filter(function (g) { return g.kind === 'shop'; });
    b.innerHTML = '<section class="card"><div class="card-head"><h2>Teams and rotas</h2><span class="grow"></span><button class="btn small primary" type="button" data-x="new">Add a team</button></div>' +
      '<p class="muted">Every shop and team has a rota in the Rota tab. A shop’s rota lists its shop-floor staff by job title (see Job titles): add cover from elsewhere, or leave someone out, here. A new shop gets its rota when you add it in Shops and offices. A head office team lists the people you choose, in your order, and works set hours: each person’s usual week fills in the rota, and a day that’s different is changed on the rota.</p>' +
      '<h3 class="eyebrow">Shops</h3>' + (shopList.length ? '<ul class="alist">' + shopList.map(row).join('') + '</ul>' : '<p class="muted">No shops yet. Add one in Shops and offices.</p>') +
      '<h3 class="eyebrow">Head office teams</h3><ul class="alist">' + s.groups.filter(function (g) { return g.kind === 'team'; }).map(row).join('') + '</ul></section>';
    b.onclick = function (e) {
      var x = e.target.closest('[data-edit],[data-x="new"]'); if (!x) return;
      groupForm(x.hasAttribute('data-edit') ? s.groups.filter(function (g) { return g.id === x.getAttribute('data-edit'); })[0] : { kind: 'team', rota_mode: 'none', member_ids: [], active: true });
    };
  }
  function groupForm(g) {
    var isNew = !g.id, st = Y.state(), shop = g.kind === 'shop';
    var members = (g.member_ids || []).slice(), inc = (g.include_ids || []).slice(), exc = (g.exclude_ids || []).slice();
    var day = g.day || { start: '09:00', end: '17:30', brk: 30 };
    var autoList = shop ? st.employees.filter(function (p) { var n = Y.storeName(g.store_id); return Y.live(p) && Y.shopRole(p) && (p.location === n || (p.additional_locations || []).indexOf(n) >= 0); }).sort(Y.byName) : [];
    // where a team works from: the open places, and the one it has now even if that's been archived
    var places = st.stores.slice();
    if (g.store_id && !places.some(function (x) { return x.id === g.store_id; }) && Y.placeOf(g.store_id)) places.push(Y.placeOf(g.store_id));
    Y.dialog('<form method="dialog" class="formgrid gform"><h2>' + (isNew ? 'Add a team' : esc(g.name)) + '</h2>' +
      '<label>Name<input name="name" required maxlength="60" value="' + esc(g.name || '') + '"></label>' +
      (shop ? '' : '<label>Based at<select name="store_id"><option value="">Not set</option>' + places.map(function (x) {
        return '<option value="' + esc(x.id) + '"' + (g.store_id === x.id ? ' selected' : '') + '>' + esc(x.name) + (x.active === false ? ' (archived)' : '') + '</option>';
      }).join('') + '</select><small class="muted">Where their shifts are, for clock-in, when someone’s profile doesn’t say where they work.</small></label>') +
      '<fieldset><legend>Kind of rota</legend>' + MODES.map(function (m) {
        return '<label class="check radio"><input type="radio" name="mode" value="' + m[0] + '"' + (modeOf(g) === m[0] ? ' checked' : '') + '><span><b>' + esc(m[1]) + '</b><small class="muted">' + esc(m[2]) + '</small></span></label>';
      }).join('') + '</fieldset>' +
      '<fieldset class="dayin"' + (modeOf(g) === 'office' ? '' : ' hidden') + '><legend>Team hours</legend><div class="three">' +
      '<label>Starts<input type="time" name="d_start" value="' + esc(day.start) + '"></label><label>Finishes<input type="time" name="d_end" value="' + esc(day.end) + '"></label>' +
      '<label>Break (mins)<input type="number" name="d_brk" min="0" max="180" step="5" value="' + esc(day.brk) + '"></label></div>' +
      '<small class="muted">A starting point for each person’s set hours (Set hours by their name on the rota, or Use team hours for everyone not set yet). Hours already set don’t change.</small></fieldset>' +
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
      f.addEventListener('change', function (e) { if (e.target.name === 'mode') f.querySelector('.dayin').hidden = e.target.value !== 'office'; });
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
        // an office team keeps the name it had ("days" or "none"); a new one, or one that was a shop rota, is "none"
        var stored = mode === 'office' ? (g.rota_mode && g.rota_mode !== 'shifts' ? g.rota_mode : 'none') : mode;
        var payload = { id: g.id || null, name: f.elements.namedItem('name').value, rota_mode: stored };
        if (shop) {
          payload.exclude_ids = autoList.filter(function (p) { return !f.querySelector('input[name="auto"][value="' + p.id + '"]').checked; }).map(function (p) { return p.id; });
          payload.include_ids = inc;
        } else {
          payload.member_ids = members;
          var where = f.elements.namedItem('store_id').value;
          if (where !== (g.store_id || '')) payload.store_id = where || null;
        }
        if (mode === 'office') payload.day = { start: f.d_start.value, end: f.d_end.value, brk: Number(f.d_brk.value || 0) };
        Object.assign(payload, extra || {});
        busyOn(f, true);
        Y.api('group_save', payload).then(function (r) {
          s.groups = r.groups; Y.setGroups(r.groups); dl.close(); Y.toast('Saved'); teams();
        }).catch(function (x) { busyOn(f, false); err.textContent = x.message; });
      }
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'close') return;
        e.preventDefault(); save();
      });
    });
  }
  function picker(key) { return '<div class="pick" data-pick="' + key + '"><input type="search" placeholder="Add someone: type a name" aria-label="Add someone" autocomplete="off"><ul class="mgr-list" hidden></ul></div>'; }

  /* ---------- job titles ----------
   * Which job titles put someone on their shop's rota, and which count as managers. A phrase matches as whole
   * words, so "Store Manager" also matches "Assistant Store Manager". The table shows what the lists do to
   * everyone's title before you save. */
  var ROLE_KEYS = ['shop_titles', 'not_shop_words', 'manager_words', 'retail_functions'];
  function roles() {
    var st = Y.state(), r = (st.settings && st.settings.roles) || {}, pre = presetOf('roles');
    body().innerHTML = '<section class="card"><h2>Job titles</h2><p class="muted">How someone’s job title decides which rota they’re on and who counts as a manager. A title matches when it has one of these as whole words, so “Store Manager” also matches “Assistant Store Manager”.</p>' +
      '<form class="formgrid wide-form" id="roles">' +
      tagBox('shop_titles', r.shop_titles, 'On their shop’s rota', 'People with one of these in their job title are on the rota of the shop they’re based at.') +
      tagBox('not_shop_words', r.not_shop_words, 'Unless their title also has', 'Keeps senior and area roles off a single shop’s rota, like Senior Store Manager.') +
      tagBox('manager_words', r.manager_words, 'Counts as a manager', 'Listed first on their shop’s rota and offered a manager login. A shop manager’s own time off says the ' + ((st.policy && st.policy.escalate_to) || 'senior manager') + ' decides it.') +
      tagBox('retail_functions', r.retail_functions, 'Shop staff by function', 'Anyone whose function is one of these follows the shop rules for time off, wherever they’re based.') +
      '<p class="err" role="alert"></p><div class="btnrow"><button class="btn primary" type="submit">Save</button>' + presetBtn(pre) + '</div></form>' +
      '<h3 class="eyebrow">Job titles in use</h3><div id="roles-prev"></div></section>';
    var f = body().querySelector('#roles');
    function current() { var out = {}; ROLE_KEYS.forEach(function (k) { out[k] = tagsOf(f, k); }); return out; }
    function preview() {
      var R = Y.roleRules(current()), titles = {};
      st.employees.forEach(function (p) {
        if (!Y.live(p) || !p.job_title) return;
        var t = p.job_title.trim(), k = t.toLowerCase();
        if (!titles[k]) titles[k] = { title: t, n: 0, shop: Y.shopRole(p, R), mgr: Y.isManager(p, R) };
        titles[k].n++;
      });
      var list = Object.keys(titles).map(function (k) { return titles[k]; }).sort(function (a, b) { return (b.shop - a.shop) || (b.mgr - a.mgr) || (a.title.toLowerCase() < b.title.toLowerCase() ? -1 : 1); });
      body().querySelector('#roles-prev').innerHTML = '<p class="muted small">Everyone’s current job title, worked out with the lists above. It changes as you edit them.</p>' +
        '<div class="scroll"><table class="grid roles-prev"><thead><tr><th>Job title</th><th>People</th><th>Shop rota</th><th>Manager</th></tr></thead><tbody>' + list.map(function (x) {
          return '<tr><td>' + esc(x.title) + '</td><td>' + x.n + '</td><td>' + (x.shop ? '<span class="chip ok">Yes</span>' : '<span class="muted">No</span>') + '</td><td>' + (x.mgr ? '<span class="chip">Manager</span>' : '<span class="muted">No</span>') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    wireTags(f, preview); preview();
    var pb = f.querySelector('[data-x="preset"]');
    if (pb) pb.onclick = function () { ROLE_KEYS.forEach(function (k) { setTags(f, k, pre[k]); }); preview(); presetFilled(); };
    f.addEventListener('submit', function (e) { e.preventDefault(); saveSettings('roles', current(), f, 'Saved. Rotas and Time off use these now.', function () { s.groups = null; preview(); }); });
  }

  /* ---------- holiday rules ---------- */
  var POL_NUMS = ['ft_days', 'ft_days_per_week', 'deadline_day', 'rota_built_day', 'rota_publish_day', 'max_off_store', 'max_off_retail', 'decide_within_days'];
  var POL_TEXT = ['blackout_name', 'blackout_from', 'blackout_to', 'escalate_to'];
  function rules() {
    var p = Y.state().policy, pre = presetOf('policy');
    var num = function (k, label, min, max, step, hint) {
      return '<label>' + esc(label) + '<input name="' + k + '" type="number" min="' + min + '" max="' + max + '" step="' + (step || 1) + '" value="' + esc(p[k] == null ? '' : p[k]) + '">' + (hint ? '<small class="muted">' + esc(hint) + '</small>' : '') + '</label>';
    };
    body().innerHTML = '<section class="card"><h2>Holiday rules</h2><p class="muted">From the managers’ manual. Time off uses these to warn managers; nothing is ever blocked.</p>' +
      '<form class="formgrid wide-form" id="pol">' +
      '<div class="two">' + num('ft_days', 'Full-time allowance (days a year)', 0, 60, 0.5) + num('ft_days_per_week', 'A full-time week (days)', 1, 7, 0.5) + '</div>' +
      num('deadline_day', 'Ask by this day of the month before', 1, 28, 1, 'So requests are in before the rota is built.') +
      '<div class="two">' + num('rota_built_day', 'Rotas built by (day of the month)', 1, 28) + num('rota_publish_day', 'Rotas published by (day of the month)', 1, 28) + '</div>' +
      '<div class="two">' + num('max_off_store', 'Shops: most off at one shop', 1, 20) + num('max_off_retail', 'Shops: most off across all shops', 0, 50, 1, '0 means no limit.') + '</div>' +
      '<label>Blackout’s name<input name="blackout_name" maxlength="40" placeholder="Christmas blackout" value="' + esc(p.blackout_name || '') + '"></label>' +
      '<div class="two"><label>Blackout from (MM-DD)<input name="blackout_from" pattern="\\d{2}-\\d{2}" placeholder="12-20" value="' + esc(p.blackout_from || '') + '"></label>' +
      '<label>to (MM-DD)<input name="blackout_to" pattern="\\d{2}-\\d{2}" placeholder="01-07" value="' + esc(p.blackout_to || '') + '"><small class="muted">Leave both empty for no blackout. Shops only.</small></label></div>' +
      '<label>Who decides the harder requests<input name="escalate_to" maxlength="60" placeholder="Senior Store Manager" value="' + esc(p.escalate_to || '') + '"><small class="muted">Shop managers’ own time off, and shop requests for anything but holiday or a day off, say this person decides.</small></label>' +
      num('decide_within_days', 'Reply to requests within (days)', 1, 60) +
      '<label class="check"><input type="checkbox" name="office_bank_holidays"' + (p.office_bank_holidays ? ' checked' : '') + '> Bank holidays come out of office staff’s allowance <small class="muted">(when the office is shut on a day they’d usually work)</small></label>' +
      '<p class="err" role="alert"></p><div class="btnrow"><button class="btn primary" type="submit">Save rules</button>' + presetBtn(pre) + '</div></form></section>';
    var f = body().querySelector('#pol');
    var pb = f.querySelector('[data-x="preset"]');
    if (pb) pb.onclick = function () {
      POL_NUMS.concat(POL_TEXT).forEach(function (k) { if (pre[k] !== undefined) f[k].value = pre[k] == null ? '' : pre[k]; });
      f.office_bank_holidays.checked = !!pre.office_bank_holidays;
      presetFilled();
    };
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var out = {}, err = f.querySelector('.err');
      POL_NUMS.forEach(function (k) { out[k] = Number(f[k].value); });
      POL_TEXT.forEach(function (k) { out[k] = f[k].value.trim(); });
      out.office_bank_holidays = f.office_bank_holidays.checked;
      err.textContent = ''; busyOn(f, true);
      Y.api('policy_save', { policy: out }).then(function (r) { busyOn(f, false); dirty(false); Y.setPolicy(r.policy); Y.toast('Rules saved'); })
        .catch(function (x) { busyOn(f, false); err.textContent = x.message; });
    });
  }

  /* ---------- kinds of time off ----------
   * The built-in kinds can be renamed or hidden; new ones can be added. Holiday always comes out of the allowance. */
  function leaveKinds() {
    var st = Y.state(), pre = presetOf('leave_types'), list = ((st.settings && st.settings.leave_types) || []).map(function (t) { return Object.assign({}, t); });
    body().innerHTML = '<section class="card"><h2>Kinds of time off</h2><p class="muted">What people can ask for in Time off. The short code shows on rotas and calendars. Only kinds that use the allowance count against someone’s holiday days; payroll hours count the rest as paid or unpaid days. Untick “Offered” to stop people picking a kind: bookings that already have it keep it.</p>' +
      '<form id="lt"><div class="scroll"><table class="grid lt"><thead><tr><th>Name</th><th>Short</th><th>Uses allowance</th><th>Paid</th><th>Offered</th><th></th></tr></thead><tbody></tbody></table></div>' +
      '<p><button class="btn small" type="button" data-x="add">Add a kind</button></p>' +
      '<p class="err" role="alert"></p><div class="btnrow"><button class="btn primary" type="submit">Save</button>' + presetBtn(pre) + '</div></form></section>';
    var f = body().querySelector('#lt'), tb = f.querySelector('tbody');
    function rowHtml(t) {
      var hol = t.key === 'holiday', nm = t.label || 'this kind';
      return '<tr data-key="' + esc(t.key || '') + '"' + (t.base ? ' data-base="1"' : '') + '>' +
        '<td><input name="label" required maxlength="40" value="' + esc(t.label || '') + '" aria-label="Name" placeholder="For example, Wellbeing day"></td>' +
        '<td><input name="short" required maxlength="3" class="short" value="' + esc(t.short || '') + '" aria-label="Short code for ' + esc(nm) + '"></td>' +
        '<td class="c"><label class="lt-c"><input type="checkbox" name="allowance"' + (t.allowance || hol ? ' checked' : '') + (hol ? ' disabled' : '') + ' aria-label="' + esc(nm) + ' uses the allowance"><span>Uses allowance</span></label></td>' +
        '<td class="c"><label class="lt-c"><input type="checkbox" name="paid"' + (t.paid !== false ? ' checked' : '') + ' aria-label="' + esc(nm) + ' is paid"><span>Paid</span></label></td>' +
        '<td class="c"><label class="lt-c"><input type="checkbox" name="on"' + (t.on !== false || hol ? ' checked' : '') + (hol ? ' disabled' : '') + ' aria-label="People can pick ' + esc(nm) + '"><span>Offered</span></label></td>' +
        '<td>' + (t.base ? '' : '<button class="btn small ghost" type="button" data-rm aria-label="Remove ' + esc(nm) + '">×</button>') + '</td></tr>';
    }
    function rows() {
      return Array.prototype.map.call(tb.querySelectorAll('tr'), function (tr) {
        var q = function (n) { return tr.querySelector('[name="' + n + '"]'); };
        var out = { label: q('label').value.trim(), short: q('short').value.trim(), allowance: q('allowance').checked, paid: q('paid').checked, on: q('on').checked, base: tr.hasAttribute('data-base') };
        if (tr.getAttribute('data-key')) out.key = tr.getAttribute('data-key');
        return out;
      });
    }
    tb.innerHTML = list.map(rowHtml).join('');
    f.addEventListener('click', function (e) {
      var t = e.target.closest('[data-x],[data-rm]'); if (!t) return;
      if (t.hasAttribute('data-rm')) { t.closest('tr').remove(); dirty(true); return; }
      var x = t.getAttribute('data-x');
      if (x === 'add') { dirty(true); tb.insertAdjacentHTML('beforeend', rowHtml({ key: '', label: '', short: '', allowance: false, paid: true, on: true, base: false })); tb.lastElementChild.querySelector('input').focus(); }
      if (x === 'preset') { tb.innerHTML = pre.concat(rows().filter(function (r) { return !r.base; })).map(rowHtml).join(''); presetFilled(); }
    });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      saveSettings('leave_types', { types: rows().map(function (r) { delete r.base; return r; }) }, f, 'Saved. Time off uses these now.', function () { leaveKinds(); });
    });
  }

  /* ---------- bank holidays ---------- */
  function bank() {
    var st = Y.state(), list = st.bankHolidays, t = Y.today(), years = {};
    var auto = !(st.settings && st.settings.bank_holidays && st.settings.bank_holidays.auto === false);
    list.forEach(function (b) { (years[b.date.slice(0, 4)] = years[b.date.slice(0, 4)] || []).push(b); });
    body().innerHTML = '<section class="card"><div class="card-head"><h2>Bank holidays</h2><span class="grow"></span><button class="btn small" type="button" data-x="check">Check GOV.UK now</button></div>' +
      '<p class="muted">England and Wales, from GOV.UK. They show on every rota and calendar. Office staff are off on them; shops usually open. A day you remove here never comes back from GOV.UK, and days you add are kept.</p>' +
      '<label class="check bh-auto"><input type="checkbox" id="bh-auto"' + (auto ? ' checked' : '') + '> Add new ones from GOV.UK by itself <small class="muted">(when next year’s are missing, at most once a day)</small></label>' +
      Object.keys(years).sort().map(function (y) {
        return '<h3 class="eyebrow">' + y + '</h3><ul class="alist tight">' + years[y].map(function (b) {
          return '<li class="' + (b.date < t ? 'past' : '') + '"><b>' + esc(Y.niceDay(b.date)) + '</b><span class="muted">' + esc(b.name) + '</span><span class="grow"></span><button class="btn small ghost" type="button" data-rm="' + b.date + '" aria-label="Remove ' + esc(b.name) + '">Remove</button></li>';
        }).join('') + '</ul>';
      }).join('') +
      '<form class="formgrid inline-form" id="bh-add"><div class="two"><label>Date<input type="date" name="date" required></label><label>Name<input name="name" required maxlength="80" placeholder="For example, Coronation bank holiday"></label></div><div><button class="btn small primary" type="submit">Add bank holiday</button></div></form></section>';
    var b = body();
    b.onclick = function (e) {
      var x = e.target.closest('[data-rm],[data-x="check"]'); if (!x) return;
      if (x.hasAttribute('data-x')) {
        x.disabled = true; x.textContent = 'Checking…';
        Y.api('bank_holidays', { refresh: true }).then(function (r) {
          Y.setBankHolidays(r.bank_holidays);
          var res = r.result || {}, n = (res.added || 0) + (res.updated || 0);
          Y.toast(n ? [res.added ? 'Added ' + res.added : '', res.updated ? 'updated ' + res.updated : ''].filter(Boolean).join(', ') + ' from GOV.UK' : 'Already up to date with GOV.UK');
          bank();
        }).catch(function (er) { x.disabled = false; x.textContent = 'Check GOV.UK now'; Y.toast(er.message); });
        return;
      }
      if (!window.confirm('Remove this bank holiday? It won’t come back from GOV.UK.')) return;
      Y.api('bank_holidays', { remove: true, date: x.getAttribute('data-rm') }).then(function (r) { Y.setBankHolidays(r.bank_holidays); bank(); }).catch(function (er) { Y.toast(er.message); });
    };
    b.querySelector('#bh-auto').onchange = function (e) {
      var box = e.target; box.disabled = true;
      Y.api('settings_save', { key: 'bank_holidays', value: { auto: box.checked } }).then(function (r) {
        box.disabled = false; Y.setSettings(r.settings); Y.toast(box.checked ? 'It’ll add new ones by itself' : 'It won’t add new ones by itself');
      }).catch(function (er) { box.disabled = false; box.checked = !box.checked; Y.toast(er.message); });
    };
    b.querySelector('#bh-add').addEventListener('submit', function (e) {
      e.preventDefault();
      Y.api('bank_holidays', { add: true, date: e.target.elements.namedItem('date').value, name: e.target.elements.namedItem('name').value }).then(function (r) { dirty(false); Y.setBankHolidays(r.bank_holidays); Y.toast('Added'); bank(); }).catch(function (er) { Y.toast(er.message); });
    });
  }

  /* ---------- working patterns ---------- */
  function work() {
    var st = Y.state(), secs = Y.sections();
    body().innerHTML = '<section class="card"><h2>Working patterns</h2><p class="muted">Days a week sets part-time holiday allowances (pro rata). Usual days work out how many days a holiday uses. ' +
      'Office teams work set hours: the days and times they usually work, which fill in their team’s rota every week (a day that’s different is changed on the rota). ' +
      'Shop staff can leave usual days empty: their shop’s rota says when they work.</p>' +
      '<div class="scroll"><table class="grid wp"><thead><tr><th>Name</th><th>Pattern</th><th>Days a week</th><th>Usual days</th><th>Set hours</th><th></th></tr></thead>' + secs.map(function (sec) {
        return '<tbody><tr class="sec"><th colspan="6">' + esc(sec.name) + '</th></tr>' + sec.people.map(function (p) {
          var w = st.work[p.id] || {}, u = w.usual_days || [], office = Y.officeTeams(p).length > 0, h = Y.hoursOf(p.id), own = h && Object.keys(h).length;
          var ht = Y.hoursText(h);
          return '<tr data-id="' + esc(p.id) + '"><td><button class="link" type="button" data-person="' + esc(p.id) + '">' + esc(Y.name(p)) + '</button></td><td class="muted">' + esc(p.working_pattern || '–') + '</td>' +
            '<td><input type="number" min="0.5" max="7" step="0.5" value="' + esc(w.days_per_week != null ? Y.num(w.days_per_week) : '') + '" placeholder="' + (p.working_pattern === 'Full-time' ? esc(st.policy.ft_days_per_week || 5) : '') + '" aria-label="Days a week"></td>' +
            '<td>' + (own ? '<span class="muted small">From their set hours</span>' : '<span class="daypick">' + WEEK.map(function (d) { return '<label><input type="checkbox" value="' + d + '"' + (u.indexOf(d) >= 0 ? ' checked' : '') + '><span>' + Y.DAY3[d].slice(0, 2) + '</span></label>'; }).join('') + '</span>') + '</td>' +
            '<td>' + (office ? '<button class="btn small ghost hrs-btn ' + ht.cls + '" type="button" data-hours>' + esc(ht.t) + '</button>' : '<span class="muted small">Shop rota</span>') + '</td>' +
            '<td><button class="btn small" type="button" data-save>Save</button></td></tr>';
        }).join('') + '</tbody>';
      }).join('') + '</table></div></section>';
    body().onclick = function (e) {
      var hb = e.target.closest('[data-hours]');
      if (hb) {
        var pid = hb.closest('tr').getAttribute('data-id'), p = st.byId[pid];
        // the team's hours are the starting point: from their first office team
        (s.groups ? Promise.resolve() : Y.api('groups_all').then(function (r) { s.groups = r.groups; })).then(function () {
          var g0 = Y.officeTeams(p)[0], full = g0 && (s.groups || []).filter(function (x) { return x.id === g0.id; })[0];
          Y.form('hours', { employee_id: pid, hours: Y.hoursOf(pid), usual: (st.work[pid] || {}).usual_days, team: g0 ? g0.name : '', team_day: full && full.day }, function () { work(); });
        }).catch(function (x) { Y.toast(x.message); });
        return;
      }
      var b = e.target.closest('[data-save]'); if (!b) return;
      var tr = b.closest('tr'), id = tr.getAttribute('data-id'), dpw = tr.querySelector('input[type=number]').value;
      var boxes = tr.querySelectorAll('.daypick input'), ud = [].map.call(tr.querySelectorAll('.daypick input:checked'), function (x) { return +x.value; });
      var payload = { employee_id: id, days_per_week: dpw === '' ? null : Number(dpw) };
      payload.usual_days = boxes.length ? (ud.length ? ud : null) : ((st.work[id] || {}).usual_days || null);
      b.disabled = true;
      Y.api('work_save', payload)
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
  // A guess for someone new: titles that count as a manager (Admin > Job titles) look after their shop's rota.
  function guessLevel(p) { return Y.isManager(p) ? 'manager' : 'staff'; }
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


  /* ---------- form updates ----------
   * The Zite form is what someone says about themselves; Admin is the truth. Their own details sync straight in,
   * but on an existing profile a form answer that disagrees with an HR field (pattern, hours, title, shop, manager,
   * start date...) is held back and waits here. A new starter gets everything from the form, so each one is listed
   * once to check. */
  var FORM_LABEL = { full_name: 'Full name', job_title: 'Job title', 'function': 'Department', sub_function: 'Team', seniority: 'Seniority',
    location: 'Main shop or office', additional_locations: 'Other shops', line_manager_ids: 'Line manager', start_date: 'Start date',
    employment_type: 'Contract', working_pattern: 'Full or part time', work_email: 'Work email', probation_end_date: 'Probation ends',
    last_role_change_date: 'Last role change', role_status: 'Role status', active: 'Current' };
  var STARTER_SHOW = ['working_pattern', 'employment_type', 'job_title', 'location', 'additional_locations', 'start_date', 'line_manager_ids'];
  function formVal(field, v) {
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '–';
    if (field === 'line_manager_ids') return v.map(function (id) { var p = Y.state().byId[id]; return p ? Y.name(p) : 'someone not in the directory'; }).join(', ');
    if (/_date$/.test(field)) return Y.fmtDate(v);
    if (field === 'active') return v ? 'Yes' : 'No (leaver)';
    return Array.isArray(v) ? v.join(', ') : String(v);
  }
  function forms() {
    var b = body();
    b.innerHTML = '<section class="card"><h2>Form updates</h2><p class="muted">Loading…</p></section>';
    Y.api('form_list').then(paintForms).catch(function (x) { b.innerHTML = '<section class="card"><h2>Form updates</h2><p class="err">' + esc(x.message) + '</p></section>'; });
  }
  function paintForms(r) {
    var st = Y.state(), people = {};
    (r.employees || []).forEach(function (p) { people[p.id] = p; });
    var who = function (id) { var p = st.byId[id] || people[id]; return p ? Y.name(p) : 'Someone'; };
    var diffs = r.items.filter(function (x) { return x.field !== 'new_starter'; }), starters = r.items.filter(function (x) { return x.field === 'new_starter'; });
    Y.setFormCount(r.items.length);
    var when = function (x) { return '<small class="muted">' + esc(Y.fmtDate(x.created_at.slice(0, 10))) + '</small>'; };
    body().innerHTML = '<section class="card"><h2>Form updates</h2><p class="muted">The new-starter form is what someone says about themselves; the record here is the truth. ' +
      'Their own details (phone, emails, emergency contact, pronouns, birthday, photo) still go straight in. ' +
      'But once someone has a profile, the form can’t change ' + esc(r.fields.map(function (f) { return (FORM_LABEL[f] || f).toLowerCase(); }).join(', ')) + '. ' +
      'Those answers wait here for you to accept or keep.</p>' +
      (diffs.length ? '<div class="scroll"><table class="grid"><thead><tr><th>Person</th><th>Field</th><th>Record says</th><th>Form says</th><th></th></tr></thead><tbody>' + diffs.map(function (x) {
        return '<tr data-id="' + esc(x.id) + '"><td><button class="link" type="button" data-person="' + esc(x.employee_id) + '">' + esc(who(x.employee_id)) + '</button><br>' + when(x) + '</td>' +
          '<td>' + esc(FORM_LABEL[x.field] || x.field) + '</td><td><b>' + esc(formVal(x.field, x.record_value)) + '</b></td><td>' + esc(formVal(x.field, x.form_value)) + '</td>' +
          '<td class="nowrap"><button class="btn small" type="button" data-c="keep">Keep record</button> <button class="btn small ghost" type="button" data-c="accept">Use form</button></td></tr>';
      }).join('') + '</tbody></table></div>' : '<p class="muted">Nothing the form disagrees on.</p>') + '</section>' +
      '<section class="card"><h2>New starters to check</h2><p class="muted">Added straight from the form. Check what they said, fix anything on their profile, then mark them checked.</p>' +
      (starters.length ? '<ul class="alist">' + starters.map(function (x) {
        var v = x.form_value || {}, p = st.byId[x.employee_id] || people[x.employee_id] || {};
        return '<li data-id="' + esc(x.id) + '"><div><b><button class="link" type="button" data-person="' + esc(x.employee_id) + '">' + esc(who(x.employee_id)) + '</button></b> ' + when(x) +
          '<div class="small">' + STARTER_SHOW.filter(function (f) { return f in v || formVal(f, p[f]) !== '–'; }).map(function (f) {
            var now = p[f] !== undefined ? p[f] : v[f], changed = f in v && JSON.stringify(v[f]) !== JSON.stringify(now);
            return '<span class="muted">' + esc(FORM_LABEL[f]) + ':</span> ' + esc(formVal(f, now)) + (changed ? ' <span class="muted">(form said ' + esc(formVal(f, v[f])) + ')</span>' : '');
          }).join(' · ') + '</div></div><button class="btn small" type="button" data-c="checked">Checked</button></li>';
      }).join('') + '</ul>' : '<p class="muted">No new starters waiting.</p>') + '</section>';
    body().onclick = function (e) {
      var pb = e.target.closest('[data-person]'); if (pb) { Y.showPerson(pb.getAttribute('data-person')); return; }
      var btn = e.target.closest('[data-c]'); if (!btn) return;
      var row = btn.closest('[data-id]'); Array.prototype.forEach.call(row.querySelectorAll('button'), function (x) { x.disabled = true; });
      var c = btn.getAttribute('data-c');
      Y.api('form_decide', { id: row.getAttribute('data-id'), choice: c }).then(function (out) {
        Y.toast(c === 'accept' ? 'Record updated from the form' : c === 'keep' ? 'Record kept' : 'Marked checked');
        if (c === 'accept' && Y.refresh) Y.refresh();
        paintForms(out);
      }).catch(function (x) { Array.prototype.forEach.call(row.querySelectorAll('button'), function (b2) { b2.disabled = false; }); Y.toast(x.message); });
    };
  }

  /* ---------- clock-in ---------- */
  var CLOCK_KEYS = ['grace_min', 'missed_out_hours', 'default_radius_m'];
  function clock() {
    var c = (Y.state().settings && Y.state().settings.clock) || {}, pre = presetOf('clock');
    var num = function (k, label, min, max, hint) {
      return '<label>' + esc(label) + '<input name="' + k + '" type="number" required min="' + min + '" max="' + max + '" step="1" value="' + esc(c[k] == null ? '' : c[k]) + '"><small class="muted">' + esc(hint) + '</small></label>';
    };
    body().innerHTML = '<section class="card"><h2>Clock-in</h2><p class="muted">How clock-ins are checked. Each place’s map pin and radius are in Shops and offices.</p>' +
      '<form class="formgrid wide-form" id="ck">' +
      num('grace_min', 'Counts as late after (minutes)', 0, 60, 'Clocking in up to this many minutes after a shift starts still counts as on time.') +
      num('missed_out_hours', 'Missed clock-out after (hours)', 6, 24, 'A clock-in with no clock-out after this long shows as a missed clock-out for the manager to sort out.') +
      num('default_radius_m', 'Radius for new places (metres)', 25, 2000, 'Clock-ins further than this from a place’s pin are allowed, but flagged to the manager. Each place can have its own.') +
      '<p class="err" role="alert"></p><div class="btnrow"><button class="btn primary" type="submit">Save</button>' + presetBtn(pre) + '</div></form></section>';
    var f = body().querySelector('#ck'), pb = f.querySelector('[data-x="preset"]');
    if (pb) pb.onclick = function () { CLOCK_KEYS.forEach(function (k) { f[k].value = pre[k]; }); presetFilled(); };
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var out = {}; CLOCK_KEYS.forEach(function (k) { out[k] = Number(f[k].value); });
      saveSettings('clock', out, f, 'Saved. Clock-in uses these now.');
    });
  }

  /* ---------- profiles ---------- */
  var SELF = [['preferred_name', 'Preferred name'], ['pronouns', 'Pronouns'], ['photo', 'Photo'], ['personal_mobile', 'Personal mobile'], ['personal_email', 'Personal email'], ['emergency_contact', 'Emergency contact']];
  function profile() {
    var pr = (Y.state().settings && Y.state().settings.profile) || {}, pre = presetOf('profile'), on = pr.self_edit || [];
    body().innerHTML = '<section class="card"><h2>Profiles</h2><p class="muted">The skills you can tick on someone’s profile, and what people can change about themselves in My details.</p>' +
      '<form class="formgrid wide-form" id="pf">' +
      tagBox('skills', pr.skills || [], 'Skills', 'Ticked on someone’s profile, like First Aid. Taking one off this list doesn’t take it off anyone’s profile.') +
      '<fieldset><legend>People can change their own</legend><div class="checks">' + SELF.map(function (x) {
        return '<label class="check"><input type="checkbox" name="self" value="' + x[0] + '"' + (on.indexOf(x[0]) >= 0 ? ' checked' : '') + '> ' + esc(x[1]) + '</label>';
      }).join('') + '</div><small class="muted">Everything else (job, place, manager, dates and contract) is kept by HR.</small></fieldset>' +
      '<p class="err" role="alert"></p><div class="btnrow"><button class="btn primary" type="submit">Save</button>' + presetBtn(pre) + '</div></form></section>';
    var f = body().querySelector('#pf'), pb = f.querySelector('[data-x="preset"]');
    wireTags(f);
    if (pb) pb.onclick = function () {
      setTags(f, 'skills', pre.skills);
      Array.prototype.forEach.call(f.querySelectorAll('input[name="self"]'), function (x) { x.checked = pre.self_edit.indexOf(x.value) >= 0; });
      presetFilled();
    };
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      saveSettings('profile', { skills: tagsOf(f, 'skills'), self_edit: Array.prototype.map.call(f.querySelectorAll('input[name="self"]:checked'), function (x) { return x.value; }) }, f, 'Saved');
    });
  }

  Y.tabs.admin = { render: render };
})();
