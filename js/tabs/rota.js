/* Rota tab. One rota per shop (shift times, built in Sameer's Rota Builder or Rota Planner, shown in a
 * frame and fed from here) and a days-only rota for the stock team (drawn here). Office teams have no rota:
 * their holidays and sick days go in the Holiday tab, and show on rotas automatically.
 * Opens as a plain rota to read; Edit rota brings up the tools. Draft = only Sameer sees it; Publish shows staff. */
(function () {
  'use strict';
  var Y = window.Y2K;
  var DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var s = { groupId: '', month: '', mode: 'view', data: null, dirty: false, saving: false, period: null };
  var view, frame, setupTimer = null;

  /* ---------- dates ---------- */
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) { return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function d0(str) { return new Date(str + 'T00:00:00Z'); }
  function addDays(str, n) { var d = d0(str); d.setUTCDate(d.getUTCDate() + n); return iso(d); }
  function days(a, b) { var out = []; for (var x = a; x <= b; x = addDays(x, 1)) out.push(x); return out; }
  function thisMonth() { var t = new Date(); return t.getFullYear() + '-' + pad(t.getMonth() + 1); }
  function shiftMonth(m, n) { var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + n; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + '-' + pad(mo + 1); }
  function monthLabel(m) { return MONTHS[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4); }
  function niceDate(str) { var d = d0(str); return DOW[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()].slice(0, 3); }
  function mondayOnOrBefore(str) { var d = d0(str); return addDays(str, -((d.getUTCDay() + 6) % 7)); }

  /* ---------- groups and their people ---------- */
  // Only shops and the stock team have rotas; office teams just log holidays (Holiday tab).
  function groups() { return (Y.state().groups || []).filter(function (g) { return g.rota_mode !== 'none'; }); }
  function group() { return groups().filter(function (g) { return g.id === s.groupId; })[0]; }
  function daysMode() { var g = group(); return !!g && g.rota_mode === 'days'; }
  function person(id) { return Y.state().byId[id]; }
  function storeName(id) { var st = Y.state().stores.filter(function (x) { return x.id === id; })[0]; return st ? st.name : ''; }
  // Shop rotas list shop-floor roles only (Y.shopRole: no senior or head-office roles).
  var shopRole = Y.shopRole;
  function membersOf(g) {
    var all = Y.state().employees.filter(function (p) { return p.active !== false && p.role_status !== 'Hiring' && p.full_name; });
    var list = g.kind === 'team'
      ? (g.member_ids || []).map(person).filter(function (p) { return p && p.active !== false; })
      : all.filter(function (p) { var n = storeName(g.store_id); return shopRole(p) && (p.location === n || (p.additional_locations || []).indexOf(n) >= 0); });
    var firsts = {};
    list.forEach(function (p) { var f = first(p); firsts[f] = (firsts[f] || 0) + 1; });
    var out = list.map(function (p) {
      var f = first(p), sur = (p.full_name || '').trim().split(/\s+/).slice(-1)[0] || '';
      return {
        id: p.id, first: f, name: firsts[f] > 1 ? f + ' ' + sur.charAt(0) : f,
        pattern: p.working_pattern || '', manager: /manager|supervisor|lead|founder/i.test(p.job_title || '')
      };
    });
    // Teams keep the order set for them (their member list); shops list managers first, then by name.
    return g.kind === 'team' ? out : out.sort(function (a, b) { return (b.manager - a.manager) || a.name.localeCompare(b.name, 'en-GB'); });
  }
  function first(p) { return ((p.preferred_name || p.full_name || '').trim().split(/\s+/)[0]) || '?'; }
  // Booked holidays and sickness for these people, clipped to the rota's dates.
  function timeOff(mem) {
    var d = s.data, p = d.period, ids = {}; mem.forEach(function (m) { ids[m.id] = 1; });
    function clip(list, kind) {
      return (list || []).filter(function (x) { return ids[x.employee_id]; }).map(function (x) {
        var a = x.start_date < p.start_date ? p.start_date : x.start_date, e = x.end_date || p.end_date;
        return { employee_id: x.employee_id, start_date: a, end_date: e > p.end_date ? p.end_date : e, kind: kind };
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
    var gs = groups();
    var q = (location.hash.split('?')[1] || '').split('&').reduce(function (o, kv) { var x = kv.split('='); if (x[0]) o[x[0]] = decodeURIComponent(x[1] || ''); return o; }, {});
    if (q.group && gs.some(function (g) { return g.id === q.group; })) s.groupId = q.group;
    if (/^\d{4}-\d{2}$/.test(q.month || '')) s.month = q.month;
    if (!group() && gs[0]) s.groupId = gs[0].id;
    if (!s.month) s.month = thisMonth();
    s.mode = 'view';
    var opt = function (g) { return '<option value="' + Y.esc(g.id) + '"' + (g.id === s.groupId ? ' selected' : '') + '>' + Y.esc(g.name) + '</option>'; };
    view.innerHTML =
      '<div class="bar rota-bar">' +
      '<select id="r-group" aria-label="Rota"><optgroup label="Shops">' + gs.filter(function (g) { return g.kind === 'shop'; }).map(opt).join('') +
      '</optgroup><optgroup label="Head office">' + gs.filter(function (g) { return g.kind === 'team'; }).map(opt).join('') + '</optgroup></select>' +
      '<div class="monthnav"><button class="btn small ghost" id="r-prev" type="button" aria-label="Previous month">‹</button><b id="r-month"></b><button class="btn small ghost" id="r-next" type="button" aria-label="Next month">›</button></div>' +
      '</div><div id="rota-tools" class="actions rota-tools"></div><div id="rota-reqs"></div><div id="rota-body"></div>';
    view.querySelector('#r-group').onchange = function (e) { if (leave()) { s.groupId = e.target.value; s.mode = 'view'; load(); } else e.target.value = s.groupId; };
    view.querySelector('#r-prev').onclick = function () { if (leave()) { s.month = shiftMonth(s.month, -1); s.mode = 'view'; load(); } };
    view.querySelector('#r-next').onclick = function () { if (leave()) { s.month = shiftMonth(s.month, 1); s.mode = 'view'; load(); } };
    view.querySelector('#rota-tools').onclick = onTool;
    Y.onDecide(view.querySelector('#rota-reqs'), decided);
    load();
  }
  function leave() { return !s.dirty || window.confirm('This rota has changes that aren’t saved. Leave without saving?'); }

  function load() {
    s.data = null; s.dirty = false;
    view.querySelector('#r-month').textContent = monthLabel(s.month);
    tools();
    view.querySelector('#rota-body').innerHTML = '<div class="loading">Loading…</div>';
    view.querySelector('#rota-reqs').innerHTML = '';
    var want = s.groupId + s.month;
    Y.api('rota_get', { group_id: s.groupId, month: s.month }).then(function (r) {
      if (want !== s.groupId + s.month) return;
      s.data = r; mount();
    }).catch(function (e) { view.querySelector('#rota-body').innerHTML = '<p class="err">' + Y.esc(e.message) + '</p>'; });
  }

  function mount() {
    s.dirty = false; s.saving = false; frame = null;
    tools(); reqPaint();
    var body = view.querySelector('#rota-body');
    if (daysMode()) { dayStart(); return; }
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
    var p = d.period, pub = p.status === 'published', edit = s.mode === 'edit';
    var chip = !p.id ? '<span class="chip">Not started</span>'
      : pub ? '<span class="chip ok" title="Staff can see this rota">Published</span>'
      : '<span class="chip warn" title="Only you can see this rota">Draft</span>';
    if (s.dirty) chip = '<span class="chip warn">Unsaved changes</span>';
    var when = '<span class="muted small">' + Y.esc(niceDate(p.start_date) + ' to ' + niceDate(p.end_date)) + '</span>';
    var html = chip + when + '<span class="grow"></span>';
    if (!edit) {
      if (p.id) html += '<button class="btn small" type="button" data-act="publish">' + (pub ? 'Unpublish' : 'Publish') + '</button>';
      html += '<button class="btn small primary" type="button" data-act="edit">Edit rota</button>';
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
    if (act === 'edit') setMode('edit');
    if (act === 'done') setMode('view');
    if (act === 'upload') pickFile();
    if (act === 'save') {
      if (daysMode()) { daySave(); return; }
      var W = frame && frame.contentWindow, T = W && (W.Y2KB || W.Y2KP);
      if (T && T.save && T.save()) { s.saving = true; tools(); }
    }
    if (act === 'publish') {
      var p = s.data.period; b.disabled = true;
      Y.api('rota_publish', { period_id: p.id, publish: p.status !== 'published' }).then(function (r) {
        s.data.period = r.period; tools(); Y.toast(r.period.status === 'published' ? 'Published. Staff can see it.' : 'Back to draft. Only you can see it.');
      }).catch(function (x) { b.disabled = false; Y.toast(x.message); });
    }
  }

  /* ---------- holiday requests waiting on this rota ----------
   * Shown above the rota while reading or building it, so a manager can see the cover before deciding. */
  function reqPaint() {
    var el = view && view.querySelector('#rota-reqs'); if (!el) return;
    var d = s.data, mem = d ? membersOf(group()) : [], ids = {};
    mem.forEach(function (m) { ids[m.id] = m; });
    var list = d ? (d.requests || []).filter(function (r) { return ids[r.employee_id]; }) : [];
    if (!list.length) { el.innerHTML = ''; return; }
    el.innerHTML = '<section class="card reqs"><h2>Holiday requests <span class="chip warn">' + list.length + '</span></h2>' + list.map(function (r) {
      var off = {};
      (d.holidays || []).concat(d.requests || []).forEach(function (h) {
        if (h.id !== r.id && h.employee_id !== r.employee_id && ids[h.employee_id] && h.start_date <= r.end_date && h.end_date >= r.start_date) off[h.employee_id] = 1;
      });
      return Y.requestHtml(r, mem.filter(function (m) { return off[m.id]; }).map(function (m) { return m.name; }), group().name);
    }).join('') + '</section>';
  }
  function decided(h, ok) {
    var d = s.data; if (!d) return;
    d.requests = (d.requests || []).filter(function (r) { return r.id !== h.id; });
    if (ok) d.holidays = (d.holidays || []).concat([h]);
    reqPaint();
    if (!ok) { if (daysMode()) dayPaint(); return; }
    if (daysMode()) dayPaint();
    else if (!s.dirty) mount();
    else Y.toast('Approved. Save the rota and it will show on it.');
  }

  /* ---------- days-only rota (stock team) ----------
   * Mark who's in each day. Each day in saves as the usual day (setup.day, default 9:00 to 5:30
   * with a 30 minute unpaid break), so timesheets and payroll can count hours later. */
  var dmap = {};
  function usualDay() { var u = (s.data.setup && s.data.setup.day) || {}; return { start: u.start || '09:00', end: u.end || '17:30', brk: u.brk != null ? u.brk : 30 }; }
  function hm5(t) { return String(t).slice(0, 5); }
  function shortTime(t) { var h = +t.slice(0, 2), m = t.slice(3, 5); h = h % 12 || 12; return h + (m === '00' ? '' : ':' + m); }
  function dayStart() {
    dmap = {};
    (s.data.shifts || []).forEach(function (sh) { dmap[sh.employee_id + '|' + sh.shift_date] = { start_time: hm5(sh.start_time), end_time: hm5(sh.end_time), break_minutes: sh.break_minutes, note: sh.note || null }; });
    dayPaint();
  }
  function dayPaint() {
    var d = s.data, p = d.period, mem = membersOf(group()), edit = s.mode === 'edit', u = usualDay();
    var off = {}; timeOff(mem).forEach(function (x) { days(x.start_date, x.end_date).forEach(function (dt) { off[x.employee_id + '|' + dt] = off[x.employee_id + '|' + dt] || x.kind; }); });
    var asked = {}; (d.requests || []).forEach(function (r) { days(r.start_date, r.end_date).forEach(function (dt) { asked[r.employee_id + '|' + dt] = 1; }); });
    var all = days(p.start_date, p.end_date), html = '';
    var paid = (mins(u.end) - mins(u.start) - u.brk) / 60;
    html += '<p class="muted small daynote">' + (edit ? 'Tap a day to mark someone in or off. ' : '') + 'A day in counts as ' + shortTime(u.start) + ' to ' + shortTime(u.end) + ' (' + paid + ' paid hours). Holidays and sick days come from the Holiday tab.</p>';
    if (!mem.length) { view.querySelector('#rota-body').innerHTML = '<p class="muted">Nobody is on this rota yet.</p>'; return; }
    for (var w = 0; w * 7 < all.length; w++) {
      var wk = all.slice(w * 7, w * 7 + 7);
      html += '<div class="dweek"><h3 class="eyebrow">Week of ' + Y.esc(niceDate(wk[0])) + '</h3><div class="scroll"><table class="days' + (edit ? ' editing' : '') + '"><thead><tr><th class="nm">Name</th>' +
        wk.map(function (dt) { var x = d0(dt); return '<th class="' + (x.getUTCDay() % 6 === 0 ? 'we' : '') + '">' + DOW[x.getUTCDay()] + '<small>' + x.getUTCDate() + ' ' + MONTHS[x.getUTCMonth()].slice(0, 3) + '</small></th>'; }).join('') +
        '<th class="tot">Days</th></tr></thead><tbody>';
      mem.forEach(function (m) {
        var n = 0;
        html += '<tr><td class="nm"><button class="link" type="button" data-person="' + Y.esc(m.id) + '">' + Y.esc(m.name) + '</button></td>' + wk.map(function (dt) {
          var k = m.id + '|' + dt, sh = dmap[k], o = off[k], we = d0(dt).getUTCDay() % 6 === 0, cls = we ? 'we' : '', inner = '';
          if (o) { cls += ' ' + o; inner = o === 'sick' ? 'Sick' : 'Holiday'; }
          else if (sh) {
            n++; cls += ' in';
            inner = sh.start_time === u.start && sh.end_time === u.end ? 'In' : shortTime(sh.start_time) + '–' + shortTime(sh.end_time);
          }
          if (!o && asked[k]) { cls += ' asked'; if (!sh) inner = 'Asked'; }
          return '<td class="' + cls + '">' + (edit && !o ? '<button type="button" data-k="' + Y.esc(k) + '" aria-label="' + Y.esc(m.name + ' ' + niceDate(dt)) + '">' + (inner ? '<span>' + inner + '</span>' : '') + '</button>' : (inner ? '<span>' + inner + '</span>' : '')) + '</td>';
        }).join('') + '<td class="tot">' + (n || '') + '</td></tr>';
      });
      html += '</tbody><tfoot><tr><td class="nm">In</td>' + wk.map(function (dt) {
        var c = mem.filter(function (m) { var k = m.id + '|' + dt; return dmap[k] && !off[k]; }).length;
        return '<td class="' + (d0(dt).getUTCDay() % 6 === 0 ? 'we' : '') + '">' + (c || '–') + '</td>';
      }).join('') + '<td></td></tr></tfoot></table></div></div>';
    }
    if (!d.shifts.length && !Object.keys(dmap).length) html = '<div class="empty-note">' + (edit ? 'Tap a day to mark someone in.' : 'Nothing on this rota yet. Press Edit rota to fill it in.') + '</div>' + html;
    var body = view.querySelector('#rota-body');
    body.innerHTML = html;
    body.onclick = function (e) {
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
