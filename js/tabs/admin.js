/* Admin tab: store map pins for clock-in (phase 5), and changing the lock passcode.
 * Access levels for staff come in phase 4, with logins. */
(function () {
  'use strict';
  var Y = window.Y2K;

  function render(view) {
    view.innerHTML =
      '<div class="card"><h2>Store locations</h2>' +
      '<p class="muted">Clock-in checks that a phone is within this distance of the store. The easiest way to set a pin is to stand in the store and press “Use my location”. Clock-ins outside the radius are allowed but flagged.</p>' +
      '<table class="grid" style="margin-top:12px"><thead><tr><th>Store</th><th>Type</th><th>Latitude</th><th>Longitude</th><th>Radius (m)</th><th></th></tr></thead><tbody id="stores"></tbody></table></div>' +
      '<div class="card"><h2>Change passcode</h2>' +
      '<p class="muted">At least 16 characters, with upper and lower case letters, a number and a symbol. Changing it locks every other device.</p>' +
      '<form id="cp" class="formgrid" style="margin-top:12px" autocomplete="off">' +
      '<label>Current passcode<input id="cp-old" type="password" autocomplete="current-password" required></label>' +
      '<label>New passcode<input id="cp-new" type="password" autocomplete="new-password" required></label>' +
      '<label>Type it again<input id="cp-new2" type="password" autocomplete="new-password" required></label>' +
      '<p id="cp-err" class="err" role="alert"></p>' +
      '<div><button class="btn primary" type="submit">Change passcode</button></div></form></div>' +
      '<div class="card"><h2>Access levels</h2><p class="muted">Staff logins and access levels arrive in phase 4. Until then, only you can open this site.</p></div>';
    paintStores(view);

    view.querySelector('#cp').addEventListener('submit', function (e) {
      e.preventDefault();
      var a = view.querySelector('#cp-new').value, b = view.querySelector('#cp-new2').value, err = view.querySelector('#cp-err');
      err.textContent = '';
      if (a !== b) { err.textContent = 'The new passcodes don’t match.'; return; }
      Y.api('change_passcode', { passcode: view.querySelector('#cp-old').value, new_passcode: a }).then(function () {
        e.target.reset(); Y.toast('Passcode changed');
      }).catch(function (x) { err.textContent = x.message; });
    });
  }

  function val(v) { return v == null ? '' : String(v); }

  function paintStores(view) {
    var body = view.querySelector('#stores');
    body.innerHTML = Y.state().stores.map(function (s) {
      var id = Y.esc(s.id);
      var kinds = [['store', 'Shop'], ['head_office', 'Head office'], ['wholesale', 'Wholesale / office']];
      return '<tr data-id="' + id + '"><td><b>' + Y.esc(s.name) + '</b></td>' +
        '<td><select aria-label="Location type" data-k="kind">' + kinds.map(function (k) { return '<option value="' + k[0] + '"' + (s.kind === k[0] ? ' selected' : '') + '>' + k[1] + '</option>'; }).join('') + '</select></td>' +
        '<td><input inputmode="decimal" aria-label="Latitude" data-k="lat" value="' + Y.esc(val(s.lat)) + '" placeholder="51.5"></td>' +
        '<td><input inputmode="decimal" aria-label="Longitude" data-k="lng" value="' + Y.esc(val(s.lng)) + '" placeholder="-0.1"></td>' +
        '<td><input inputmode="numeric" aria-label="Radius in metres" data-k="radius_m" value="' + Y.esc(val(s.radius_m)) + '"></td>' +
        '<td><div class="actions"><button class="btn small" type="button" data-act="here">Use my location</button>' +
        (s.lat != null ? '<a class="btn small ghost" target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps?q=' + encodeURIComponent(s.lat + ',' + s.lng) + '">Check map</a>' : '') +
        '<button class="btn small primary" type="button" data-act="save">Save</button></div></td></tr>';
    }).join('');

    body.onclick = function (e) {
      var b = e.target.closest('[data-act]'); if (!b) return;
      var tr = b.closest('tr'), get = function (k) { return tr.querySelector('[data-k="' + k + '"]'); };
      if (b.getAttribute('data-act') === 'here') {
        if (!navigator.geolocation) { Y.toast('This device can’t share its location'); return; }
        b.disabled = true;
        navigator.geolocation.getCurrentPosition(function (pos) {
          get('lat').value = pos.coords.latitude.toFixed(6);
          get('lng').value = pos.coords.longitude.toFixed(6);
          b.disabled = false;
          Y.toast('Location filled in. Press Save.');
        }, function () { b.disabled = false; Y.toast('Couldn’t get your location'); }, { enableHighAccuracy: true, timeout: 15000 });
        return;
      }
      b.disabled = true;
      Y.api('store_save', { id: tr.getAttribute('data-id'), lat: get('lat').value.trim(), lng: get('lng').value.trim(), radius_m: get('radius_m').value.trim(), kind: get('kind').value })
        .then(function (r) { Y.setStores(r.stores); paintStores(view); Y.toast('Saved'); })
        .catch(function (x) { b.disabled = false; Y.toast(x.message); });
    };
  }

  Y.tabs.admin = { render: render };
})();
