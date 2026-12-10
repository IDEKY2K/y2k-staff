/* People tab: everyone in the directory, A to Z, with search and filters.
 * Clicking a person opens their profile panel. */
(function () {
  'use strict';
  var Y = window.Y2K;
  var f = { q: '', loc: '', status: 'current' };

  function statusOf(p) {
    if (p.active === false) return 'leaver';
    if (p.role_status === 'Hiring') return 'vacant';
    return 'current';
  }

  function render(view) {
    var st = Y.state();
    var locs = st.stores.map(function (s) { return s.name; });
    view.innerHTML =
      '<div class="bar">' +
      '<input id="pq" type="search" placeholder="Search name, role or store" aria-label="Search" value="' + Y.esc(f.q) + '">' +
      '<select id="ploc" aria-label="Store"><option value="">All stores</option>' +
      locs.map(function (l) { return '<option' + (l === f.loc ? ' selected' : '') + '>' + Y.esc(l) + '</option>'; }).join('') + '</select>' +
      '<select id="pst" aria-label="Status">' +
      [['current', 'Current staff'], ['vacant', 'Vacant roles'], ['leaver', 'Leavers'], ['all', 'Everyone']].map(function (o) {
        return '<option value="' + o[0] + '"' + (o[0] === f.status ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select></div>' +
      '<p class="count" id="pcount"></p><div id="plist"></div>';

    var q = view.querySelector('#pq');
    q.addEventListener('input', function () { f.q = q.value; paint(view); });
    view.querySelector('#ploc').addEventListener('change', function (e) { f.loc = e.target.value; paint(view); });
    view.querySelector('#pst').addEventListener('change', function (e) { f.status = e.target.value; paint(view); });
    paint(view);
  }

  function paint(view) {
    var st = Y.state();
    var q = f.q.trim().toLowerCase();
    var rows = st.employees.filter(function (p) {
      if (f.status !== 'all' && statusOf(p) !== f.status) return false;
      if (f.loc && p.location !== f.loc && (p.additional_locations || []).indexOf(f.loc) < 0) return false;
      if (!q) return true;
      return [p.full_name, p.preferred_name, p.job_title, p.location, p['function']].join(' ').toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { return Y.name(a).localeCompare(Y.name(b), 'en-GB'); });

    view.querySelector('#pcount').textContent = rows.length + (rows.length === 1 ? ' person' : ' people');
    var html = '', letter = '';
    rows.forEach(function (p) {
      var L = (Y.name(p)[0] || '#').toUpperCase();
      if (L !== letter) { if (letter) html += '</div>'; letter = L; html += '<div class="letter">' + Y.esc(L) + '</div><div class="rows">'; }
      var s = statusOf(p);
      html += '<button class="row" type="button" data-person="' + Y.esc(p.id) + '">' + Y.avatar(p) +
        '<span class="who"><b>' + Y.esc(Y.name(p) || 'Vacant role') + '</b><span>' +
        Y.esc([p.job_title, p.location].filter(Boolean).join(' · ')) + '</span></span>' +
        (s === 'vacant' ? '<span class="chip warn">Vacant</span>' : s === 'leaver' ? '<span class="chip">Leaver</span>' : '') +
        '</button>';
    });
    if (letter) html += '</div>';
    view.querySelector('#plist').innerHTML = html || '<p class="muted">No one matches.</p>';
  }

  Y.tabs.people = { render: render };
})();
