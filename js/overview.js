/* Company calendar, shown in the Rota tab as Everyone, All shops or Head office.
 * One row per person, grouped by shop and team, by week (shift times) or month (compact).
 * Shows shifts from every shop rota, office teams' set hours (or usual days until they're set), bank holidays, time off by kind, sickness and
 * requests waiting; flags what needs a look (a shift on someone's holiday, someone on two rotas at once,
 * too many off at a shop, a weekend with no manager). Above it: who's in today, and next month's rota
 * deadlines (requests by the 10th, built by the 20th, published by the 25th) with each rota's status. */
(function () {
  'use strict';
  var Y = window.Y2K, esc = Y.esc, addDays = Y.addDays, d0 = Y.d0;
  var DOW = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'], DOW1 = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
  var o = {}, el, data = null, board = null;

  function pref() { try { return localStorage.getItem('staff.rota.overview') || ''; } catch (e) { return ''; } }
  function setPref(v) { try { localStorage.setItem('staff.rota.overview', v); } catch (e) { /* private mode */ } }
  function monday(str) { return addDays(str, -((Y.dow(str) + 6) % 7)); }
  function monthOf(str) { return str.slice(0, 7); }
  function shiftMonth(m, n) { var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + n; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + '-' + Y.pad(mo + 1); }
  function lastDay(m) { return addDays(shiftMonth(m, 1) + '-01', -1); }
  function mins(t) { var x = String(t).split(':'); return +x[0] * 60 + +x[1]; }

  function render(container, opts) {
    el = container; o = opts;
    o.mode = pref() === 'month' ? 'month' : 'week';
    var t = Y.today();
    // a month's rota starts on its first Monday, so the week view does too
    o.start = o.week && /^\d{4}-\d{2}-\d{2}$/.test(o.week) ? monday(o.week) : monthOf(t) === o.month || !o.month ? monday(t) : monday(addDays(o.month + '-01', 6));
    o.mon = o.month || monthOf(t);
    el.innerHTML = '<div class="ov-bar"><div class="seg" role="group" aria-label="Show"><button type="button" data-m="week">Week</button><button type="button" data-m="month">Month</button></div>' +
      '<div class="monthnav"><button class="btn small ghost" type="button" data-nav="-1" aria-label="Back">‹</button><b id="ov-label"></b><button class="btn small ghost" type="button" data-nav="1" aria-label="Forward">›</button></div>' +
      '<button class="btn small" type="button" data-nav="0">Today</button><span class="grow"></span>' +
      '<span class="muted small" id="ov-note"></span></div><div id="ov-top"></div><div id="ov-grid"><div class="loading">Loading…</div></div>';
    el.onclick = onClick;
    load();
    loadBoard();
  }
  function range() {
    if (o.mode === 'week') return { from: o.start, to: addDays(o.start, 6) };
    return { from: o.mon + '-01', to: lastDay(o.mon) };
  }
  function load() {
    var r = range();
    Array.prototype.forEach.call(el.querySelectorAll('[data-m]'), function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-m') === o.mode)); });
    el.querySelector('#ov-label').innerHTML = o.mode === 'week' ? '<span class="wk-of">Week of </span>' + esc(Y.niceDay(r.from)) : esc(Y.MONTHS[+o.mon.slice(5, 7) - 1] + ' ' + o.mon.slice(0, 4));
    o.onState({ month: o.mode === 'week' ? monthOf(addDays(o.start, 3)) : o.mon, week: o.mode === 'week' ? o.start : '' });
    var want = r.from + r.to;
    el.querySelector('#ov-grid').classList.add('dim');
    // the last copy kept on this device shows at once; the server's replaces it if anything changed
    var box = el;
    Y.swr('calendar_get', r, function (res, fresh, same) {
      if (box !== el || !el.querySelector('#ov-grid') || want !== range().from + range().to || (fresh && same)) return;
      data = res; paint();
    }, function (e, shown) { if (!shown && box === el && el.querySelector('#ov-grid')) el.querySelector('#ov-grid').innerHTML = '<p class="err">' + esc(e.message) + '</p>'; });
  }
  // Next month's rotas: the deadlines and where each one is.
  function loadBoard() {
    var next = shiftMonth(monthOf(Y.today()), 1);
    Y.swr('rota_board', { month: next }, function (r, fresh, same) { if (fresh && same) return; board = r; paintTop(); }, function (e, shown) { if (!shown) board = null; });
  }

  function onClick(e) {
    var m = e.target.closest('[data-m]');
    if (m) {
      var mode = m.getAttribute('data-m'); if (mode === o.mode) return;
      if (mode === 'month') o.mon = monthOf(addDays(o.start, 3)); else o.start = monthOf(Y.today()) === o.mon ? monday(Y.today()) : monday(o.mon + '-01');
      o.mode = mode; setPref(mode); load(); return;
    }
    var n = e.target.closest('[data-nav]');
    if (n) {
      var k = +n.getAttribute('data-nav');
      if (!k) { o.start = monday(Y.today()); o.mon = monthOf(Y.today()); }
      else if (o.mode === 'week') o.start = addDays(o.start, 7 * k);
      else o.mon = shiftMonth(o.mon, k);
      load(); return;
    }
    var g = e.target.closest('[data-open]');
    if (g) { o.open(g.getAttribute('data-open'), g.getAttribute('data-month') || (o.mode === 'week' ? monthOf(addDays(o.start, 3)) : o.mon)); return; }
    var q = e.target.closest('[data-goto]');
    if (q) location.hash = q.getAttribute('data-goto');
  }

  /* ---------- working out each person's day ---------- */
  function build() {
    var r = range(), dates = [], t = Y.today(), pol = Y.state().policy;
    for (var x = r.from; x <= r.to; x = addDays(x, 1)) dates.push(x);
    var all = Y.mySections().filter(function (s) {
      if (o.scope === 'shops') return s.kind === 'shop';
      if (o.scope === 'office') return s.kind !== 'shop';
      return true;
    });
    var shifts = {}, off = {}, asked = {};
    data.shifts.forEach(function (sh) { (shifts[sh.employee_id + '|' + sh.shift_date] = shifts[sh.employee_id + '|' + sh.shift_date] || []).push(sh); });
    function mark(map, list, kind) {
      list.forEach(function (h) {
        var e = h.end_date || (t > r.to ? r.to : t);
        for (var d = h.start_date < r.from ? r.from : h.start_date; d <= e && d <= r.to; d = addDays(d, 1)) {
          var k = h.employee_id + '|' + d; if (!map[k] || kind === 'sick') map[k] = { kind: kind, type: h.type || 'holiday', id: h.id };
        }
      });
    }
    mark(off, data.holidays, 'hol'); mark(off, data.sickness, 'sick'); mark(asked, data.requests, 'ask');
    var groupById = {}; Y.state().groups.forEach(function (g) { groupById[g.id] = g; });
    var issues = [];
    var secs = all.map(function (sec) {
      var g = sec.group, mode = g ? (g.rota_mode === 'shifts' ? 'shifts' : 'office') : 'office';
      var period = g ? data.periods.filter(function (p) { return p.group_id === g.id && p.start_date <= r.to && p.end_date >= r.from; })[0] : null;
      var rows = sec.people.map(function (p) {
        // no set hours but days on the rota in this range: those are their days, so no usual-day guesses
        var given = dates.some(function (d) { return (shifts[p.id + '|' + d] || []).some(function (x) { return x.change; }); });
        var usual = given ? [] : Y.usualDays(p) || [];
        var cells = dates.map(function (d) {
          var k = p.id + '|' + d, allSh = shifts[k] || [], of = off[k], ask = asked[k], bh = Y.bankHoliday(d), w = Y.dow(d);
          // in a shop's section, a shift at another shop shows as "at <shop>" and doesn't count towards this shop's cover
          var sh = mode === 'shifts' && g ? allSh.filter(function (x) { return x.change || !x.group_id || x.group_id === g.id; }) : allSh;
          var away = allSh.filter(function (x) { return sh.indexOf(x) < 0; });
          // covering another shop over a shift here: the cover stands, the shift here doesn't
          var over = mode === 'shifts' && g && p.location === Y.storeName(g.store_id) ? Y.coveredOver(sh.filter(function (x) { return !x.change; }), away) : [];
          if (over.length) { sh = sh.filter(function (x) { return over.indexOf(x) < 0; }); allSh = allSh.filter(function (x) { return over.indexOf(x) < 0; }); }
          // office people whose set hours aren't in yet: their usual days, as before
          var c = { p: p, d: d, shifts: sh, off: of, ask: ask, bh: bh, we: w % 6 === 0, away: away, usual: !allSh.length && !of && mode === 'office' && Y.hoursOf(p.id) == null && usual.indexOf(w) >= 0 && !Y.shopRole(p), flags: [] };
          if (c.usual && bh) { c.usual = false; c.bhday = true; }
          if (over.length) c.note = 'Was down here ' + over.map(function (x) { return Y.shiftTime(x.start_time, x.end_time); }).join(', ');
          // time off wins over a shift that was already down: the day shows as off and the shift doesn't count
          if (of && allSh.length) c.note = 'Was down ' + allSh.map(function (x) { return Y.shiftTime(x.start_time, x.end_time); }).join(', ');
          if (allSh.length > 1) {
            var ss = allSh.slice().sort(function (a, b) { return a.start_time < b.start_time ? -1 : 1; });
            for (var i = 1; i < ss.length; i++) if (mins(ss[i].start_time) < mins(ss[i - 1].end_time)) c.flags.push('Two shifts at once' + (ss[i].group_id !== ss[i - 1].group_id ? ' (' + names(ss, groupById) + ')' : ''));
          }
          c.working = !!sh.length && !of || c.usual;
          c.flags.forEach(function (f) { issues.push({ d: d, who: Y.name(p), pid: p.id, text: f, sec: sec.name }); });
          return c;
        });
        return { p: p, cells: cells };
      });
      // people based somewhere else with a shift on this shop's rota: listed under a divider, with just their
      // shifts here (their time off and anything to check stay with their own shop, so nothing counts twice)
      if (mode === 'shifts' && g) {
        var seen = {}, here = {}, shopName = Y.storeName(g.store_id);
        data.shifts.forEach(function (x) { if (x.group_id === g.id && !x.change && !sec.ids[x.employee_id] && x.shift_date >= r.from && x.shift_date <= r.to) here[x.employee_id] = 1; });
        Object.keys(here).map(function (id) { return Y.state().byId[id]; }).filter(Boolean).sort(Y.byName).forEach(function (p) {
          if (seen[p.id]) return; seen[p.id] = 1;
          rows.push({ p: p, extra: true, cover: (p.additional_locations || []).indexOf(shopName) < 0, cells: dates.map(function (d) {
            var sh = (shifts[p.id + '|' + d] || []).filter(function (x) { return x.group_id === g.id; });
            return { d: d, shifts: sh, off: null, ask: null, bh: Y.bankHoliday(d), we: Y.dow(d) % 6 === 0, away: [], usual: false, flags: [], working: !!sh.length && !off[p.id + '|' + d] };
          }) });
        });
      }
      // per day: who's in, who's off, and the shop checks
      var foot = dates.map(function (d, i) {
        var inn = 0, outN = 0, mgr = false, any = false;
        rows.forEach(function (row) {
          var c = row.cells[i];
          if (c.working) { inn++; if (c.shifts.length && Y.isManager(row.p)) mgr = true; }
          if (c.shifts.length) any = true;
          if (c.off) outN++;
        });
        var f = [];
        if (sec.kind === 'shop' && outN > (pol.max_off_store || 1)) f.push(outN + ' off at once');
        if (sec.kind === 'shop' && Y.dow(d) % 6 === 0 && any && !mgr) f.push('No manager on');
        f.forEach(function (x) { issues.push({ d: d, who: '', text: x, sec: sec.name }); });
        return { inn: inn, out: outN, flags: f };
      });
      return { sec: sec, g: g, mode: mode, period: period, rows: rows, foot: foot };
    });
    return { dates: dates, secs: secs, issues: issues.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : 0; }) };
  }
  function names(list, byId) { return list.map(function (s) { return byId[s.group_id] ? byId[s.group_id].name : ''; }).filter(function (x, i, a) { return x && a.indexOf(x) === i; }).join(' and '); }

  /* ---------- drawing ---------- */
  function paint() {
    var b = build(), t = Y.today(), week = o.mode === 'week';
    el.querySelector('#ov-grid').classList.remove('dim');
    o.built = b;
    paintTop();
    var hd = head(b.dates, week, t, o.scope === 'shops' ? 'Shops' : o.scope === 'office' ? 'Head office' : 'Everyone');
    var html = '<div class="ov-wrap' + (week ? ' week' : ' month') + '"><table class="ov"><thead>' + hd + '</thead>';
    b.secs.forEach(function (S) {
      if (!S.rows.length) return;
      var chip = '';
      if (S.g && S.mode === 'shifts') chip = !S.period ? '<span class="chip">No rota yet</span>' : S.period.status === 'published' ? '<span class="chip ok">Published</span>' : '<span class="chip warn">Draft</span>';
      else if (S.g) chip = '<span class="chip">Set hours</span>';
      var nIssues = S.rows.reduce(function (n, r) { return n + r.cells.reduce(function (m, c) { return m + c.flags.length; }, 0); }, 0) + S.foot.reduce(function (n, f) { return n + f.flags.length; }, 0);
      var dayShifts = b.dates.map(function (d, i) { return S.rows.reduce(function (a, r) { return a.concat(r.cells[i].shifts.filter(function (x) { return !x.change; })); }, []); });
      var colour = Y.groupColour(S.g) || Y.placeColour(S.sec.name);
      html += '<tbody' + (colour ? ' style="--pc:' + esc(colour) + '"' : '') + '><tr class="sec"><th colspan="' + (b.dates.length + 1) + '"><span class="sec-in">' + Y.swatch(colour) + '<b>' + esc(S.sec.name) + '</b>' + chip +
        (nIssues ? '<span class="chip bad">' + nIssues + ' to check</span>' : '') +
        (S.g ? '<button class="btn small ghost" type="button" data-open="' + esc(S.g.id) + '">Open rota</button>' : '') + '</span></th></tr>';
      var cut = false;
      S.rows.forEach(function (row) {
        if (row.extra && !cut) { cut = true; html += divider(b.dates.length + 1); }
        html += '<tr' + (row.extra ? ' class="extra"' : '') + '><td class="nm"><button class="link" type="button" data-person="' + esc(row.p.id) + '">' + esc(Y.name(row.p)) + '</button>' + (week ? '<small>' + esc(row.extra ? (row.cover ? 'Cover · based at ' : 'Based at ') + (row.p.location || 'another shop') : row.p.job_title || '') + '</small>' : '') + '</td>' +
          row.cells.map(function (c, i) { return cell(c, week, t, dayShifts[i]); }).join('') + '</tr>';
      });
      html += '<tr class="foot"><td class="nm">In</td>' + S.foot.map(function (f, i) {
        var d = b.dates[i];
        return '<td class="' + (Y.dow(d) % 6 === 0 ? 'we' : '') + (f.flags.length ? ' flag' : '') + '"' + (f.flags.length ? ' title="' + esc(f.flags.join('. ')) + '"' : '') + '>' + (f.inn || '–') + (f.out && week ? '<small>' + f.out + ' off</small>' : '') + '</td>';
      }).join('') + '</tr></tbody>';
    });
    html += '</table></div>';
    html += legend();
    html += issues(b.issues);
    el.querySelector('#ov-grid').innerHTML = html;
    el.querySelector('#ov-note').textContent = 'Click a name for their profile';
    var now = el.querySelector('.ov thead th.now');
    if (now && !week) { var w = el.querySelector('.ov-wrap'); w.scrollLeft = Math.max(0, now.offsetLeft - 200); }
  }
  function cell(c, week, t, day) {
    var cls = (c.we ? 'we' : '') + (c.d === t ? ' now' : ''), inner = '', title = '';
    if (c.off) {
      var ty = c.off.kind === 'sick' ? null : c.off.type;
      cls += c.off.kind === 'sick' ? ' sick' : Y.leave(ty).allowance ? ' hol' : ' leave';
      title = c.off.kind === 'sick' ? 'Sick' : Y.leave(ty).label;
      inner = c.off.kind === 'sick' ? (week ? 'Sick' : 'S') : week ? (ty === 'holiday' ? Y.leave(ty).label : Y.leave(ty).label.split(' ')[0]) : Y.leave(ty).short;
    } else if (c.shifts.length) {
      var sh = c.shifts[0], kind = sh.change ? '' : Y.shiftKind(sh, day || []);
      cls += ' in' + (c.shifts.some(function (x) { return x.change; }) ? ' chg' : '') + (kind ? ' sk-' + kind : '');
      title = (kind ? Y.KIND_NAME[kind] + ': ' : '') + c.shifts.map(function (x) { return Y.shiftTime(x.start_time, x.end_time); }).join(', ');
      inner = week ? Y.shiftTime(sh.start_time, sh.end_time, true) + (c.shifts.length > 1 ? '<sup>+' + (c.shifts.length - 1) + '</sup>' : '') : sh.start_time.slice(0, 2);
      if (c.away && c.away.length) {
        var also = c.away.map(function (x) { var q = Y.state().groups.filter(function (z) { return z.id === x.group_id; })[0]; return Y.shortPlace(q ? q.name : 'another shop') + ' ' + Y.shiftTime(x.start_time, x.end_time, true); }).join(', ');
        title += '. Also at ' + also; if (week) inner += '<small class="also-at">+ ' + esc(also) + '</small>';
      }
    } else if (c.away && c.away.length) {
      // a shift at another shop: "At Mssy" if that's one of their places, "Cover for BL Mens" if they're only helping out
      var gg = Y.state().groups.filter(function (q) { return q.id === c.away[0].group_id; })[0], place = gg ? gg.name : 'another shop';
      var regular = !!gg && !!c.p && (c.p.location === Y.storeName(gg.store_id) || (c.p.additional_locations || []).indexOf(Y.storeName(gg.store_id)) >= 0);
      var times = c.away.map(function (x) { return Y.shiftTime(x.start_time, x.end_time, true); }).join(', ');
      var draft = c.away.every(function (x) { return x.draft; });
      cls += ' away' + (regular ? '' : ' cover') + (draft ? ' draft' : ''); title = (regular ? 'At ' : 'Cover for ') + place + ': ' + times + (draft ? ' (that rota is still a draft)' : '');
      inner = week ? esc((regular ? 'At ' : 'Cover for ') + Y.shortPlace(place)) + '<small>' + esc(times) + '</small>' : '↗';
    } else if (c.free) {
      // someone from another shop, while this rota is being built: not down anywhere that day
      cls += ' free' + (c.free === 'draft' ? ' soft' : ''); inner = week ? 'Free' : '•';
      title = c.free === 'draft' ? 'Free so far: their own shop’s rota is still a draft' : 'Free: not down anywhere';
    } else if (c.unknown) { cls += ' unk'; inner = '–'; title = c.unknown; }
    else if (c.cant) { cls += ' cant'; inner = '—'; title = c.cant; }
    else if (c.offday) { cls += ' chg offday'; inner = 'Off'; title = 'Off this day'; }
    else if (c.bhday) { cls += ' bhday'; inner = week ? 'Bank hol' : 'BH'; title = c.bh; }
    else if (c.usual) { cls += ' usual'; inner = week ? 'In' : '•'; title = 'Usual day in'; }
    if (c.ask && !c.off) { cls += ' ask'; title = (title ? title + '. ' : '') + 'Time off asked for'; if (!c.shifts.length && !c.usual) inner = week ? 'Asked' : '?'; }
    if (c.note) title = (title ? title + '. ' : '') + c.note;
    if (c.flags.length) { cls += ' flag'; title = c.flags.join('. ') + (title ? '. ' + title : ''); }
    return '<td' + (c.attrs || '') + ' class="' + cls + '"' + (title ? ' title="' + esc(title) + '"' : '') + '>' + (inner ? '<span>' + inner + '</span>' : '') + '</td>';
  }

  // Today at a glance, and next month's rota deadlines.
  function paintTop() {
    var top = el.querySelector('#ov-top'); if (!top) return;
    var html = '', t = Y.today(), st = Y.state();
    if (board && o.scope !== 'office') {
      var m = board.month, pol = st.policy, prev = shiftMonth(m, -1);
      var steps = [[prev + '-' + Y.pad(pol.deadline_day || 10), 'Time off requests in'], [prev + '-' + Y.pad(pol.rota_built_day || 20), 'Rotas built' + (pol.escalate_to ? ' and sent to the ' + pol.escalate_to : '')], [prev + '-' + Y.pad(pol.rota_publish_day || 25), 'Rotas published']];
      var mine = (st.me && st.me.manage) || [];
      var rotas = st.groups.filter(function (g) { return g.rota_mode === 'shifts' && (o.scope !== 'shops' || g.kind === 'shop') && (Y.rank() >= 2 || mine.indexOf(g.id) >= 0); });
      html += '<section class="card board"><div class="board-head"><h2>' + esc(Y.MONTHS[+m.slice(5, 7) - 1]) + ' rotas</h2><ol class="steps">' + steps.map(function (s) {
        var past = t > s[0], isToday = t === s[0];
        return '<li class="' + (past ? 'done' : isToday ? 'today' : '') + '"><b>' + esc(Y.niceDay(s[0])) + '</b><span>' + esc(s[1]) + '</span></li>';
      }).join('') + '</ol></div><div class="board-list">' + rotas.map(function (g) {
        var p = board.periods.filter(function (x) { return x.group_id === g.id; })[0], n = board.counts[g.id] || 0;
        var chip = !p ? '<span class="chip' + (t > steps[1][0] ? ' bad' : '') + '">Not started</span>' : p.status === 'published' ? '<span class="chip ok">Published</span>' : '<span class="chip warn">Draft' + (n ? ', ' + n + ' shifts' : '') + '</span>';
        if (p && p.status !== 'published' && t > steps[2][0]) chip += '<span class="chip bad">Late</span>';
        return '<button type="button" class="board-item" data-open="' + esc(g.id) + '" data-month="' + m + '"><b>' + esc(g.name) + '</b>' + chip + '</button>';
      }).join('') + '</div></section>';
    }
    top.innerHTML = html;
  }


  // The key under every rota grid (the overview and each rota use the same cells).
  function legend() {
    return '<p class="muted small legend-line ov-legend"><span class="key in sk-open">Opens</span> <span class="key in sk-mid">Middle</span> <span class="key in sk-close">Closes</span> shifts <span class="key usual">In</span> usual day <span class="key hol">H</span> holiday <span class="key leave">D</span> day off or other leave ' +
      '<span class="key sick">S</span> sick <span class="key ask">?</span> asked for <span class="key bh">BH</span> bank holiday <span class="key flag">!</span> check</p>';
  }
  function head(dates, week, t, label, extra) {
    return '<tr><th class="nm">' + esc(label) + '</th>' + dates.map(function (d) {
      var x = d0(d), bh = Y.bankHoliday(d);
      return '<th class="' + (x.getUTCDay() % 6 === 0 ? 'we' : '') + (d === t ? ' now' : '') + (bh ? ' bh' : '') + '"' + (bh ? ' title="' + esc(bh) + '"' : '') + '>' +
        (week ? DOW[x.getUTCDay()] + '<small>' + x.getUTCDate() + ' ' + Y.MON[x.getUTCMonth()] + '</small>' : DOW1[x.getUTCDay()] + '<small>' + x.getUTCDate() + '</small>') + (bh ? '<em>' + (week ? 'Bank hol' : 'BH') + '</em>' : '') + '</th>';
    }).join('') + (extra || '') + '</tr>';
  }
  // The line between a shop's own people and people based elsewhere who also work there.
  function divider(cols) { return '<tr class="also"><td class="nm" colspan="' + cols + '"><span>From other shops <small>also work here, or covering</small></span></td></tr>'; }
  function issues(list) {
    if (!list.length) return '';
    return '<section class="card issues"><h2>To check <span class="chip bad">' + list.length + '</span></h2><ul>' + list.slice(0, 40).map(function (x) {
      return '<li><b>' + esc(Y.niceDay(x.d)) + '</b> ' + (x.sec ? esc(x.sec) + ': ' : '') + (x.who ? '<button class="link" type="button" data-person="' + esc(x.pid) + '">' + esc(x.who) + '</button> ' : '') + esc(x.text.toLowerCase()) + '</li>';
    }).join('') + (list.length > 40 ? '<li class="muted">and ' + (list.length - 40) + ' more</li>' : '') + '</ul></section>';
  }

  Y.overview = { render: render, cell: cell, legend: legend, head: head, issues: issues, divider: divider, pref: pref, setPref: setPref };
})();
