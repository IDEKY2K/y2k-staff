/* Clock in tab (phones first). Shows today's shift, where you are against the shop, a big Clock in or Clock
 * out button, and this week's hours. Your phone works out how far you are from the shop; the server works it
 * out again and keeps only the distance, never where you were.
 * Away from the shop, or with no location: you can still clock in, with an optional note for your manager.
 * No signal: the clock-in is saved on this phone (localStorage 'staff.clockq') with the time it happened and
 * sent, in order, as soon as you're back online. Each one has its own id, so sending it twice is harmless. */
(function () {
  'use strict';
  var Y = window.Y2K, esc = Y.esc;
  var QKEY = Y.key('staff.clockq'), SKEY = Y.key('staff.clockst');   // separate names in demo mode
  var s = { st: null, fix: null, geo: 'wait', watch: null, tick: null, sending: false, note: '', err: '' };
  var view;

  /* ---------- the queue of clock-ins saved on this phone ---------- */
  function queue() { try { return JSON.parse(localStorage.getItem(QKEY) || '[]') || []; } catch (e) { return []; } }
  function setQueue(q) { try { if (q.length) localStorage.setItem(QKEY, JSON.stringify(q)); else localStorage.removeItem(QKEY); } catch (e) { /* private mode */ } }
  function mineQueued() { var me = Y.state().me_id; return queue().filter(function (x) { return x.who === me; }); }
  function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = new Uint8Array(16); crypto.getRandomValues(b);
    return Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
  }
  // Send what's waiting, oldest first. Stops at the first one that can't go yet (still no signal).
  function flush() {
    if (s.sending || Y.viewing()) return Promise.resolve();
    var q = mineQueued(); if (!q.length) return Promise.resolve();
    s.sending = true;
    var x = q[0];
    return Y.api('clock', { kind: x.kind, client_id: x.id, device_at: x.at, offline: true, lat: x.lat, lng: x.lng, accuracy: x.acc, note: x.note })
      .then(function (r) {
        drop(x.id); s.st = r.status; s.sending = false; Y.toast(x.kind === 'in' ? 'Saved clock-in sent' : 'Saved clock-out sent');
        paint(); return flush();
      }, function (e) {
        s.sending = false;
        if (e.status && e.status < 500 && e.status !== 401 && e.status !== 429) {
          // The server said no (too old, out of order): keep the reason so they can tell their manager.
          drop(x.id); s.err = 'A clock-' + x.kind + ' saved at ' + hm(x.at) + ' couldn’t be sent: ' + e.message;
          paint(); return flush();
        }
        paint();
      });
  }
  function drop(id) { setQueue(queue().filter(function (x) { return x.id !== id; })); }
  function online() { flush(); }

  /* ---------- where the phone is ---------- */
  function metres(a, b, c, d) {
    var R = 6371000, r = Math.PI / 180, x = (c - a) * r, y = (d - b) * r;
    var h = Math.sin(x / 2) * Math.sin(x / 2) + Math.cos(a * r) * Math.cos(c * r) * Math.sin(y / 2) * Math.sin(y / 2);
    return Math.round(2 * R * Math.asin(Math.sqrt(h)));
  }
  function startGeo() {
    if (!navigator.geolocation) { s.geo = 'none'; return; }
    if (s.watch != null) return;
    s.geo = 'wait';
    s.watch = navigator.geolocation.watchPosition(function (p) {
      s.fix = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, at: Date.now() }; s.geo = 'ok'; paintWhere();
    }, function (e) {
      s.geo = e.code === 1 ? 'denied' : 'none'; paintWhere();
    }, { enableHighAccuracy: true, maximumAge: 30000, timeout: 20000 });
  }
  function stopGeo() { if (s.watch != null && navigator.geolocation) navigator.geolocation.clearWatch(s.watch); s.watch = null; }
  // Where you are against today's shop: { place, d (metres), inside } or null when we can't tell.
  function where() {
    var pl = s.st && s.st.place;
    if (!pl || pl.lat == null || pl.lng == null || !s.fix || Date.now() - s.fix.at > 5 * 60000) return null;
    var d = metres(s.fix.lat, s.fix.lng, pl.lat, pl.lng);
    return { place: pl, d: d, inside: d <= (pl.radius_m || 150) + Math.min(s.fix.acc || 0, 100) };
  }
  function far(m) { return m >= 1000 ? (Math.round(m / 100) / 10) + ' km' : (Math.round(m / 10) * 10) + ' m'; }

  /* ---------- page ---------- */
  function hm(iso) { var d = new Date(iso); return Y.pad(d.getHours()) + ':' + Y.pad(d.getMinutes()); }
  function hrs(min) { return Math.round(min / 6) / 10; }
  function render(el) {
    view = el;
    s.err = ''; s.note = '';
    view.innerHTML = '<div class="clock-page"><div id="c-body"><div class="loading">Loading…</div></div></div>';
    window.removeEventListener('online', online); window.addEventListener('online', online);
    clearInterval(s.tick);
    s.tick = setInterval(function () {
      if (!document.body.contains(view.querySelector('#c-now'))) { clearInterval(s.tick); stopGeo(); window.removeEventListener('online', online); return; }
      paintNow();
    }, 1000);
    load();
    startGeo();
  }
  // Today's shift and place, kept on this phone so the page still works with no signal. Only your own.
  function remember(r) { try { localStorage.setItem(SKEY, JSON.stringify({ who: Y.state().me_id, day: Y.today(), st: r })); } catch (e) { /* private mode */ } }
  function remembered() {
    try { var x = JSON.parse(localStorage.getItem(SKEY) || 'null'); return x && x.who === Y.state().me_id && x.day === Y.today() ? x.st : null; } catch (e) { return null; }
  }
  function load() {
    Y.api('clock_status').then(function (r) { s.st = r; if (!Y.viewing()) remember(r); paint(); flush(); }).catch(function (e) {
      if (!e.status) { s.st = s.st || remembered(); paint(true); return; }    // no signal: show what we have
      view.querySelector('#c-body').innerHTML = '<p class="err">' + esc(e.message) + '</p>';
    });
  }
  // What's open right now, counting clock-ins saved on this phone.
  function current() {
    var open = s.st && s.st.open ? { at: s.st.open.at, saved: false } : null;
    mineQueued().forEach(function (x) { open = x.kind === 'in' ? { at: x.at, saved: true } : null; });
    return open;
  }
  function paintNow() {
    var n = view.querySelector('#c-now'); if (!n) return;
    var t = new Date(); n.textContent = Y.pad(t.getHours()) + ':' + Y.pad(t.getMinutes());
  }
  function paint(offline) {
    var box = view && view.querySelector('#c-body'); if (!box) return;
    var st = s.st, q = mineQueued(), open = current(), ro = Y.viewing();
    var today = Y.today(), d = Y.d0(today);
    var day = st ? (st.week || []).filter(function (x) { return x.date === today; })[0] : null;
    var shifts = st ? st.shifts || [] : [], pl = st && st.place;
    var html = '<div class="clock-head"><h1>' + (open ? 'Clock out' : 'Clock in') + '</h1><span class="muted">' + esc(longDay(d)) + ' ' + d.getUTCDate() + ' ' + Y.MONTHS[d.getUTCMonth()] + '</span></div>';
    if (offline || !navigator.onLine) html += '<div class="clock-note offline"><b>No signal.</b> Clocking in still works: it’s saved on this phone and sends when you’re back online.</div>';
    if (s.err) html += '<div class="clock-note bad">' + esc(s.err) + ' <button class="link" type="button" data-x="clear">OK</button></div>';
    // today's shift
    html += '<section class="card clock-shift">';
    if (!st) html += '<span class="eyebrow">Today</span><b class="big">Can’t check your shift</b><span class="muted">There’s no signal, so your shift can’t be loaded. You can still clock in.</span>';
    else if (day && day.off) html += '<span class="eyebrow">Today</span><b class="big">' + esc(day.off === 'sick' ? 'Off sick' : Y.leave(day.off).label) + '</b><span class="muted">Enjoy your day. You don’t need to clock in.</span>';
    else if (shifts.length) html += '<span class="eyebrow">Your shift today</span><b class="big">' + shifts.map(function (x) { return x.start + ' to ' + x.end; }).join(', ') + '</b>' + (pl ? '<span class="muted">' + esc(pl.name) + '</span>' : '');
    else html += '<span class="eyebrow">Today</span><b class="big">Not on the rota</b><span class="muted">If you’re working anyway, you can still clock in.</span>';
    html += '</section>';
    // where you are, the time and the button
    html += '<section class="clock-main">' +
      (open ? '<div class="clock-open"><b>Clocked in at ' + esc(hm(open.at)) + '</b>' + (open.saved ? '<span class="chip warn">Saved on this phone · waiting to send</span>' : '') +
        (shifts.length ? '<span class="muted">Your shift ends at ' + esc(shifts[shifts.length - 1].end) + '</span>' : '') + '</div>' : '') +
      '<div id="c-where" class="clock-where"></div>' +
      '<div class="clock-now" id="c-now"></div>' +
      '<div id="c-notewrap" class="clock-notewrap" hidden><label><span>Note for your manager <span class="muted">(optional)</span></span><textarea id="c-note" rows="2" maxlength="300" placeholder="For example: collecting stock from London Fields first">' + esc(s.note) + '</textarea></label></div>' +
      (ro ? '<p class="muted small">You’re looking as someone else, so you can’t clock in for them.</p>' : '') +
      '<button class="btn clock-btn ' + (open ? 'out' : 'in') + '" type="button" id="c-btn"' + (ro || (day && day.off && !open) ? ' disabled' : '') + '>' + (open ? 'Clock out' : 'Clock in') + '</button>' +
      (q.length ? '<p class="muted small">' + q.length + (q.length === 1 ? ' clock-in is' : ' clock-ins are') + ' saved on this phone, waiting to send.</p>' : '') +
      '</section>';
    // this week
    if (st && st.week) {
      var past = st.week.filter(function (x) { return x.date <= today && (x.shifts.length || x.pairs.length || x.off); });
      var ahead = st.week.filter(function (x) { return x.date > today && (x.shifts.length || x.off); });
      html += '<section class="card clock-week"><div class="cw-head"><h2>This week</h2><span class="muted">' + hrs(st.worked_week_min) + (st.rota_week_min ? ' of ' + hrs(st.rota_week_min) : '') + ' hours done</span></div><ul class="cw-list">' +
        past.concat(ahead).map(function (x) { return '<li class="' + (x.date === today ? 'now' : x.date > today ? 'later' : '') + '"><b>' + esc(Y.niceDay(x.date)) + '</b><span>' + dayLine(x, today) + '</span></li>'; }).join('') +
        '</ul>' + (past.length + ahead.length ? '' : '<p class="muted">Nothing on the rota this week.</p>') + '</section>';
    }
    html += '<p class="muted small clock-privacy">We keep how far you were from the shop when you clocked in, never where you were.</p>';
    box.innerHTML = html;
    paintNow(); paintWhere();
    var btn = box.querySelector('#c-btn');
    if (btn) btn.onclick = press;
    var note = box.querySelector('#c-note'); if (note) note.oninput = function () { s.note = note.value; };
    box.onclick = function (e) { if (e.target.closest('[data-x="clear"]')) { s.err = ''; paint(); } };
  }
  function longDay(d) { return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getUTCDay()]; }
  // One line for a day: worked times, lateness and anything odd, or the shift still to come.
  function dayLine(x, today) {
    if (x.off) return esc(x.off === 'sick' ? 'Off sick' : Y.leave(x.off).label);
    var sh = x.shifts.map(function (z) { return z.start + ' to ' + z.end; }).join(', ');
    if (x.date > today) return esc(sh);
    if (!x.pairs.length) return x.date === today ? esc(sh) : '<span class="muted">No clock-in' + (sh ? ' (shift ' + esc(sh) + ')' : '') + '</span>';
    var bits = [];
    var a = x.first_in || '?', b = x.open ? 'now' : x.last_out || '?';
    bits.push(esc(a + ' to ' + b));
    if (x.late_min) bits.push('<span class="warn-text">' + x.late_min + ' min late</span>');
    if (x.flags.some(function (f) { return f.kind === 'no_out'; })) bits.push('<span class="warn-text">no clock-out</span>');
    var away = 0; x.pairs.forEach(function (p) { if (p.in && p.in.away_m) away = p.in.away_m; });
    if (away) bits.push(esc(far(away) + ' away'));
    if (x.worked_min) bits.push(esc(hrs(x.worked_min) + 'h'));
    return bits.join(' · ');
  }
  function paintWhere() {
    var el = view && view.querySelector('#c-where'); if (!el) return;
    if (!s.st) { el.innerHTML = '<span class="muted">Your clock-in is saved with the time it happened.</span>'; return; }
    var w = where(), pl = s.st && s.st.place, nw = view.querySelector('#c-notewrap'), html = '', ask = false;
    if (!pl) html = '<span class="muted">No shop set for you today, so your clock-in won’t be checked against a place.</span>';
    else if (pl.lat == null) html = '<span class="muted">' + esc(pl.name) + ' has no map pin yet, so where you are isn’t checked.</span>';
    else if (w && w.inside) html = '<span class="ok-text">You’re at ' + esc(pl.name) + '</span>';
    else if (w) { html = '<b>You’re ' + esc(far(w.d)) + ' from ' + esc(pl.name) + '</b><span class="muted small">You can still clock in. Your manager will see the distance next to it, with your note.</span>'; ask = true; }
    else if (s.geo === 'denied') { html = '<b>Your phone isn’t sharing where you are</b><span class="muted small">You can still clock in. Your manager will see it had no location, with your note. To fix it, allow location for this site in your phone’s settings.</span>'; ask = true; }
    else if (s.geo === 'none') { html = '<b>Your phone couldn’t find where you are</b><span class="muted small">You can still clock in, with a note for your manager.</span>'; ask = true; }
    else html = '<span class="muted">Finding where you are…</span>';
    el.innerHTML = html;
    if (nw) nw.hidden = !ask && !s.note;
  }

  /* ---------- clocking ---------- */
  function press() {
    var btn = view.querySelector('#c-btn'); if (!btn || btn.disabled) return;
    var kind = current() ? 'out' : 'in';
    var fix = s.fix && Date.now() - s.fix.at < 5 * 60000 ? s.fix : null;
    var x = { id: newId(), who: Y.state().me_id, kind: kind, at: new Date().toISOString(), lat: fix ? fix.lat : null, lng: fix ? fix.lng : null, acc: fix ? Math.round(fix.acc) : null, note: (s.note || '').trim().slice(0, 300) || null };
    btn.disabled = true; btn.textContent = kind === 'in' ? 'Clocking in…' : 'Clocking out…';
    var saveHere = function () {
      setQueue(queue().concat([x])); s.note = '';
      Y.toast(kind === 'in' ? 'No signal: clock-in saved on this phone' : 'No signal: clock-out saved on this phone');
      paint(true);
    };
    // Anything already waiting goes first, so the times stay in order.
    if (!navigator.onLine || mineQueued().length) { saveHere(); flush(); return; }
    Y.api('clock', { kind: kind, client_id: x.id, lat: x.lat, lng: x.lng, accuracy: x.acc, note: x.note }).then(function (r) {
      s.st = r.status; s.note = '';
      Y.toast(kind === 'in' ? 'Clocked in at ' + hm(r.event ? r.event.at : x.at) : 'Clocked out at ' + hm(r.event ? r.event.at : x.at));
      paint();
    }, function (e) {
      if (!e.status) { saveHere(); return; }     // the request never got there
      s.err = e.message; paint();
    });
  }

  Y.tabs.clock = { render: render };
})();
