/* Shared forms, loaded the first time one is opened: time off, sickness, allowances, and editing a
 * person's profile (which writes to the same directory records the current directory uses). */
(function () {
  'use strict';
  var Y = window.Y2K, esc = Y.esc;
  // The skills list comes from Admin > Profiles.
  function skillList() { var p = Y.state().settings && Y.state().settings.profile; return (p && p.skills) || []; }
  var DOCS = [
    ['documents_folder_url', 'Employee folder'], ['new_starter_checklist_url', 'New starter checklist'],
    ['signed_contract_url', 'Signed contract'], ['right_to_work_url', 'Right to work']
  ];

  function busy(f, on) { Array.prototype.forEach.call(f.querySelectorAll('button'), function (b) { b.disabled = on; }); }
  // Who a form can be for: a manager's own team, everyone for HR and admin. Never yourself unless you're the
  // admin: your own time off goes through My page, and someone else decides it.
  function people(sel) {
    var st = Y.state(), team = st.me && st.me.team, ok = null, admin = Y.rank() >= 3;
    if (team) { ok = {}; team.forEach(function (id) { ok[id] = 1; }); }
    var list = st.employees.filter(function (p) { return Y.live(p) && (!ok || ok[p.id]) && (admin || p.id !== st.me_id); }).sort(Y.byName);
    return '<option value="">Choose…</option>' + list.map(function (p) {
      return '<option value="' + esc(p.id) + '"' + (p.id === sel ? ' selected' : '') + '>' + esc(Y.name(p) + (p.location ? ' · ' + p.location : '')) + '</option>';
    }).join('');
  }
  // The kinds Admin offers, plus the one a booking already has.
  function typeOptions(sel) {
    return Y.leaveChoices(sel).map(function (k) { return '<option value="' + esc(k) + '"' + (k === (sel || 'holiday') ? ' selected' : '') + '>' + esc(Y.leave(k).label) + '</option>'; }).join('');
  }

  /* ---------- time off a manager books (approved straight away) ---------- */
  function holiday(h, done) {
    var editing = !!h.id;
    Y.dialog('<form method="dialog" class="formgrid"><h2>' + (editing ? 'Time off' : 'Add time off') + '</h2>' +
      '<label>Who<select name="who" required>' + people(h.employee_id) + '</select></label>' +
      '<label>Kind<select name="type">' + typeOptions(h.type) + '</select></label>' +
      '<div class="rp" aria-label="Tap the first day, then the last"></div>' +
      '<div class="two"><label>From<input type="date" name="a" required value="' + esc(h.start_date || '') + '"></label>' +
      '<label>To<input type="date" name="b" required value="' + esc(h.end_date || h.start_date || '') + '"></label></div>' +
      '<div class="rp-sum"><span class="rp-sum-t muted">Tap the first day on the calendar, then the last, or type the dates.</span>' +
      '<label class="check rp-half" hidden><input type="checkbox" name="half"> Half day</label>' +
      '<button class="link small rp-change" type="button" hidden>Change the number of days</button></div>' +
      '<label class="rp-days"' + (editing ? '' : ' hidden') + '>Days<input type="number" name="days" min="0" max="366" step="0.5" value="' + esc(h.days != null ? Y.num(h.days) : '') + '"><small class="muted hint-days"></small></label>' +
      '<label><span>Note <small class="muted">(optional)</small></span><textarea name="note" rows="2" maxlength="300">' + esc(h.note || '') + '</textarea></label>' +
      '<p class="hint" aria-live="polite"></p><p class="err" role="alert"></p>' +
      '<div class="actions">' + (editing ? '<button class="btn danger-text" type="button" data-x="cancel-hol">Cancel this booking</button><span class="grow"></span>' : '') +
      '<button class="btn" value="close" formnovalidate>Close</button><button class="btn primary" type="submit">Save</button></div></form>', function (d) {
      var f = d.querySelector('form'), err = f.querySelector('.err'), hint = f.querySelector('.hint'), touched = editing;
      function paint() {
        var p = Y.state().byId[f.who.value], t = f.type.value;
        f.querySelector('.hint-days').textContent = Y.leave(t).allowance ? 'Comes out of their allowance. Worked out from their usual days; change it for half days.' : 'Recorded for the rota. It doesn’t come out of their allowance.';
        var bits = [];
        if (p && f.a.value && f.b.value && Y.isRetail(p) && Y.blackoutDays(f.a.value, f.b.value)) bits.push('This is in the shops’ ' + Y.blackoutName() + ' (' + Y.blackoutLabel() + ').');
        if (p && f.a.value && f.b.value && Y.usualDays(p)) {
          var bh = []; for (var x = f.a.value; x <= f.b.value && bh.length < 10; x = Y.addDays(x, 1)) if (Y.bankHoliday(x)) bh.push(Y.niceDay(x));
          if (bh.length) bits.push('Bank holiday' + (bh.length > 1 ? 's' : '') + ' in these dates (' + bh.join(', ') + ') aren’t counted.');
        }
        hint.textContent = bits.join(' ');
      }
      function auto() {
        if (f.a.value && (!f.b.value || f.b.value < f.a.value)) f.b.value = f.a.value;
        var single = !!f.a.value && f.a.value === f.b.value;
        f.querySelector('.rp-half').hidden = !single; if (!single) f.half.checked = false;
        if (!touched && f.a.value && f.b.value) f.days.value = f.half.checked ? 0.5 : Y.autoDays(Y.state().byId[f.who.value], f.a.value, f.b.value);
        f.querySelector('.rp-change').hidden = !f.a.value || !f.querySelector('.rp-days').hidden;
        if (f.a.value && f.b.value) {
          var st = f.querySelector('.rp-sum-t');
          st.innerHTML = '<b>' + esc(Y.niceRange(f.a.value, f.b.value)) + '</b> · ' + esc(Y.days1(Number(f.days.value || 0)));
          st.classList.remove('muted');
        }
        paint();
      }
      // the calendar and the two date boxes stay in step, whichever is used
      var cal = Y.rangePicker(f.querySelector('.rp'), { a: f.a, b: f.b, keyBlackout: true, mark: function (x) {
        var who = Y.state().byId[f.who.value], u = Y.usualDays(who), c = [];
        if (Y.bankHoliday(x)) c.push('bh');
        if (who && Y.isRetail(who) && Y.blackoutDays(x, x)) c.push('black');
        if (u && u.indexOf(Y.dow(x)) < 0) c.push('off');
        return c.join(' ');
      } });
      [f.a, f.b, f.who, f.type].forEach(function (x) { x.addEventListener('change', auto); });
      f.who.addEventListener('change', function () { cal.paint(); });
      f.half.addEventListener('change', function () { touched = false; auto(); });
      f.days.addEventListener('input', function () { touched = true; auto(); });
      f.querySelector('.rp-change').onclick = function () { f.querySelector('.rp-days').hidden = false; this.hidden = true; f.days.focus(); };
      auto();
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'close') return;
        e.preventDefault(); err.textContent = '';
        if (f.days.value === '' || Number(f.days.value) < 0) { err.textContent = 'How many days is that?'; f.querySelector('.rp-days').hidden = false; return; }
        busy(f, true);
        Y.api('holiday_save', { id: h.id || null, employee_id: f.who.value, type: f.type.value, start_date: f.a.value, end_date: f.b.value, days: Number(f.days.value), note: f.note.value })
          .then(function (r) { d.close(); Y.toast(editing ? 'Updated' : 'Added'); done(r.holiday); })
          .catch(function (x) { busy(f, false); err.textContent = x.message; });
      });
      var c = f.querySelector('[data-x="cancel-hol"]');
      if (c) c.onclick = function () {
        if (!window.confirm('Cancel this booking? Any days it used go back on their allowance.')) return;
        busy(f, true);
        Y.api('holiday_cancel', { id: h.id }).then(function () { d.close(); Y.toast('Cancelled'); done(null); })
          .catch(function (x) { busy(f, false); err.textContent = x.message; });
      };
    });
  }

  /* ---------- sickness: dates only, never the reason ---------- */
  function sick(k, done) {
    var editing = !!k.id, t = Y.today();
    Y.dialog('<form method="dialog" class="formgrid"><h2>' + (editing ? 'Sickness' : 'Add sick day') + '</h2>' +
      '<label>Who<select name="who" required>' + people(k.employee_id) + '</select></label>' +
      '<div class="two"><label>First day<input type="date" name="a" required value="' + esc(k.start_date || t) + '"></label>' +
      '<label>Last day<input type="date" name="b" value="' + esc(k.end_date || (editing ? '' : k.start_date || t)) + '"></label></div>' +
      '<small class="muted">Leave the last day empty if they’re still off.</small>' +
      '<label class="check"><input type="checkbox" name="fit"' + (k.fit_note ? ' checked' : '') + '> Fit note received <small class="muted">(needed after 7 days off)</small></label>' +
      '<label class="check"><input type="checkbox" name="rtw"' + (k.rtw_done ? ' checked' : '') + '> Back-to-work chat done</label>' +
      '<p class="muted small">Only the dates are kept here, never the reason. Sickness isn’t holiday: it never comes out of their allowance.</p>' +
      '<p class="err" role="alert"></p>' +
      '<div class="actions">' + (editing ? '<button class="btn danger-text" type="button" data-x="del">Remove</button><span class="grow"></span>' : '') +
      '<button class="btn" value="close" formnovalidate>Close</button><button class="btn primary" type="submit">Save</button></div></form>', function (d) {
      var f = d.querySelector('form'), err = f.querySelector('.err');
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'close') return;
        e.preventDefault(); err.textContent = ''; busy(f, true);
        Y.api('sick_save', { id: k.id || null, employee_id: f.who.value, start_date: f.a.value, end_date: f.b.value || null, fit_note: f.fit.checked, rtw_done: f.rtw.checked })
          .then(function (r) { d.close(); Y.toast(editing ? 'Updated' : 'Sick day added'); done(r.sickness); })
          .catch(function (x) { busy(f, false); err.textContent = x.message; });
      });
      var del = f.querySelector('[data-x="del"]');
      if (del) del.onclick = function () {
        if (!window.confirm('Remove this sick record?')) return;
        busy(f, true);
        Y.api('sick_delete', { id: k.id }).then(function () { d.close(); Y.toast('Removed'); done(null); })
          .catch(function (x) { busy(f, false); err.textContent = x.message; });
      };
    });
  }

  /* ---------- a year's allowance ---------- */
  // data: { employee_id, year, allowance, used }
  function allowance(a, done) {
    var p = Y.state().byId[a.employee_id], pol = Y.state().policy, dpw = Y.daysPerWeek(p);
    var suggest = dpw ? Math.min(pol.ft_days || 28, Math.ceil((pol.ft_days || 28) * dpw / (pol.ft_days_per_week || 5) * 2) / 2) : null;
    Y.dialog('<form method="dialog" class="formgrid"><h2>' + esc(Y.name(p)) + '’s holiday in ' + a.year + '</h2>' +
      '<p class="muted small">' + esc([p.job_title, p.working_pattern, dpw ? Y.num(dpw) + ' days a week' : ''].filter(Boolean).join(' · ')) + '. Used so far: ' + Y.num(a.used || 0) + ' days.</p>' +
      '<label>Allowance for ' + a.year + ' (days)<input type="number" name="days" min="0" max="60" step="0.5" value="' + (a.allowance == null ? '' : Y.num(a.allowance)) + '">' +
      '<small class="muted">Full time is ' + (pol.ft_days || 28) + ' days, bank holidays included. Part time is worked out from days a week and rounded up to a half day. Leave empty if not set.</small></label>' +
      (suggest != null ? '<p><button class="btn small" type="button" data-x="use">Use the policy: ' + suggest + ' days</button></p>' : '<p class="muted small">Set their days a week in their profile and the policy can work this out.</p>') +
      '<p class="err" role="alert"></p>' +
      '<div class="actions"><button class="btn" value="close" formnovalidate>Close</button><button class="btn primary" type="submit">Save</button></div></form>', function (d) {
      var f = d.querySelector('form'), err = f.querySelector('.err');
      var use = f.querySelector('[data-x="use"]'); if (use) use.onclick = function () { f.days.value = suggest; };
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'close') return;
        e.preventDefault(); busy(f, true);
        Y.api('allowance_save', { employee_id: a.employee_id, year: a.year, days: f.days.value === '' ? null : Number(f.days.value) })
          .then(function () { d.close(); Y.toast('Allowance saved'); done(true); })
          .catch(function (x) { busy(f, false); err.textContent = x.message; });
      });
    });
  }

  /* ---------- a person's profile: edit, or add someone new ---------- */
  // r: { employee, history, work }. done(result of get) after saving, or done(null) on cancel.
  function person(r, done) {
    var e = r.employee || {}, isNew = !e.id, st = Y.state();
    var w = r.work || {};
    var uniq = function (k) { return st.employees.map(function (x) { return x[k]; }).filter(Boolean).filter(function (x, i, a) { return a.indexOf(x) === i; }).sort(); };
    var stores = st.stores.map(function (x) { return x.name; });
    var dl = function (id, list) { return '<datalist id="' + id + '">' + list.map(function (x) { return '<option>' + esc(x) + '</option>'; }).join('') + '</datalist>'; };
    var inp = function (k, label, type, extra) { return '<label>' + esc(label) + '<input name="' + k + '" type="' + (type || 'text') + '" value="' + esc(e[k] == null ? '' : e[k]) + '"' + (extra || '') + '></label>'; };
    var sel = function (k, label, opts, blank) {
      var cur = e[k] == null ? '' : String(e[k]);
      if (cur && opts.indexOf(cur) < 0) opts = opts.concat([cur]);
      return '<label>' + esc(label) + '<select name="' + k + '"><option value="">' + esc(blank || '—') + '</option>' +
        opts.map(function (o) { return '<option' + (o === cur ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select></label>';
    };
    var days = []; for (var i = 1; i <= 31; i++) days.push(i);
    var usual = w.usual_days || [];
    var SKILLS = skillList(), otherSkills = (e.skills || []).filter(function (x) { return SKILLS.indexOf(x) < 0; });
    var html = '<form class="pform" autocomplete="off">' +
      '<div class="head">' + Y.avatar(isNew ? null : e, true) + '<div><span class="eyebrow">' + (isNew ? 'New person' : 'Editing') + '</span><h2>' + esc(isNew ? 'Add someone' : Y.name(e)) + '</h2>' +
      (!isNew ? '<div class="photo-acts"><button class="btn small" type="button" data-f="photo">' + (e.photo_path ? 'Change photo' : 'Add photo') + '</button>' +
        (e.photo_path ? '<button class="btn small ghost" type="button" data-f="nophoto">Remove photo</button>' : '') + '<input type="file" accept="image/jpeg,image/png,image/webp" hidden></div>'
        : '<div class="muted small">Save first, then you can add a photo.</div>') + '</div></div>' +
      '<fieldset><legend>Name and role</legend><div class="fgrid">' +
      inp('full_name', 'Full name *', 'text', ' required maxlength="120"') + inp('preferred_name', 'Preferred name') +
      inp('pronouns', 'Pronouns', 'text', ' list="f-pro"') + inp('job_title', 'Job title', 'text', ' list="f-titles"') +
      inp('function', 'Function', 'text', ' list="f-fn"') + inp('sub_function', 'Sub function', 'text', ' list="f-sub"') +
      sel('location', 'Store or office', stores, 'Choose…') + sel('role_status', 'Role', ['Filled', 'Hiring'], 'Filled') +
      '<div class="full"><span class="flabel">Also works at</span><div class="checks">' + stores.map(function (x) {
        return '<label class="check"><input type="checkbox" name="also" value="' + esc(x) + '"' + ((e.additional_locations || []).indexOf(x) >= 0 ? ' checked' : '') + '> ' + esc(x) + '</label>';
      }).join('') + '</div></div>' +
      '<div class="full"><span class="flabel">Line managers</span><div class="mgrs" data-ids="' + esc((e.line_manager_ids || []).join(',')) + '"></div></div>' +
      '</div></fieldset>' +
      '<fieldset><legend>Employment</legend><div class="fgrid">' +
      inp('start_date', 'Start date', 'date') + sel('employment_type', 'Contract', ['Permanent', 'Fixed-term contract', 'Temporary']) +
      sel('working_pattern', 'Working pattern', ['Full-time', 'Part-time']) +
      '<label>Days a week<input name="dpw" type="number" min="0.5" max="7" step="0.5" value="' + esc(w.days_per_week != null ? Y.num(w.days_per_week) : '') + '" placeholder="' + esc(e.working_pattern === 'Full-time' ? String(st.policy.ft_days_per_week || 5) : '') + '"></label>' +
      '<div class="full"><span class="flabel">Usual days <small class="muted">(office staff: shows them as in on rotas. Shop staff: leave empty, the rota says when.)</small></span><div class="checks days7">' +
      [1, 2, 3, 4, 5, 6, 0].map(function (dd) { return '<label class="check"><input type="checkbox" name="ud" value="' + dd + '"' + (usual.indexOf(dd) >= 0 ? ' checked' : '') + '> ' + Y.DAY3[dd] + '</label>'; }).join('') + '</div></div>' +
      inp('probation_end_date', 'Probation ends', 'date') + inp('last_role_change_date', 'Last role change', 'date') +
      '<div class="full"><span class="flabel">Skills and training</span><div class="checks">' + SKILLS.map(function (x) {
        return '<label class="check"><input type="checkbox" name="skill" value="' + esc(x) + '"' + ((e.skills || []).indexOf(x) >= 0 ? ' checked' : '') + '> ' + esc(x) + '</label>';
      }).join('') + '</div></div>' +
      '<label class="full">Other skills <small class="muted">(separate with commas)</small><input name="skills_other" value="' + esc(otherSkills.join(', ')) + '"></label>' +
      '<label class="check full"><input type="checkbox" name="old_profile"' + (e.old_profile ? ' checked' : '') + '> Old profile (hasn’t done the new starter form yet)</label>' +
      '</div></fieldset>' +
      '<fieldset><legend>Contact</legend><div class="fgrid">' +
      inp('work_email', 'Work email', 'email') + inp('personal_mobile', 'Personal mobile', 'tel') + inp('personal_email', 'Personal email', 'email') +
      '<label>Birthday<span class="bday"><select name="birthday_day" aria-label="Day"><option value="">Day</option>' + days.map(function (x) { return '<option' + (+e.birthday_day === x ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select>' +
      '<select name="birthday_month" aria-label="Month"><option value="">Month</option>' + Y.MONTHS.map(function (m, k) { return '<option value="' + (k + 1) + '"' + (+e.birthday_month === k + 1 ? ' selected' : '') + '>' + m + '</option>'; }).join('') + '</select></span></label>' +
      inp('date_of_birth', 'Date of birth', 'date') +
      inp('emergency_contact_name', 'Emergency contact') + inp('emergency_contact_relationship', 'Relationship') + inp('emergency_contact_number', 'Their number', 'tel') +
      '</div></fieldset>' +
      '<fieldset><legend>Documents <small class="muted">(links to files kept in Zite or OneDrive)</small></legend><div class="fgrid">' +
      DOCS.map(function (x) { return '<label class="full">' + esc(x[1]) + '<input name="' + x[0] + '" type="url" placeholder="https://…" value="' + esc(e[x[0]] || '') + '"></label>'; }).join('') +
      '</div></fieldset>' +
      '<p class="err" role="alert"></p>' +
      '<div class="pform-foot"><span class="grow"></span><button class="btn" type="button" data-f="cancel">Cancel</button><button class="btn primary" type="submit">' + (isNew ? 'Add to directory' : 'Save changes') + '</button></div>' +
      dl('f-pro', ['she/her', 'he/him', 'they/them']) + dl('f-titles', uniq('job_title')) + dl('f-fn', uniq('function')) + dl('f-sub', uniq('sub_function')) +
      '</form>';
    var body = document.getElementById('panel-body');
    body.innerHTML = html;
    document.getElementById('panel').hidden = false; document.getElementById('scrim').hidden = false;
    document.getElementById('panel').scrollTop = 0;
    var f = body.querySelector('form'), err = f.querySelector('.err'), mg = f.querySelector('.mgrs');
    managers(mg, e.id);
    f.addEventListener('input', function () { Y.setPanelDirty(true); });
    f.addEventListener('change', function () { Y.setPanelDirty(true); });
    f.querySelector('[data-f="cancel"]').onclick = function () {
      if (!window.confirm('Discard your changes?')) return;
      Y.setPanelDirty(false); done(null);
    };
    var ph = f.querySelector('[data-f="photo"]');
    if (ph) {
      var file = f.querySelector('input[type=file]');
      ph.onclick = function () { file.click(); };
      file.onchange = function () { if (file.files[0]) photo(e, file.files[0], ph, function (res) { Y.mergeEmployee(res.employee); r.employee = res.employee; Y.toast('Photo saved'); refreshHead(); }); };
    }
    var rm = f.querySelector('[data-f="nophoto"]');
    if (rm) rm.onclick = function () {
      if (!window.confirm('Remove this photo?')) return;
      rm.disabled = true;
      Y.api('emp_photo_set', { id: e.id, path: null }).then(function (res) { Y.mergeEmployee(res.employee); r.employee = res.employee; Y.toast('Photo removed'); refreshHead(); })
        .catch(function (x) { rm.disabled = false; Y.toast(x.message); });
    };
    function refreshHead() {
      var av = f.querySelector('.head .av'); if (av) av.outerHTML = Y.avatar(r.employee, true);
      var acts = f.querySelector('.photo-acts');
      if (acts) {
        acts.querySelector('[data-f="photo"]').textContent = r.employee.photo_path ? 'Change photo' : 'Add photo';
        var x = acts.querySelector('[data-f="nophoto"]'); if (x && !r.employee.photo_path) x.remove();
      }
    }
    f.addEventListener('submit', function (ev) {
      ev.preventDefault(); err.textContent = '';
      var v = function (k) { return f.elements[k] ? f.elements[k].value.trim() : ''; };
      var data = {};
      ['full_name', 'preferred_name', 'pronouns', 'job_title', 'function', 'sub_function', 'location', 'role_status', 'start_date', 'employment_type', 'working_pattern',
        'probation_end_date', 'last_role_change_date', 'work_email', 'personal_mobile', 'personal_email', 'date_of_birth',
        'emergency_contact_name', 'emergency_contact_relationship', 'emergency_contact_number'].concat(DOCS.map(function (x) { return x[0]; }))
        .forEach(function (k) { data[k] = v(k); });
      if (!data.role_status) data.role_status = 'Filled';
      data.birthday_day = v('birthday_day'); data.birthday_month = v('birthday_month');
      if (data.date_of_birth) { data.birthday_day = String(+data.date_of_birth.slice(8, 10)); data.birthday_month = String(+data.date_of_birth.slice(5, 7)); }
      data.additional_locations = [].map.call(f.querySelectorAll('input[name="also"]:checked'), function (x) { return x.value; }).filter(function (x) { return x !== data.location; });
      var sk = [].map.call(f.querySelectorAll('input[name="skill"]:checked'), function (x) { return x.value; });
      v('skills_other').split(',').forEach(function (x) { x = x.trim(); if (x && sk.indexOf(x) < 0) sk.push(x); });
      data.skills = sk;
      data.old_profile = f.elements.old_profile.checked;
      data.line_manager_ids = (mg.getAttribute('data-ids') || '').split(',').filter(Boolean);
      if (!data.full_name) { err.textContent = 'Full name is required.'; f.elements.full_name.focus(); return; }
      if (!!data.birthday_day !== !!data.birthday_month) { err.textContent = 'Pick both the day and month of their birthday, or neither.'; return; }
      var bad = DOCS.filter(function (x) { return data[x[0]] && !/^https:\/\//i.test(data[x[0]]); })[0];
      if (bad) { err.textContent = bad[1] + ' must be a link starting with https://'; return; }
      var ud = [].map.call(f.querySelectorAll('input[name="ud"]:checked'), function (x) { return +x.value; }).sort();
      var dpw = v('dpw');
      var workChanged = String(w.days_per_week == null ? '' : Y.num(w.days_per_week)) !== dpw || JSON.stringify((w.usual_days || []).slice().sort()) !== JSON.stringify(ud);
      busy(f, true);
      Y.api('emp_save', { id: e.id || undefined, employee: data }).then(function (res) {
        if (!workChanged) return res;
        return Y.api('work_save', { employee_id: res.employee.id, days_per_week: dpw === '' ? null : Number(dpw), usual_days: ud.length ? ud : null }).then(function (wr) {
          Y.setWork(wr.work);
          res.work = (wr.work || []).filter(function (x) { return x.employee_id === res.employee.id; })[0] || null;
          return res;
        });
      }).then(function (res) {
        Y.setPanelDirty(false);
        if (!isNew) Y.toast('Saved');
        done(res);
      }).catch(function (x) { busy(f, false); err.textContent = x.message; });
    });
    var firstInput = f.querySelector('input[name="full_name"]'); if (isNew && firstInput) firstInput.focus();
  }

  // Line managers: chips you can remove, and a search box to add more.
  function managers(box, selfId) {
    var st = Y.state();
    // anyone can be a line manager; titles that count as managers (Admin > Job titles) come first
    var options = st.employees.filter(function (x) { return x.id !== selfId && Y.live(x); }).sort(function (a, b) { return (Y.isManager(b) - Y.isManager(a)) || Y.byName(a, b); });
    function draw() {
      var ids = (box.getAttribute('data-ids') || '').split(',').filter(Boolean);
      box.innerHTML = ids.map(function (id) {
        var m = st.byId[id];
        return '<span class="mgr-chip">' + esc(m ? Y.name(m) : 'Unknown') + '<button type="button" data-rm="' + esc(id) + '" aria-label="Remove">×</button></span>';
      }).join('') + '<span class="mgr-add"><input type="text" placeholder="' + (ids.length ? 'Add another…' : 'Search for a manager…') + '" aria-label="Add a line manager" autocomplete="off"><ul class="mgr-list" hidden></ul></span>';
      var q = box.querySelector('input'), list = box.querySelector('ul'), hits = [], on = 0;
      function show() {
        var t = q.value.trim().toLowerCase();
        if (!t) { list.hidden = true; return; }
        hits = options.filter(function (o) { return ids.indexOf(o.id) < 0 && [o.full_name, o.preferred_name, o.job_title, o.location].join(' ').toLowerCase().indexOf(t) >= 0; }).slice(0, 7);
        on = Math.min(on, Math.max(0, hits.length - 1));
        list.innerHTML = hits.length ? hits.map(function (o, i) { return '<li data-id="' + esc(o.id) + '"' + (i === on ? ' class="on"' : '') + '>' + esc(Y.name(o)) + '<small>' + esc([o.job_title, o.location].filter(Boolean).join(' · ')) + '</small></li>'; }).join('') : '<li class="none">No match</li>';
        list.hidden = false;
      }
      function add(id) { box.setAttribute('data-ids', ids.concat([id]).join(',')); Y.setPanelDirty(true); draw(); box.querySelector('input').focus(); }
      q.oninput = function () { on = 0; show(); };
      q.onblur = function () { setTimeout(function () { list.hidden = true; }, 150); };
      q.onkeydown = function (ev) {
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); if (hits.length) { on = (on + (ev.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; show(); } }
        else if (ev.key === 'Enter') { ev.preventDefault(); if (hits[on]) add(hits[on].id); }
      };
      list.onmousedown = function (ev) { var li = ev.target.closest('[data-id]'); if (li) { ev.preventDefault(); add(li.getAttribute('data-id')); } };
      box.onclick = function (ev) {
        var b = ev.target.closest('[data-rm]'); if (!b) return;
        box.setAttribute('data-ids', ids.filter(function (x) { return x !== b.getAttribute('data-rm'); }).join(',')); Y.setPanelDirty(true); draw();
      };
    }
    draw();
  }

  // Photos: the person drags and zooms so the circle sits where they want, then a 400px square JPEG is made
  // on the phone or laptop before uploading, so photos load fast and the store stays small.
  // self: someone changing their own photo from My page.
  function photo(e, file, btn, then, self) {
    var label = btn.textContent;
    var pre = self ? 'self_photo' : 'emp_photo';
    crop(file).then(function (blob) {
      if (blob === false) return; // cancelled
      if (!blob) throw new Error('Pick a JPG, PNG or WebP photo.');
      btn.disabled = true; btn.textContent = 'Uploading…';
      return Y.api(pre + '_url', { id: e.id, type: 'image/jpeg' }).then(function (u) {
        return fetch(u.signedUrl, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }, body: blob }).then(function (res) {
          if (!res.ok) throw new Error('The photo didn’t upload. Try again.');
          return Y.api(pre + '_set', { id: e.id, path: u.path });
        });
      }).then(function (res) { btn.disabled = false; btn.textContent = label; then(res); });
    }).catch(function (x) { btn.disabled = false; btn.textContent = label; Y.toast(x.message); });
  }
  // Resolves a Blob, null (not a usable image) or false (cancelled).
  function crop(file) {
    return new Promise(function (resolve) {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return resolve(null);
      var img = new Image(), url = URL.createObjectURL(file);
      img.onerror = function () { URL.revokeObjectURL(url); resolve(null); };
      img.onload = function () {
        var S = 280; // frame size on screen, px
        // A dialog of its own, so it sits above the profile dialog it was opened from.
        var box = document.createElement('dialog');
        box.className = 'crop-wrap';
        box.innerHTML = '<div class="crop-card" aria-label="Place your photo">' +
          '<h2>Place your photo</h2><p class="muted small">Drag to move. Use the slider, pinch or scroll to zoom.</p>' +
          '<div class="crop-frame" style="width:' + S + 'px;height:' + S + 'px"><canvas width="' + S * 2 + '" height="' + S * 2 + '"></canvas><div class="crop-ring"></div></div>' +
          '<label class="crop-zoom">Zoom<input type="range" min="1" max="4" step="0.01" value="1"></label>' +
          '<div class="btnrow"><button class="btn ghost" type="button" data-x="cancel">Cancel</button><button class="btn" type="button" data-x="ok">Use photo</button></div></div>';
        document.body.appendChild(box);
        box.showModal();
        var cv = box.querySelector('canvas'), g = cv.getContext('2d'), zoom = box.querySelector('input');
        var base = Math.max(S / img.width, S / img.height); // smallest scale that fills the frame
        var z = 1, x = 0, y = 0; // zoom and offset of the photo's centre from the frame's centre, in screen px
        function clamp() {
          var w = img.width * base * z, h = img.height * base * z;
          x = Math.max(-(w - S) / 2, Math.min((w - S) / 2, x));
          y = Math.max(-(h - S) / 2, Math.min((h - S) / 2, y));
        }
        function paint(ctx, size) {
          var k = size / S, w = img.width * base * z * k, h = img.height * base * z * k;
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
          ctx.drawImage(img, size / 2 + x * k - w / 2, size / 2 + y * k - h / 2, w, h);
        }
        function draw() { clamp(); paint(g, cv.width); }
        function setZoom(nz) { z = Math.max(1, Math.min(4, nz)); zoom.value = z; draw(); }
        draw();
        zoom.oninput = function () { setZoom(Number(zoom.value)); };
        var pts = {}, last = null, pinch = null;
        cv.style.touchAction = 'none';
        cv.addEventListener('pointerdown', function (ev) { cv.setPointerCapture(ev.pointerId); pts[ev.pointerId] = [ev.clientX, ev.clientY]; last = [ev.clientX, ev.clientY]; pinch = null; });
        cv.addEventListener('pointermove', function (ev) {
          if (!pts[ev.pointerId]) return;
          pts[ev.pointerId] = [ev.clientX, ev.clientY];
          var ids = Object.keys(pts);
          if (ids.length >= 2) {
            var a = pts[ids[0]], b = pts[ids[1]], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
            if (pinch) setZoom(z * d / pinch);
            pinch = d; return;
          }
          x += ev.clientX - last[0]; y += ev.clientY - last[1]; last = [ev.clientX, ev.clientY]; draw();
        });
        function up(ev) { delete pts[ev.pointerId]; pinch = null; var ids = Object.keys(pts); if (ids.length) last = pts[ids[0]]; }
        cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
        cv.addEventListener('wheel', function (ev) { ev.preventDefault(); setZoom(z * (ev.deltaY < 0 ? 1.08 : 1 / 1.08)); }, { passive: false });
        var closed = false;
        function close(v) { if (closed) return; closed = true; if (box.open) box.close(); box.remove(); URL.revokeObjectURL(url); resolve(v); }
        box.addEventListener('cancel', function (ev) { ev.preventDefault(); close(false); }); // Escape
        box.querySelector('[data-x="cancel"]').onclick = function () { close(false); };
        box.onclick = function (ev) { if (ev.target === box) close(false); };
        box.querySelector('[data-x="ok"]').onclick = function () {
          var out = document.createElement('canvas'); out.width = out.height = 400;
          paint(out.getContext('2d'), 400);
          out.toBlob(function (b) { close(b); }, 'image/jpeg', 0.85);
        };
      };
      img.src = url;
    });
  }

  // My details: what people change about themselves (Admin > Profiles; the preset is decision 3). Everything else is HR's.
  function selfEdit() { var p = Y.state().settings && Y.state().settings.profile; return (p && p.self_edit) || []; }
  function mine(d, done) {
    var e = d.employee, esc = Y.esc, v = function (k) { return esc(e[k] || ''); }, may = selfEdit();
    var can = function (k) { return may.indexOf(k) >= 0; };
    var fields = ['preferred_name', 'pronouns', 'personal_mobile', 'personal_email'].filter(can).concat(can('emergency_contact') ? ['emergency_contact_name', 'emergency_contact_relationship', 'emergency_contact_number'] : []);
    var nameBits = (can('preferred_name') ? '<label>Preferred name<input name="preferred_name" maxlength="80" value="' + v('preferred_name') + '" placeholder="' + esc(String(e.full_name || '').split(' ')[0]) + '"></label>' : '') +
      (can('pronouns') ? '<label>Pronouns<input name="pronouns" maxlength="40" value="' + v('pronouns') + '" placeholder="she/her"></label>' : '');
    Y.dialog('<form method="dialog" class="formgrid"><h2>My details</h2>' +
      (can('photo') ? '<div class="me-photo">' + Y.avatar(e, true) + '<div><button class="btn small" type="button" data-f="photo">' + (e.photo_path ? 'Change photo' : 'Add a photo') + '</button>' +
        '<input type="file" accept="image/jpeg,image/png,image/webp" hidden><div class="muted small">Your photo shows in People for everyone at Y2K.</div></div></div>' : '') +
      (nameBits ? '<div class="two">' + nameBits + '</div>' : '') +
      (can('personal_mobile') ? '<label>Personal mobile<input name="personal_mobile" type="tel" autocomplete="tel" maxlength="40" value="' + v('personal_mobile') + '"></label>' : '') +
      (can('personal_email') ? '<label>Personal email<input name="personal_email" type="email" autocomplete="email" maxlength="200" value="' + v('personal_email') + '"></label>' : '') +
      (can('emergency_contact') ? '<fieldset><legend>Emergency contact</legend><label>Name<input name="emergency_contact_name" maxlength="120" value="' + v('emergency_contact_name') + '"></label>' +
        '<div class="two"><label>Relationship<input name="emergency_contact_relationship" maxlength="60" value="' + v('emergency_contact_relationship') + '" placeholder="Sister"></label>' +
        '<label>Number<input name="emergency_contact_number" type="tel" maxlength="40" value="' + v('emergency_contact_number') + '"></label></div></fieldset>' : '') +
      (!may.length ? '<p>Your details are kept by HR. Ask your manager if something needs changing.</p>' :
        '<p class="muted small">Only your manager, HR and you see your phone, email and emergency contact. Anything else on your profile is kept by HR: ask your manager if something is wrong.</p>') +
      '<p class="err" role="alert"></p><div class="actions"><button class="btn" value="close" formnovalidate>' + (fields.length ? 'Cancel' : 'Close') + '</button>' + (fields.length ? '<button class="btn primary" type="submit">Save</button>' : '') + '</div></form>', function (dl) {
      var f = dl.querySelector('form'), err = f.querySelector('.err');
      var ph = f.querySelector('[data-f="photo"]'), file = f.querySelector('input[type="file"]');
      if (ph) ph.onclick = function () { file.click(); };
      if (file) file.onchange = function () {
        if (file.files[0]) photo(e, file.files[0], ph, function (res) {
          Y.mergeEmployee(res.employee); e = res.employee; Y.toast('Photo saved');
          f.querySelector('.me-photo .av').outerHTML = Y.avatar(e, true); ph.textContent = 'Change photo';
        }, true);
      };
      f.addEventListener('submit', function (ev) {
        if (ev.submitter && ev.submitter.value === 'close') return;
        ev.preventDefault(); err.textContent = '';
        var out = {};
        fields.forEach(function (k) { out[k] = f[k].value.trim(); });
        Array.prototype.forEach.call(f.querySelectorAll('button'), function (x) { x.disabled = true; });
        Y.api('self_save', { employee: out }).then(function (r) { Y.mergeEmployee(r.employee); dl.close(); Y.toast('Saved'); done(r); })
          .catch(function (x) { Array.prototype.forEach.call(f.querySelectorAll('button'), function (z) { z.disabled = false; }); err.textContent = x.message; });
      });
    });
  }

  /* ---------- set hours (office teams) ----------
   * The week someone works: which days, and the times (the same every day, or different on some days).
   * "No set hours" is for people who don't keep set hours: only their time off shows. Changes for one day
   * are made on the rota, not here. o: { employee_id, hours (null: not set, {}: none), usual, team, team_day } */
  var WK = [1, 2, 3, 4, 5, 6, 0];
  function hours(o, done) {
    var p = Y.state().byId[o.employee_id], h = o.hours, td = o.team_day || { start: '09:00', end: '17:30', brk: 30 };
    var has = h && Object.keys(h).length, none = h && !has;
    var days = has ? WK.filter(function (d) { return h[d]; }) : (o.usual && o.usual.length ? o.usual.slice() : [1, 2, 3, 4, 5]);
    var first = has ? h[days[0]] : { s: td.start, e: td.end, b: td.brk };
    var vary = has && days.some(function (d) { return h[d].s !== first.s || h[d].e !== first.e || h[d].b !== first.b; });
    function per(d) { return has && h[d] ? h[d] : first; }
    Y.dialog('<form method="dialog" class="formgrid hours-form"><h2>Set hours · ' + esc(p ? Y.name(p) : '') + '</h2>' +
      '<p class="muted small">The week they usually work. ' + esc(o.team || 'Their team') + '’s rota shows it every week; a day that’s different is changed on the rota.</p>' +
      '<fieldset class="radios"><label class="check radio"><input type="radio" name="kind" value="set"' + (none ? '' : ' checked') + '><span><b>These hours</b></span></label>' +
      '<div class="h-set"' + (none ? ' hidden' : '') + '><div class="checks days7" role="group" aria-label="Days">' + WK.map(function (d) {
        return '<label class="check"><input type="checkbox" name="d" value="' + d + '"' + (days.indexOf(d) >= 0 ? ' checked' : '') + '> ' + Y.DAY3[d] + '</label>';
      }).join('') + '</div>' +
      '<div class="three h-same"' + (vary ? ' hidden' : '') + '><label>Starts<input type="time" name="s" value="' + esc(first.s) + '"></label><label>Finishes<input type="time" name="e" value="' + esc(first.e) + '"></label>' +
      '<label>Break (mins)<input type="number" name="b" min="0" max="240" step="5" value="' + esc(first.b) + '"></label></div>' +
      '<label class="check"><input type="checkbox" name="vary"' + (vary ? ' checked' : '') + '> Different times on some days</label>' +
      '<table class="grid h-days"' + (vary ? '' : ' hidden') + '><tbody>' + WK.map(function (d) {
        var x = per(d);
        return '<tr data-d="' + d + '"><th>' + Y.DAY3[d] + '</th><td><input type="time" name="s' + d + '" value="' + esc(x.s) + '" aria-label="' + Y.DAY3[d] + ' starts"></td>' +
          '<td><input type="time" name="e' + d + '" value="' + esc(x.e) + '" aria-label="' + Y.DAY3[d] + ' finishes"></td>' +
          '<td><input type="number" name="b' + d + '" min="0" max="240" step="5" value="' + esc(x.b) + '" aria-label="' + Y.DAY3[d] + ' break in minutes"></td></tr>';
      }).join('') + '</tbody></table><p class="muted small h-sum"></p></div>' +
      '<label class="check radio"><input type="radio" name="kind" value="none"' + (none ? ' checked' : '') + '><span><b>No set hours</b><small class="muted">Only their time off shows. For anyone who doesn’t keep set hours.</small></span></label></fieldset>' +
      '<p class="err" role="alert"></p><div class="actions"><button class="btn ghost" type="button" data-x="team">Use the team’s hours</button><span class="grow"></span>' +
      '<button class="btn" value="close" formnovalidate>Close</button><button class="btn primary" type="submit">Save</button></div></form>', function (dl) {
      var f = dl.querySelector('form'), err = f.querySelector('.err');
      function mins(t) { var x = String(t || '').split(':'); return +x[0] * 60 + +x[1]; }
      function picked() { return Array.prototype.filter.call(f.querySelectorAll('input[name="d"]'), function (x) { return x.checked; }).map(function (x) { return +x.value; }); }
      function week() {
        var out = {};
        picked().forEach(function (d) {
          var v = f.vary.checked;
          out[d] = { s: (v ? f['s' + d] : f.s).value, e: (v ? f['e' + d] : f.e).value, b: Number((v ? f['b' + d] : f.b).value || 0) };
        });
        return out;
      }
      function paint() {
        var set = f.kind.value === 'set', ds = picked();
        f.querySelector('.h-set').hidden = !set;
        f.querySelector('.h-same').hidden = f.vary.checked;
        f.querySelector('.h-days').hidden = !f.vary.checked;
        Array.prototype.forEach.call(f.querySelectorAll('.h-days tr'), function (tr) { tr.hidden = ds.indexOf(+tr.getAttribute('data-d')) < 0; });
        var w = week(), tot = 0, bad = false;
        Object.keys(w).forEach(function (d) { var m = mins(w[d].e) - mins(w[d].s) - w[d].b; if (!(m > 0)) bad = true; tot += Math.max(0, m); });
        f.querySelector('.h-sum').textContent = !ds.length ? 'Pick the days they work.' : bad ? 'Check the times: each day must finish after it starts, with time left after the break.'
          : ds.length + (ds.length === 1 ? ' day, ' : ' days, ') + Y.num(tot / 60) + ' hours a week after breaks.';
      }
      f.addEventListener('input', paint); f.addEventListener('change', function (e) {
        // turning on "different times" starts every day from the shared times
        if (e.target.name === 'vary' && f.vary.checked) WK.forEach(function (d) { f['s' + d].value = f.s.value; f['e' + d].value = f.e.value; f['b' + d].value = f.b.value; });
        paint();
      });
      f.querySelector('[data-x="team"]').onclick = function () {
        var u = o.usual && o.usual.length ? o.usual : [1, 2, 3, 4, 5];
        f.kind.value = 'set';
        Array.prototype.forEach.call(f.querySelectorAll('input[name="d"]'), function (x) { x.checked = u.indexOf(+x.value) >= 0; });
        f.vary.checked = false; f.s.value = td.start; f.e.value = td.end; f.b.value = td.brk;
        paint();
      };
      paint();
      f.addEventListener('submit', function (e) {
        if (e.submitter && e.submitter.value === 'close') return;
        e.preventDefault(); err.textContent = '';
        var out = f.kind.value === 'none' ? {} : week();
        if (f.kind.value === 'set' && !Object.keys(out).length) { err.textContent = 'Pick the days they work, or choose No set hours.'; return; }
        busy(f, true);
        Y.api('hours_save', { employee_id: o.employee_id, hours: out }).then(function (r) {
          Y.setWorkOne(o.employee_id, r.work); dl.close(); Y.toast('Hours saved'); done(r.work);
        }).catch(function (x) { busy(f, false); err.textContent = x.message; });
      });
    });
  }

  Y.forms = { holiday: holiday, sick: sick, allowance: allowance, person: person, mine: mine, hours: hours };
})();
