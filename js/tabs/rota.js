/* Rota tab. Every shop and every head-office team has a rota you can open:
 *  - shops: shift times, built in Sameer's Rota Builder or Rota Planner (in a frame, fed from here);
 *  - the stock team (and any team set to "days"): who's in each day, drawn here;
 *  - office teams (set to "holidays only"): their usual days, bank holidays and time off, to see who's off.
 * Overviews (Everyone, All shops, Head office) show the whole company by week or month, with rota statuses
 * and deadlines (js/overview.js). A rota opens to read; Edit rota brings up the tools.
 * Who sees what: admin edits every rota; a manager edits the rotas they look after and sees the overviews for
 * their own people; HR reads every rota; staff see the rotas they're on, once published (a draft stays hidden). */
(function () {
  'use strict';
  var Y = window.Y2K;
  var DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  var MONTHS = Y.MONTHS;
  var OVERVIEWS = [['all', 'Everyone'], ['shops', 'All shops'], ['office', 'Head office']];
  var s = { groupId: '', month: '', week: '', mode: 'view', data: null, dirty: false, saving: false };
  var view, frame, setupTimer = null;

  /* ---------- dates ---------- */
  var pad = Y.pad, d0 = Y.d0, addDays = Y.addDays;
  function days(a, b) { var out = []; for (var x = a; x <= b; x = addDays(x, 1)) out.push(x); return out; }
  function thisMonth() { return Y.today().slice(0, 7); }
  function shiftMonth(m, n) { var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + n; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + '-' + pad(mo + 1); }
  function monthLabel(m) { return MONTHS[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4); }
  function niceDate(str) { var d = d0(str); return DOW[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()].slice(0, 3); }
  function mondayOnOrBefore(str) { var d = d0(str); return addDays(str, -((d.getUTCDay() + 6) % 7)); }

  /* ---------- groups and their people ---------- */
  function isOverview(id) { return OVERVIEWS.some(function (o) { return o[0] === id; }); }
  // The rotas this person can open: every one for HR and admin, otherwise the ones they look after or are on.
  function groups() {
    var all = Y.state().groups || [], me = Y.me();
    if (Y.rank() >= 2) return all;
    var ok = {}; (me.manage || []).concat(me.member || []).forEach(function (id) { ok[id] = 1; });
    return all.filter(function (g) { return ok[g.id]; });
  }
  function overviews() { return Y.rank() >= 1; }
  function canEdit() { return !!s.data && s.data.access === 'edit' && !Y.viewing(); }
  // Booking time off from the rota: managers and up, for anyone on it but themselves (the admin can).
  function canBook(pid) { return Y.rank() >= 1 && !Y.viewing() && !!s.data && s.data.access !== 'published' && (pid == null || pid !== Y.state().me_id || Y.rank() >= 3); }
  function group() { return groups().filter(function (g) { return g.id === s.groupId; })[0]; }
  function daysMode() { var g = group(); return !!g && g.rota_mode === 'days'; }
  function noneMode() { var g = group(); return !!g && g.rota_mode === 'none'; }
  function person(id) { return Y.state().byId[id]; }
  var shopRole = Y.shopRole;
  // The rota's rows: Y.membersOf (teams in their set order; shops' shop-floor staff, managers first,
  // with anyone added or left out in Admin), with short names that stay unique on the rota.
  function membersOf(g) {
    var list = Y.membersOf(g), firsts = {};
    list.forEach(function (p) { var f = Y.first(p); firsts[f] = (firsts[f] || 0) + 1; });
    return list.map(function (p) {
      var f = Y.first(p), sur = (p.full_name || '').trim().split(/\s+/).slice(-1)[0] || '';
      return { id: p.id, first: f, name: firsts[f] > 1 ? f + ' ' + sur.charAt(0) : f, pattern: p.working_pattern || '', manager: /manager|supervisor|lead|founder/i.test(p.job_title || '') };
    });
  }
  // Approved time off and sickness for these people, clipped to the rota's dates.
  function timeOff(mem) {
    var d = s.data, p = d.period, ids = {}; mem.forEach(function (m) { ids[m.id] = 1; });
    function clip(list, kind) {
      return (list || []).filter(function (x) { return ids[x.employee_id]; }).map(function (x) {
        var a = x.start_date < p.start_date ? p.start_date : x.start_date, e = x.end_date || p.end_date;
        return { id: x.id, employee_id: x.employee_id, start_date: a, end_date: e > p.end_date ? p.end_date : e, kind: kind, type: x.type || null };
      }).filter(function (x) { return x.start_date <= x.end_date; });
    }
    return clip(d.holidays, 'holiday').concat(clip(d.sickness, 'sick'));
  }

  /* ---------- the frame's host (Builder / Planner) ---------- */
  Y.rotaHost = {
    context: function () {
      var g = group(), d = s.data, mem = membersOf(g);
      return { group: g, period: d.period, members: mem, setup: d.setup, readonly: s.mode !== 'edit', shifts: d.shifts, timeOff: timeOff(mem) };
    },
    save: function (payload) { return saveRota(payload); },
    saveSetup: function (cfg) {
      if (s.data) s.data.setup = cfg;
      clearTimeout(setupTimer);
      var gid = s.groupId;
      setupTimer = setTimeout(function () { putSetup(gid, cfg); }, 1200);
    },
    showPerson: function (id) { Y.showPerson(id); },
    toast: function (msg) { Y.toast(msg); },
    dirty: function (v) { s.dirty = v; tools(); },
    resize: function () { fit(); }
  };
  function saveRota(payload) {
    return Y.api('rota_save', Object.assign({ group_id: s.groupId }, payload)).then(function (r) {
      s.data.period = r.period; s.data.shifts = payload.shifts;
      if (payload.setup !== undefined) { clearTimeout(setupTimer); s.data.setup = payload.setup; }
      s.dirty = false; s.saving = false; tools(); return r;
    }, function (e) {
      s.saving = false; tools(); throw e;
    });
  }
  function putSetup(gid, cfg) {
    if (!canEdit()) return Promise.resolve();
    return Y.api('setup_save', { group_id: gid, setup: cfg }).catch(function (e) { Y.toast('Setup not saved: ' + e.message); });
  }
  // Builder or Planner: saved with the rota's setup, so everyone sees the same one.
  function tool() { var st = s.data && s.data.setup; return st && st.tool === 'planner' ? 'planner' : 'builder'; }
  function setTool(t) {
    if (t === tool() || !leave()) return;
    clearTimeout(setupTimer);
    s.data.setup = Object.assign({}, s.data.setup || {}, { tool: t });
    putSetup(s.groupId, s.data.setup);
    mount();
  }
  function fit() {
    if (!frame || !frame.contentDocument || !frame.contentDocument.body) return;
    frame.style.height = Math.max(300, frame.contentDocument.documentElement.scrollHeight) + 'px';
  }

  /* ---------- page ---------- */
  function render(el) {
    view = el;
    var gs = groups(), q = Y.hashQuery();
    if (q.group && ((isOverview(q.group) && overviews()) || gs.some(function (g) { return g.id === q.group; }))) s.groupId = q.group;
    if (/^\d{4}-\d{2}$/.test(q.month || '')) s.month = q.month;
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.week || '')) s.week = q.week;
    if (isOverview(s.groupId) && !overviews()) s.groupId = '';
    if (!isOverview(s.groupId) && !group()) s.groupId = overviews() ? 'all' : homeGroup();
    if (!s.groupId) {
      view.innerHTML = '<div class="empty-note">You’re not on a rota yet. When your manager adds you to one and publishes it, it shows here.</div>';
      return;
    }
    if (!s.month) s.month = thisMonth();
    s.mode = 'view';
    var opt = function (id, label, hint) { return '<option value="' + Y.esc(id) + '"' + (id === s.groupId ? ' selected' : '') + '>' + Y.esc(label) + (hint ? ' · ' + hint : '') + '</option>'; };
    var hint = function (g) { return g.rota_mode === 'none' ? 'time off' : g.rota_mode === 'days' ? 'days' : ''; };
    view.innerHTML =
      '<div class="bar rota-bar">' +
      '<select id="r-group" aria-label="Rota">' + (overviews() ? '<optgroup label="' + (Y.rank() >= 2 ? 'Whole company' : 'Your people') + '">' + OVERVIEWS.map(function (o) { return opt(o[0], o[1]); }).join('') + '</optgroup>' : '') +
      optgroup('Shops', gs.filter(function (g) { return g.kind === 'shop'; }).map(function (g) { return opt(g.id, g.name, hint(g)); }).join('')) +
      optgroup('Head office teams', gs.filter(function (g) { return g.kind === 'team'; }).map(function (g) { return opt(g.id, g.name, hint(g)); }).join('')) + '</select>' +
      '<div class="monthnav" id="r-nav"><button class="btn small ghost" id="r-prev" type="button" aria-label="Previous month">‹</button><b id="r-month"></b><button class="btn small ghost" id="r-next" type="button" aria-label="Next month">›</button></div>' +
      '</div><div id="rota-tools" class="actions rota-tools"></div><div id="rota-reqs"></div><div id="rota-body"></div>';
    view.querySelector('#r-group').onchange = function (e) { if (leave()) { s.groupId = e.target.value; s.mode = 'view'; load(); } else e.target.value = s.groupId; };
    view.querySelector('#r-prev').onclick = function () { if (leave()) { s.month = shiftMonth(s.month, -1); s.mode = 'view'; load(); } };
    view.querySelector('#r-next').onclick = function () { if (leave()) { s.month = shiftMonth(s.month, 1); s.mode = 'view'; load(); } };
    view.querySelector('#rota-tools').onclick = onTool;
    Y.onDecide(view.querySelector('#rota-reqs'), decided);
    Y.leaving = function () { return !s.dirty || leave(); };
    load();
  }
  function optgroup(label, inner) { return inner ? '<optgroup label="' + label + '">' + inner + '</optgroup>' : ''; }
  // Staff land on the rota they're on (their home shop first).
  function homeGroup() {
    var me = Y.state().byId[Y.state().me_id], gs = groups();
    var mine = me ? Y.rotaGroupsFor(me).filter(function (g) { return gs.indexOf(g) >= 0; }) : [];
    return (mine[0] || gs[0] || {}).id || '';
  }
  function leave() { return !s.dirty || window.confirm('This rota has changes that aren’t saved. Leave without saving?'); }
  function setHash() {
    var h = '#rota?group=' + encodeURIComponent(s.groupId) + '&month=' + s.month + (isOverview(s.groupId) && s.week ? '&week=' + s.week : '');
    if (location.hash !== h) history.replaceState(null, '', h);
  }

  function load() {
    s.data = null; s.dirty = false;
    setHash();
    view.querySelector('#rota-reqs').innerHTML = '';
    var body = view.querySelector('#rota-body');
    if (isOverview(s.groupId)) {
      view.querySelector('#r-nav').hidden = true;
      view.querySelector('#rota-tools').innerHTML = '';
      body.innerHTML = '<div class="loading">Loading…</div>';
      body.onclick = null;
      var want = s.groupId;
      Y.need('/js/overview.js').then(function () {
        if (want !== s.groupId) return;
        Y.overview.render(body, {
          scope: s.groupId, month: s.month, week: s.week,
          onState: function (st) { s.month = st.month; s.week = st.week; setHash(); },
          open: function (gid, month) { s.groupId = gid; s.month = month || s.month; view.querySelector('#r-group').value = gid; load(); }
        });
      }).catch(function (e) { body.innerHTML = '<p class="err">' + Y.esc(e.message) + '</p>'; });
      return;
    }
    view.querySelector('#r-nav').hidden = false;
    view.querySelector('#r-month').textContent = monthLabel(s.month);
    tools();
    body.innerHTML = '<div class="loading">Loading…</div>';
    var want2 = s.groupId + s.month;
    Y.api('rota_get', { group_id: s.groupId, month: s.month }).then(function (r) {
      if (want2 !== s.groupId + s.month) return;
      s.data = r; mount();
    }).catch(function (e) { body.innerHTML = '<p class="err">' + Y.esc(e.message) + '</p>'; });
  }

  function mount() {
    s.dirty = false; s.saving = false; frame = null;
    tools(); reqPaint();
    var body = view.querySelector('#rota-body');
    if (s.data.hidden) {
      body.onclick = null;
      body.innerHTML = '<div class="empty-note">The ' + Y.esc(monthLabel(s.month)) + ' rota isn’t out yet. It shows here as soon as your manager publishes it.</div>';
      return;
    }
    if (daysMode() || noneMode()) { dayStart(); return; }
    body.onclick = null;
    body.innerHTML = '<iframe class="builder" title="Rota" src="/rota/' + tool() + '.html"></iframe>';
    frame = body.querySelector('iframe');
    frame.addEventListener('load', function () {
      fit();
      try { new ResizeObserver(fit).observe(frame.contentDocument.body); } catch (e) { /* older browsers: fit() runs on each render */ }
    });
  }
  function setMode(m) {
    if (m === s.mode) return;
    if (m === 'view' && !leave()) return;
    s.mode = m; mount();
  }

  function tools() {
    var el = view && view.querySelector('#rota-tools'); if (!el) return;
    var d = s.data;
    if (!d) { el.innerHTML = ''; return; }
    var p = d.period, when = '<span class="muted small">' + Y.esc(niceDate(p.start_date) + ' to ' + niceDate(p.end_date)) + '</span>';
    if (d.hidden) { el.innerHTML = '<span class="chip">Not out yet</span>' + when; return; }
    if (noneMode()) {
      el.innerHTML = '<span class="chip" title="This team has no shifts: the rota shows usual days and time off">Time off only</span>' + when + '<span class="grow"></span>' +
        (canBook() ? '<button class="btn small" type="button" data-act="sick">Add sick day</button><button class="btn small primary" type="button" data-act="hol">Add time off</button>' : '');
      return;
    }
    var pub = p.status === 'published', edit = s.mode === 'edit' && canEdit();
    var chip = !p.id ? '<span class="chip">Not started</span>'
      : pub ? '<span class="chip ok" title="Everyone on this rota can see it">Published</span>'
      : '<span class="chip warn" title="Only managers can see this rota until it’s published">Draft</span>';
    if (s.dirty) chip = '<span class="chip warn">Unsaved changes</span>';
    var html = chip + when + '<span class="grow"></span>';
    if (!edit) {
      if (canBook()) html += '<button class="btn small ghost" type="button" data-act="hol">Add time off</button>';
      if (canEdit()) {
        if (p.id) html += '<button class="btn small" type="button" data-act="publish">' + (pub ? 'Unpublish' : 'Publish') + '</button>';
        html += '<button class="btn small primary" type="button" data-act="edit">Edit rota</button>';
      }
    } else {
      if (!daysMode()) {
        var t = tool();
        html += '<div class="seg tool" role="group" aria-label="How to build it">' +
          '<button type="button" data-tool="builder" aria-pressed="' + (t === 'builder') + '" title="Builds the rota for you from the team and what each day needs">Builder</button>' +
          '<button type="button" data-tool="planner" aria-pressed="' + (t === 'planner') + '" title="A free-form grid: type each shift yourself">Planner</button></div>';
      }
      html += '<button class="btn small" type="button" data-act="upload">Upload</button>' +
        '<button class="btn small' + (s.dirty ? ' primary' : '') + '" type="button" data-act="save"' + (s.dirty && !s.saving ? '' : ' disabled') + '>' + (s.saving ? 'Saving…' : s.dirty ? 'Save' : 'Saved') + '</button>' +
        '<button class="btn small' + (s.dirty ? '' : ' primary') + '" type="button" data-act="done">Done</button>';
    }
    el.innerHTML = html;
  }

  function onTool(e) {
    var tb = e.target.closest('[data-tool]'); if (tb) { setTool(tb.getAttribute('data-tool')); return; }
    var b = e.target.closest('[data-act]'); if (!b) return;
    var act = b.getAttribute('data-act');
    if (act === 'edit') { if (canEdit()) setMode('edit'); }
    if (act === 'done') setMode('view');
    if (act === 'upload') pickFile();
    if (act === 'hol') { if (leave()) Y.form('holiday', {}, reloadAfter); }
    if (act === 'sick') Y.form('sick', {}, reloadAfter);
    if (act === 'save') {
      if (daysMode()) { daySave(); return; }
      var W = frame && frame.contentWindow, T = W && (W.Y2KB || W.Y2KP);
      if (T && T.save && T.save()) { s.saving = true; tools(); }
    }
    if (act === 'publish') {
      var p = s.data.period; b.disabled = true;
      Y.api('rota_publish', { period_id: p.id, publish: p.status !== 'published' }).then(function (r) {
        s.data.period = r.period; tools(); Y.toast(r.period.status === 'published' ? 'Published. Everyone on it can see it.' : 'Back to draft. Only managers can see it.');
      }).catch(function (x) { b.disabled = false; Y.toast(x.message); });
    }
  }
  function reloadAfter() { s.dirty = false; load(); }

  /* ---------- requests waiting on this rota ----------
   * Shown above the rota while reading or building it, so a manager can see the cover before deciding. */
  function reqPaint() {
    var el = view && view.querySelector('#rota-reqs'); if (!el) return;
    var d = s.data, ids = {};
    if (d) membersOf(group()).forEach(function (m) { ids[m.id] = 1; });
    var list = d ? (d.requests || []).filter(function (r) { return ids[r.employee_id]; }) : [];
    if (!list.length) { el.innerHTML = ''; return; }
    var secs = Y.sections();
    el.innerHTML = '<section class="card reqs"><h2>Time off asked for <span class="chip warn">' + list.length + '</span></h2>' + list.map(function (r) { return Y.requestHtml(r, secs); }).join('') + '</section>';
  }
  function decided(h, ok) {
    var d = s.data; if (!d) return;
    d.requests = (d.requests || []).filter(function (r) { return r.id !== h.id; });
    if (ok) d.holidays = (d.holidays || []).concat([h]);
    reqPaint();
    if (!ok) { if (daysMode() || noneMode()) dayPaint(); return; }
    if (daysMode() || noneMode()) dayPaint();
    else if (!s.dirty) mount();
    else Y.toast('Approved. Save the rota and it will show on it.');
  }

  /* ---------- days rota (stock team) and time-off view (office teams) ----------
   * Days: mark who's in each day. Each day in saves as the usual day (setup.day, default 9:00 to 5:30
   * with a 30 minute unpaid break), so timesheets and payroll can count hours later.
   * Time off only: each person's usual days (from their profile, Monday to Friday unless set) show as in,
   * with bank holidays, time off and sickness on top. Tap a day to book time off. */
  var dmap = {};
  function usualDay() { var u = (s.data.setup && s.data.setup.day) || {}; return { start: u.start || '09:00', end: u.end || '17:30', brk: u.brk != null ? u.brk : 30 }; }
  function hm5(t) { return String(t).slice(0, 5); }
  function shortTime(t) { var h = +t.slice(0, 2), m = t.slice(3, 5); h = h % 12 || 12; return h + (m === '00' ? '' : ':' + m); }
  function dayStart() {
    dmap = {};
    (s.data.shifts || []).forEach(function (sh) { dmap[sh.employee_id + '|' + sh.shift_date] = { start_time: hm5(sh.start_time), end_time: hm5(sh.end_time), break_minutes: sh.break_minutes, note: sh.note || null }; });
    dayPaint();
  }
  function offLabel(o) { return o.kind === 'sick' ? 'Sick' : o.type && o.type !== 'holiday' ? (Y.TYPES[o.type] || Y.TYPES.other).label.split(' ')[0] : 'Holiday'; }
  function dayPaint() {
    var d = s.data, p = d.period, g = group(), mem = membersOf(g), none = noneMode(), edit = s.mode === 'edit' && !none, u = usualDay();
    var off = {}; timeOff(mem).forEach(function (x) { days(x.start_date, x.end_date).forEach(function (dt) { var k = x.employee_id + '|' + dt; if (!off[k] || x.kind === 'sick') off[k] = x; }); });
    var asked = {}; (d.requests || []).forEach(function (r) { days(r.start_date, r.end_date).forEach(function (dt) { asked[r.employee_id + '|' + dt] = r; }); });
    var usual = {}; mem.forEach(function (m) { usual[m.id] = Y.usualDays(person(m.id)) || []; });
    var all = days(p.start_date, p.end_date), html = '', t = Y.today();
    var paid = (mins(u.end) - mins(u.start) - u.brk) / 60;
    html += '<p class="muted small daynote">' + (none
      ? 'Usual days come from each profile (Monday to Friday unless set). Tap a day to book time off; time off and sick days come from the Time off tab.'
      : (edit ? 'Tap a day to mark someone in or off. ' : '') + 'A day in counts as ' + shortTime(u.start) + ' to ' + shortTime(u.end) + ' (' + paid + ' paid hours). Time off and sick days come from the Time off tab.') + '</p>';
    if (!mem.length) { view.querySelector('#rota-body').innerHTML = '<p class="muted">Nobody is on this rota yet. Add people in Admin, Teams and rotas.</p>'; return; }
    for (var w = 0; w * 7 < all.length; w++) {
      var wk = all.slice(w * 7, w * 7 + 7);
      html += '<div class="dweek"><h3 class="eyebrow">Week of ' + Y.esc(niceDate(wk[0])) + '</h3><div class="scroll"><table class="days' + (edit ? ' editing' : '') + (none ? ' tapadd' : '') + '"><thead><tr><th class="nm">Name</th>' +
        wk.map(function (dt) {
          var x = d0(dt), bh = Y.bankHoliday(dt);
          return '<th class="' + (x.getUTCDay() % 6 === 0 ? 'we' : '') + (dt === t ? ' now' : '') + (bh ? ' bh' : '') + '"' + (bh ? ' title="' + Y.esc(bh) + '"' : '') + '>' + DOW[x.getUTCDay()] + '<small>' + x.getUTCDate() + ' ' + MONTHS[x.getUTCMonth()].slice(0, 3) + '</small>' + (bh ? '<em>Bank hol</em>' : '') + '</th>';
        }).join('') +
        '<th class="tot">' + (none ? 'In' : 'Days') + '</th></tr></thead><tbody>';
      mem.forEach(function (m) {
        var n = 0;
        html += '<tr><td class="nm"><button class="link" type="button" data-person="' + Y.esc(m.id) + '">' + Y.esc(m.name) + '</button></td>' + wk.map(function (dt) {
          var k = m.id + '|' + dt, sh = dmap[k], o = off[k], we = d0(dt).getUTCDay() % 6 === 0, bh = Y.bankHoliday(dt), cls = we ? 'we' : '', inner = '', ttl = '';
          var isUsual = none && usual[m.id].indexOf(d0(dt).getUTCDay()) >= 0;
          if (o) { cls += ' ' + (o.kind === 'sick' ? 'sick' : o.type && o.type !== 'holiday' ? 'leave' : 'holiday'); inner = offLabel(o); ttl = o.kind === 'sick' ? 'Sick' : (Y.TYPES[o.type || 'holiday'] || Y.TYPES.other).label; }
          else if (sh) {
            n++; cls += ' in';
            inner = sh.start_time === u.start && sh.end_time === u.end ? 'In' : shortTime(sh.start_time) + '–' + shortTime(sh.end_time);
          } else if (isUsual && bh) { cls += ' bhday'; inner = 'Bank hol'; ttl = bh; }
          else if (isUsual) { n++; cls += ' usual'; inner = 'In'; }
          if (!o && asked[k]) { cls += ' asked'; if (!sh && !isUsual) inner = 'Asked'; else inner += '?'; ttl = 'Asked for time off'; }
          var label = Y.esc(m.name + ' ' + niceDate(dt));
          var cell = inner ? '<span>' + inner + '</span>' : '';
          if (edit && !o) cell = '<button type="button" data-k="' + Y.esc(k) + '" aria-label="' + label + '">' + cell + '</button>';
          else if (none && canBook(m.id)) cell = '<button type="button" data-tap="' + Y.esc(k) + '"' + (o && o.kind !== 'sick' ? ' data-hol="' + Y.esc(o.id) + '"' : o ? ' data-sick="' + Y.esc(o.id) + '"' : '') + ' aria-label="' + label + '">' + cell + '</button>';
          return '<td class="' + cls + '"' + (ttl ? ' title="' + Y.esc(ttl) + '"' : '') + '>' + cell + '</td>';
        }).join('') + '<td class="tot">' + (n || '') + '</td></tr>';
      });
      html += '</tbody><tfoot><tr><td class="nm">In</td>' + wk.map(function (dt) {
        var dw = d0(dt).getUTCDay(), bh = Y.bankHoliday(dt);
        var c = mem.filter(function (m) { var k = m.id + '|' + dt; return !off[k] && (dmap[k] || (none && !bh && usual[m.id].indexOf(dw) >= 0)); }).length;
        return '<td class="' + (dw % 6 === 0 ? 'we' : '') + '">' + (c || '–') + '</td>';
      }).join('') + '<td></td></tr></tfoot></table></div></div>';
    }
    if (!none && !d.shifts.length && !Object.keys(dmap).length) html = '<div class="empty-note">' + (edit ? 'Tap a day to mark someone in.' : 'Nothing on this rota yet. Press Edit rota to fill it in.') + '</div>' + html;
    var body = view.querySelector('#rota-body');
    body.innerHTML = html;
    body.onclick = function (e) {
      var tap = e.target.closest('[data-tap]');
      if (tap) {
        var hid = tap.getAttribute('data-hol'), sid = tap.getAttribute('data-sick');
        if (hid) { var h = (s.data.holidays || []).filter(function (x) { return x.id === hid; })[0]; if (h) Y.form('holiday', h, reloadAfter); return; }
        if (sid) { var k0 = (s.data.sickness || []).filter(function (x) { return x.id === sid; })[0]; if (k0) Y.form('sick', k0, reloadAfter); return; }
        var kk = tap.getAttribute('data-tap').split('|'), ask = asked[tap.getAttribute('data-tap')];
        if (ask) { Y.toast('That day is asked for: approve or decline it above'); return; }
        Y.form('holiday', { employee_id: kk[0], start_date: kk[1], end_date: kk[1] }, reloadAfter);
        return;
      }
      var c = e.target.closest('[data-k]'); if (!c || s.mode !== 'edit') return;
      var k = c.getAttribute('data-k');
      if (dmap[k]) delete dmap[k]; else dmap[k] = { start_time: u.start, end_time: u.end, break_minutes: u.brk, note: null };
      s.dirty = true; tools(); dayPaint();
    };
  }
  function mins(t) { var x = String(t).split(':'); return +x[0] * 60 + +x[1]; }
  function dayShifts() {
    var p = s.data.period, ids = {}; membersOf(group()).forEach(function (m) { ids[m.id] = 1; });
    return Object.keys(dmap).map(function (k) {
      var x = k.split('|'), sh = dmap[k];
      return { employee_id: x[0], shift_date: x[1], start_time: sh.start_time, end_time: sh.end_time, break_minutes: sh.break_minutes, note: sh.note };
    }).filter(function (sh) { return ids[sh.employee_id] && sh.shift_date >= p.start_date && sh.shift_date <= p.end_date; });
  }
  function daySave() {
    var p = s.data.period;
    s.saving = true; tools();
    saveRota({ start_date: p.start_date, end_date: p.end_date, shifts: dayShifts() }).then(function (r) {
      Y.toast(r.saved + ' days saved'); dayPaint();
    }).catch(function (e) { s.dirty = true; tools(); Y.toast(e.message); });
  }
  // from an upload: replaces the days in the file's weeks
  function dayImport(d) {
    var p = s.data.period, end = addDays(d.start, d.weeks * 7 - 1);
    p.start_date = d.start; p.end_date = end;
    dmap = {};
    d.shifts.forEach(function (sh) { dmap[sh.employee_id + '|' + sh.shift_date] = { start_time: sh.start_time, end_time: sh.end_time, break_minutes: sh.break_minutes != null ? sh.break_minutes : usualDay().brk, note: sh.note || null }; });
    s.mode = 'edit'; s.dirty = true; tools(); dayPaint();
    Y.toast(d.shifts.length + ' days loaded. Check them, then press Save');
  }

  /* ---------- upload (master rota / stock team rota layouts) ---------- */

  function parseShift(str) {
    var raw = String(str || '').toLowerCase(), brk = null, bm;
    if ((bm = /\((?:[^)]*?)(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minutes)\b/.exec(raw))) brk = Math.round(+bm[1] * (/^h/.test(bm[2]) ? 60 : 1));
    var t = raw.replace(/\(.*$/, '').replace(/[*?]/g, '').trim().replace(/[–—]/g, '-').replace(/\s+/g, '').replace(/\bto\b/g, '-');
    var m = /^(\d{1,2})(?:[:.]?(\d{2}))?(am|pm)?-(\d{1,2})(?:[:.]?(\d{2}))?(am|pm)?$/.exec(t);
    if (!m) return null;
    function to24(h, mi, ap) { h = +h; mi = +(mi || 0); if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; return h * 60 + mi; }
    var a = to24(m[1], m[2], m[3]), b = to24(m[4], m[5], m[6]);
    if (!m[6] && b <= a && b < 12 * 60) b += 12 * 60;   // "10-6" means 10:00 to 18:00
    if (a >= b || b > 24 * 60 - 1 || +(m[2] || 0) > 59 || +(m[5] || 0) > 59) return null;
    var f = function (x) { return pad(Math.floor(x / 60)) + ':' + pad(x % 60); };
    return { start: f(a), end: f(b), brk: brk != null && brk <= 240 ? brk : null };
  }

  function dialog(html, onReady) {
    var d = document.createElement('dialog'); d.className = 'dlg' + (/class="formgrid wide"/.test(html) ? ' wide' : ''); d.innerHTML = html;
    document.body.appendChild(d);
    d.addEventListener('close', function () { d.remove(); });
    d.addEventListener('click', function (e) { if (e.target === d) d.close(); });
    d.showModal(); if (onReady) onReady(d);
    return d;
  }

  function pickFile() {
    var inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.csv,.xlsx,.xls,text/csv';
    inp.onchange = function () { if (inp.files[0]) readFile(inp.files[0]); };
    inp.click();
  }

  function readFile(file) {
    if (file.size > 5 * 1024 * 1024) { Y.toast('That file is over 5 MB'); return; }
    if (/\.xlsx?$/i.test(file.name)) {
      loadXlsx().then(function (X) {
        return file.arrayBuffer().then(function (buf) {
          var wb = X.read(buf, { type: 'array', cellDates: true });
          // raw values, so real dates arrive as dates (not as text in the sheet's own date format)
          var cellText = function (v) {
            if (v instanceof Date) { var d = new Date(v.getTime() + 12 * 3600e3); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
            return v == null ? '' : String(v);
          };
          var get = function (name) { return X.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' }).map(function (r) { return r.map(cellText); }); };
          if (wb.SheetNames.length === 1) parseRows(get(wb.SheetNames[0]));
          else pickSheet(wb.SheetNames, function (name) { parseRows(get(name)); });
        });
      }).catch(function () { Y.toast('Couldn’t read that Excel file'); });
    } else {
      file.text().then(function (t) { parseRows(parseCsv(t)); });
    }
  }

  function pickSheet(names, done) {
    var mi = +s.month.slice(5, 7) - 1, full = MONTHS[mi].toLowerCase(), abbr = full.slice(0, 3);
    var st = group(), words = (st ? st.name : '').toLowerCase().split(/\s+/).filter(function (w) { return w.length > 2; });
    var codes = st && st.kind === 'shop' ? storeCodes(st) : [];
    function score(n) {
      var l = n.toLowerCase(), sc = 0;
      if (l.indexOf(full) >= 0) sc += 4; else if (new RegExp('\\b' + abbr).test(l)) sc += 3;
      words.forEach(function (w) { if (l.indexOf(w) >= 0) sc += 2; });
      codes.forEach(function (c) { if (new RegExp('\\b' + c + '\\b').test(l)) sc += 2; });
      if (/template|mock|scenario|\(\d\)|sheet\d*$/.test(l)) sc -= 2;
      return sc;
    }
    var best = names.slice().sort(function (a, b) { return score(b) - score(a); })[0];
    dialog('<form method="dialog" class="formgrid"><h2>Which tab?</h2><p class="muted">This workbook has ' + names.length + ' tabs. Pick the one to upload.</p>' +
      '<label>Tab<select name="t">' + names.map(function (n) { return '<option' + (n === best ? ' selected' : '') + '>' + Y.esc(n) + '</option>'; }).join('') + '</select></label>' +
      '<div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="submit">Next</button></div></form>', function (d) {
      var f = d.querySelector('form');
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'cancel') return;
        e.preventDefault(); var n = f.t.value; d.close(); done(n);
      });
    });
  }

  function storeCodes(st) {
    if (!st) return [];
    var n = st.name.toLowerCase(), w = n.split(/\s+/), out = [n.replace(/\s+/g, '')];
    out.push(w.map(function (x) { return x[0]; }).join(''));
    if (w.length > 1) out.push(w.slice(0, 2).map(function (x) { return x[0]; }).join(''));
    w.forEach(function (x) { if (x.length > 2) out.push(x); });
    return out;
  }

  function allCodes() {
    var c = {}; Y.state().stores.forEach(function (st) { storeCodes(st).forEach(function (x) { c[x] = 1; }); });
    ['ho', 'hq', 'office', 'wholesale', 'stock', 'lf', 'cw'].forEach(function (x) { c[x] = 1; });
    return c;
  }

  function loadXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return new Promise(function (res, rej) {
      var sc = document.createElement('script'); sc.src = '/vendor/xlsx.full.min.js';
      sc.onload = function () { res(window.XLSX); }; sc.onerror = rej; document.head.appendChild(sc);
    });
  }

  function parseCsv(t) {
    var rows = [], row = [], cur = '', q = false;
    t = t.replace(/^﻿/, '');
    for (var i = 0; i < t.length; i++) {
      var c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }

  function toDate(v) {
    var t = String(v || '').trim(), m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t))) return m[1] + '-' + m[2] + '-' + m[3];
    if ((m = /^(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2,4}))?$/.exec(t))) {
      var y = m[3] ? (m[3].length === 2 ? '20' + m[3] : m[3]) : (s.data ? s.data.period.start_date : s.month).slice(0, 4);
      return y + '-' + pad(+m[2]) + '-' + pad(+m[1]);
    }
    if ((m = /^(?:[a-z]{2,9}\s+)?(\d{1,2})(?:st|nd|rd|th)?$/i.exec(t))) {
      var dd = +m[1], hit = days(s.data.period.start_date, s.data.period.end_date).filter(function (d) { return +d.slice(8) === dd; });
      return hit[0] || null;
    }
    return null;
  }

  function key(x) { return String(x || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

  function matcher() {
    var exact = {}, first = {};
    function put(map, k, id) { k = key(k); if (!k) return; (map[k] = map[k] || []); if (map[k].indexOf(id) < 0) map[k].push(id); }
    Y.state().employees.forEach(function (p) {
      if (p.role_status === 'Hiring' || p.active === false) return;
      var pref = (p.preferred_name || '').trim(), full = (p.full_name || '').trim();
      [p.employee_id, full, pref, pref && full ? pref.split(/\s+/)[0] + ' ' + full.split(/\s+/).slice(-1)[0] : ''].forEach(function (k) { put(exact, k, p.id); });
      put(first, full.split(/\s+/)[0], p.id); put(first, pref.split(/\s+/)[0], p.id);
    });
    return function (name) { var k = key(name); if (!k) return []; return exact[k] || first[k] || []; };
  }

  function parseRows(rows) {
    rows = rows.map(function (r) { return r.map(function (c) { return String(c == null ? '' : c).replace(/ /g, ' ').trim(); }); });
    if (rows.filter(function (r) { return r.some(Boolean); }).length < 2) { Y.toast('That file looks empty'); return; }
    var match = matcher(), found = [], bad = [], hol = 0, away = 0, sick = 0, hols = [];
    var head = (rows.filter(function (r) { return r.some(Boolean); })[0] || []).map(function (h) { return h.toLowerCase(); });
    var col = function (re) { for (var i = 0; i < head.length; i++) if (re.test(head[i])) return i; return -1; };
    var iDate = col(/^date$/), iStart = col(/^start/), iEnd = col(/^(end|finish)/), iName = col(/^(name|employee|employee id|staff|id)$/);
    var codes = allCodes(), allDates = {};

    if (iDate >= 0 && iStart >= 0 && iEnd >= 0) {
      // list layout: one row per shift
      var iBreak = col(/^break/), iNote = col(/^note/);
      if (iName < 0) iName = 0;
      rows.slice(1).forEach(function (r, n) {
        var nm = r[iName], d = toDate(r[iDate]), t = parseShift(r[iStart] + '-' + r[iEnd]);
        if (!nm) return;
        if (!d || !t) { bad.push(r[iStart] + '-' + r[iEnd]); return; }
        allDates[d] = 1;
        found.push({ label: nm, row: n, block: 0, shift_date: d, start_time: t.start, end_time: t.end, break_minutes: iBreak >= 0 && r[iBreak] !== '' ? +r[iBreak] : t.brk, note: iNote >= 0 ? r[iNote] : '' });
      });
    } else {
      // grid layout: names down the side, dates across the top. The master rota stacks one
      // week block under another, each with its own date row, so every date row starts a block.
      var dates = null, first = 0, block = 0;
      rows.forEach(function (r, n) {
        var ds = r.map(function (c) { return toDate(c); });
        if (ds.filter(Boolean).length >= 5) {
          dates = ds; block++; first = ds.findIndex(Boolean);
          ds.forEach(function (d) { if (d) allDates[d] = 1; });
          return;
        }
        if (!dates) return;
        var nm = ''; for (var j = Math.min(first, r.length) - 1; j >= 0; j--) if (r[j]) { nm = r[j]; break; }
        if (!nm || /^(total|hours|name|w\/c)/i.test(nm) || codes[key(nm)]) return;   // store labels such as BL, MENS, MSSY
        var cells = [], readable = 0;
        r.forEach(function (c, j) {
          if (!dates[j] || !c) return;
          var v = c.toLowerCase().replace(/[^a-z0-9:.\-– ]/g, '').trim(), t;
          if (/^(off|x|-|rest|n\/a|na|day off)$/.test(v)) { readable++; return; }
          if (/^(h|hol|holiday|al|annual leave|bh)$/.test(v)) { readable++; cells.push({ kind: 'hol', date: dates[j] }); return; }
          if (/^(s|sick|sickness)$/.test(v)) { readable++; cells.push({ kind: 'sick' }); return; }
          if (codes[v.replace(/\s+/g, '')]) { readable++; cells.push({ kind: 'away' }); return; }
          if ((t = parseShift(c))) { readable++; cells.push({ kind: 'shift', date: dates[j], t: t, note: /[*?]/.test(c) ? c : '' }); return; }
          cells.push({ kind: 'bad', text: c });
        });
        // A row of notes (e.g. "delivery + stock count") is not a person's row.
        if (!readable) return;
        cells.forEach(function (x) {
          if (x.kind === 'hol') { hol++; hols.push({ label: nm, date: x.date }); } else if (x.kind === 'sick') sick++; else if (x.kind === 'away') away++;
          else if (x.kind === 'bad') bad.push(x.text);
          else found.push({ label: nm, row: n, block: block, shift_date: x.date, start_time: x.t.start, end_time: x.t.end, break_minutes: x.t.brk, note: x.note ? 'From upload: ' + x.note.slice(0, 60) : '' });
        });
        if (!cells.some(function (x) { return x.kind === 'shift'; })) found.push({ label: nm, row: n, block: block, empty: true });
      });
      if (!block) { Y.toast('Couldn’t find dates across the top or Date, Start and End columns'); return; }
    }

    // Resolve names: unique match, else the store of the people listed just above and below.
    var labels = {};
    found.forEach(function (x) { (labels[x.label] = labels[x.label] || { rows: [] }).rows.push(x); });
    Object.keys(labels).forEach(function (nm) { labels[nm].cands = match(nm); });
    var rowsSeen = found.filter(function (x, i, a) { return i === 0 || a[i - 1].row !== x.row; });
    Object.keys(labels).forEach(function (nm) {
      var L = labels[nm];
      if (L.cands.length === 1) { L.pid = L.cands[0]; return; }
      if (L.cands.length < 2) return;
      var near = {};
      L.rows.forEach(function (x) {
        var i = rowsSeen.findIndex(function (y) { return y.row === x.row; });
        [[i - 1, 2], [i + 1, 2], [i - 2, 1], [i + 2, 1]].forEach(function (kw) {
          var y = rowsSeen[kw[0]], c = y && match(y.label);
          if (y && y.block === x.block && c.length === 1) { var p = person(c[0]); if (p) near[p.location] = (near[p.location] || 0) + kw[1]; }
        });
      });
      var sc = L.cands.map(function (id) { var p = person(id); return { id: id, n: p ? near[p.location] || 0 : 0 }; }).sort(function (a, b) { return b.n - a.n; });
      if (sc[0].n > 0 && sc[0].n > sc[1].n) L.pid = sc[0].id;
    });

    var dl = Object.keys(allDates).sort();
    preview(found.filter(function (x) { return !x.empty; }), labels, { from: dl[0], to: dl[dl.length - 1], bad: bad, hol: hol, hols: hols, sick: sick, away: away });
  }

  function preview(found, labels, info) {
    var g = group(), mem = membersOf(g), isMem = {};
    mem.forEach(function (m) { isMem[m.id] = 1; });
    // Prefer someone on this rota when a name could be more than one person.
    Object.keys(labels).forEach(function (n) {
      var L = labels[n], on = L.cands.filter(function (id) { return isMem[id]; });
      if (on.length === 1) L.pid = on[0];
    });
    Object.keys(labels).forEach(function (n) { if (!labels[n].rows.some(function (x) { return !x.empty; })) delete labels[n]; });
    var names = Object.keys(labels).sort(function (a, b) { return (isMem[labels[a].pid] ? 1 : 0) - (isMem[labels[b].pid] ? 1 : 0) || a.localeCompare(b); });
    var span = info.from ? Math.round((d0(info.to) - d0(info.from)) / 864e5) + 1 : 0;
    if (!span) { Y.toast('No shifts found in that file'); return; }
    var start = mondayOnOrBefore(info.from), weeks = Math.min(6, Math.ceil((Math.round((d0(info.to) - d0(start)) / 864e5) + 1) / 7));
    var end = addDays(start, weeks * 7 - 1);
    var opts = function (L) {
      var o = function (m) { return '<option value="' + Y.esc(m.id) + '"' + (m.id === L.pid ? ' selected' : '') + '>' + Y.esc(m.name) + '</option>'; };
      return '<option value="">Skip</option>' + mem.map(o).join('');
    };
    var notes = [];
    if (info.hol) notes.push(info.hol + ' holiday day' + (info.hol === 1 ? '' : 's') + ' (H) go in as holidays.');
    if (info.away) notes.push(info.away + ' day' + (info.away === 1 ? '' : 's') + ' marked with another store’s name and no times were skipped.');
    if (info.bad.length) notes.push(info.bad.length + ' cell' + (info.bad.length === 1 ? '' : 's') + ' couldn’t be read: ' + info.bad.slice(0, 4).map(function (x) { return '“' + x.slice(0, 30) + '”'; }).join(', ') + (info.bad.length > 4 ? '…' : '') + '.');
    if (span > 42) notes.push('The file covers more than six weeks, so only ' + niceDate(start) + ' to ' + niceDate(end) + ' is used.');
    dialog('<form method="dialog" class="formgrid wide"><h2>Upload to ' + Y.esc(g.name) + '</h2>' +
      '<p class="muted small">Weeks: ' + Y.esc(niceDate(start) + ' to ' + niceDate(end)) + ' (' + weeks + ' week' + (weeks === 1 ? '' : 's') + '). Names not on this rota are skipped.</p>' +
      '<div class="namemap"><table class="grid small"><tbody>' + names.map(function (n, i) {
        var L = labels[n], cnt = L.rows.filter(function (x) { return !x.empty; }).length;
        return '<tr' + (isMem[L.pid] ? '' : ' class="off"') + '><td>' + Y.esc(n) + '</td><td>' + cnt + ' shift' + (cnt === 1 ? '' : 's') + '</td><td><select data-i="' + i + '" aria-label="Who is ' + Y.esc(n) + '?">' + opts(L) + '</select></td></tr>';
      }).join('') + '</tbody></table></div>' +
      (notes.length ? '<ul class="small muted">' + notes.map(function (x) { return '<li>' + Y.esc(x) + '</li>'; }).join('') + '</ul>' : '') +
      '<p class="sum"></p><p class="muted small">The shifts open in the rota below. Nothing is saved until you press Save.</p>' +
      '<div class="actions"><button class="btn" value="cancel" formnovalidate>Cancel</button><button class="btn primary" type="submit">Put on the rota</button></div></form>', function (d) {
      var f = d.querySelector('form'), sum = d.querySelector('.sum');
      function plan() {
        var map = {}, out = [], hol = [], people = {};
        Array.prototype.forEach.call(f.querySelectorAll('select[data-i]'), function (sel) { map[names[+sel.getAttribute('data-i')]] = sel.value; });
        found.forEach(function (x) {
          var pid = map[x.label]; if (!pid || x.shift_date < start || x.shift_date > end) return;
          out.push({ employee_id: pid, shift_date: x.shift_date, start_time: x.start_time, end_time: x.end_time, break_minutes: x.break_minutes, note: x.note }); people[pid] = 1;
        });
        (info.hols || []).forEach(function (h) { var pid = map[h.label] || (labels[h.label] && labels[h.label].pid); if (pid && isMem[pid] && h.date >= start && h.date <= end) hol.push({ employee_id: pid, date: h.date }); });
        return { shifts: out, holidays: hol, people: Object.keys(people).length };
      }
      function show() { var pl = plan(); sum.innerHTML = '<b>' + pl.shifts.length + ' shifts</b> for <b>' + pl.people + ' people</b>' + (pl.holidays.length ? ', ' + pl.holidays.length + ' holiday days' : '') + '.'; f.querySelector('[type=submit]').disabled = !pl.shifts.length; }
      f.addEventListener('change', show); show();
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'cancel') return;
        e.preventDefault();
        var pl = plan(); d.close();
        if (daysMode()) { dayImport({ start: start, weeks: weeks, shifts: pl.shifts }); return; }
        var W = frame && frame.contentWindow, B = W && (W.Y2KB || W.Y2KP);
        if (B) B.importShifts({ start: start, weeks: weeks, shifts: pl.shifts, holidays: pl.holidays });
      });
    });
  }

  Y.tabs.rota = { render: render };
})();
