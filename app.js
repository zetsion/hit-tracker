(function () {
  'use strict';
  var CFG = window.APP_CONFIG || {};
  var STORE = 'ttk_cred_v1';
  var S = { cred: null, data: null, route: 'dashboard', f: { q: '', status: '', dept: '', person: '' }, audit: null, loadedAt: 0, busy: false };
  var $app = document.getElementById('app');
  var $dlg = document.getElementById('dlg');
  var $toast = document.getElementById('toast');
  var STATUS_CLASS = { 'Being Done': 'doing', 'Done': 'done', 'Failed': 'fail' };
  var AUTH_ERR = /^(Session expired|Please sign in|Your account is not authorised|Not authorised)/;

  document.title = CFG.APP_NAME || 'Task Tracker';

  /* ---------- install as an app (PWA) ---------- */
  var deferredPrompt = null;
  var DISMISS = 'ttk_install_dismissed_v1';
  function isStandalone() {
    try { return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true; } catch (e) { return false; }
  }
  function isIos() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function canInstall() { return !isStandalone() && (!!deferredPrompt || isIos()); }
  function dismissed() { try { return localStorage.getItem(DISMISS) === '1'; } catch (e) { return false; } }
  function setDismissed() { try { localStorage.setItem(DISMISS, '1'); } catch (e) {} }
  function refreshInstallUi() {
    var show = canInstall();
    var lg = document.getElementById('ilogin');
    if (lg) lg.innerHTML = show ? '<button class="btn btn-sm" type="button" data-install>Install app</button>' : '';
    var bar = document.getElementById('ibar');
    if (bar) {
      if (show && !dismissed()) {
        bar.className = 'install-bar';
        bar.innerHTML = '<span>Install <b>' + esc(CFG.APP_NAME || 'this app') + '</b> on this device for quick access.</span><span class="ib-act"><button class="btn btn-sm btn-primary" type="button" data-install>Install</button><button class="btn btn-sm" type="button" data-dismiss>Not now</button></span>';
      } else { bar.className = 'install-bar hidden'; bar.innerHTML = ''; }
    }
  }
  function doInstall() {
    if (deferredPrompt) {
      var p = deferredPrompt; deferredPrompt = null;
      p.prompt();
      if (p.userChoice && p.userChoice.then) p.userChoice.then(function () { refreshInstallUi(); }, function () { refreshInstallUi(); });
      refreshInstallUi();
    } else if (isIos()) {
      openDlg('<h2 id="dlg-title">Install on iPhone or iPad</h2><ol style="padding-left:20px;line-height:1.7"><li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button (square with an arrow).</li><li>Scroll and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol><div class="dlg-act"><button class="btn btn-primary" type="button" data-close>Got it</button></div>');
    }
  }
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferredPrompt = e; refreshInstallUi(); });
  window.addEventListener('appinstalled', function () { deferredPrompt = null; refreshInstallUi(); toast('App installed'); });
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('[data-install]')) { e.preventDefault(); doInstall(); }
    else if (e.target.closest && e.target.closest('[data-dismiss]')) { setDismissed(); refreshInstallUi(); }
  });
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }

  /* ---------- helpers ---------- */
  function esc(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function opt(v, label, sel) { return '<option value="' + esc(v) + '"' + (sel ? ' selected' : '') + '>' + esc(label) + '</option>'; }
  function fmtDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); if (!m) return s || '';
    return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function fmtTime(s) { return String(s || '').replace('T', ' ').slice(0, 16); }
  function todayIso() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function toast(msg) { $toast.textContent = msg; $toast.className = 'show'; clearTimeout(toast.t); toast.t = setTimeout(function () { $toast.className = ''; }, 2600); }
  function sc(status) { return STATUS_CLASS[status] || 'other'; }
  function label(s) { return String(s || '').replace(/being done/gi, 'In progress'); }
  function badge(status) { return '<span class="badge b-' + sc(status) + '">' + esc(label(status)) + '</span>'; }
  function pct(n, total) { return total ? (n / total) * 100 : 0; }

  /* ---------- session ---------- */
  function jwtExp(t) {
    try { var p = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); return JSON.parse(atob(p)).exp * 1000; } catch (e) { return Date.now() + 50 * 60 * 1000; }
  }
  function saveCred(token, exp) { S.cred = { t: token, exp: exp || jwtExp(token) }; try { sessionStorage.setItem(STORE, JSON.stringify(S.cred)); } catch (e) {} }
  function loadCred() { try { var c = JSON.parse(sessionStorage.getItem(STORE)); if (c && c.t && c.exp > Date.now() + 60000) return c; } catch (e) {} return null; }
  function logout(msg) {
    S.cred = null; S.data = null; S.audit = null;
    try { sessionStorage.removeItem(STORE); } catch (e) {}
    try { if (window.google && google.accounts) google.accounts.id.disableAutoSelect(); } catch (e) {}
    renderLogin(msg);
  }

  /* ---------- api ---------- */
  function api(action, data) {
    if (!S.cred || S.cred.exp < Date.now() + 15000) { logout('Your session ended. Please sign in again.'); return Promise.reject(new Error('auth')); }
    return fetch(CFG.APPS_SCRIPT_URL, { method: 'POST', redirect: 'follow', body: JSON.stringify({ token: S.cred.t, action: action, data: data || {} }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && j.error) {
          if (AUTH_ERR.test(j.error)) { logout(j.error); throw new Error('auth'); }
          throw new Error(j.error);
        }
        return j;
      }, function () { throw new Error('Could not reach the server. Check your internet and try again.'); });
  }
  function load(silent) {
    if (!silent) $app.innerHTML = '<div class="loading">Loading…</div>';
    return api('bootstrap').then(function (d) { S.data = d; S.loadedAt = Date.now(); render(); }, function (e) {
      if (e.message === 'auth') return;
      if (silent) { toast(e.message); return; }
      $app.innerHTML = '<div class="login"><div class="login-card"><h1>Could not load</h1><p>' + esc(e.message) + '</p><button class="btn btn-primary" id="retry" type="button">Try again</button> <button class="btn" id="out" type="button">Sign out</button></div></div>';
      document.getElementById('retry').onclick = function () { load(); };
      document.getElementById('out').onclick = function () { logout(); };
    });
  }
  function write(action, data) {
    if (S.busy) return Promise.reject(new Error('busy'));
    S.busy = true;
    return api(action, data).then(function (d) { S.busy = false; S.data = d; S.loadedAt = Date.now(); return d; }, function (e) { S.busy = false; throw e; });
  }

  /* ---------- login ---------- */
  function configured() { return CFG.APPS_SCRIPT_URL && CFG.GOOGLE_CLIENT_ID && !/PASTE_/.test(CFG.APPS_SCRIPT_URL + CFG.GOOGLE_CLIENT_ID); }
  function renderLogin(msg) {
    $app.innerHTML = '<div class="login"><div class="login-card"><img src="logo.png" alt="SPHMMC logo" width="96" height="96">' +
      '<h1>' + esc(CFG.APP_NAME || 'Task Tracker') + '</h1><p>Sign in to see your tasks.</p>' +
      (configured() ? '<form id="lf"><div class="field" style="text-align:left"><label for="lu">Username or email</label><input id="lu" autocomplete="username" required></div><div class="field" style="text-align:left"><label for="lp">Password</label><input id="lp" type="password" autocomplete="current-password" required></div><button class="btn btn-primary" type="submit">Sign in</button></form><p style="margin:14px 0 8px">or</p><div id="gbtn"></div><div class="ilogin" id="ilogin"></div>' : '<div class="setup"><b>Not set up yet.</b> Open <code>config.js</code> and paste your Apps Script URL and Google client ID. See SETUP.md.</div>') +
      (msg ? '<div class="err" role="alert">' + esc(msg) + '</div>' : '') + '</div></div>';
    refreshInstallUi();
    var lf = document.getElementById('lf');
    if (lf) lf.onsubmit = function (e) {
      e.preventDefault(); lf.querySelector('button').disabled = true;
      fetch(CFG.APPS_SCRIPT_URL, { method: 'POST', body: JSON.stringify({ action: 'login', data: { username: document.getElementById('lu').value, password: document.getElementById('lp').value } }) })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (j.error) return renderLogin(j.error); saveCred(j.token, j.expires); load(); }, function () { renderLogin('Could not reach the server. Try again.'); });
    };
    if (configured()) withGoogle(function () {
      google.accounts.id.initialize({ client_id: CFG.GOOGLE_CLIENT_ID, callback: onCredential, auto_select: false });
      google.accounts.id.renderButton(document.getElementById('gbtn'), { theme: 'filled_blue', size: 'large', shape: 'pill', text: 'signin_with' });
    });
  }
  function withGoogle(cb) {
    if (window.google && google.accounts && google.accounts.id) return cb();
    var s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.defer = true;
    s.onload = cb;
    s.onerror = function () { var g = document.getElementById('gbtn'); if (g) g.innerHTML = '<div class="err">Could not load Google sign-in. Check your internet.</div>'; };
    document.head.appendChild(s);
  }
  function onCredential(resp) { if (resp && resp.credential) { saveCred(resp.credential); load(); } }

  /* ---------- shell ---------- */
  function navItems() {
    var r = S.data.user.role, items = [['dashboard', 'Dashboard'], ['my', 'My tasks'], ['approvals', 'Approvals']];
    if (r === 'Superadmin') items.push(['team', 'All tasks'], ['users', 'Users'], ['settings', 'Settings'], ['activity', 'Activity']);
    else if (r === 'Department Lead') items.push(['team', 'Department tasks']);
    return items;
  }
  function routeFromHash() {
    var h = (location.hash || '').replace(/^#\/?/, '');
    return h || 'dashboard';
  }
  function render() {
    if (!S.data) return;
    var items = navItems();
    var ids = items.map(function (i) { return i[0]; });
    if (ids.indexOf(S.route) === -1) S.route = 'dashboard';
    var u = S.data.user;
    $app.innerHTML =
      '<header class="top"><div class="top-in"><div class="logo"><i><img src="logo.png" alt="" width="26" height="26"></i><span>' + esc(CFG.APP_NAME || 'Task Tracker') + '</span></div>' +
      '<button class="btn btn-ghost btn-sm bell" id="bell" type="button" aria-label="Notifications: ' + notes().count + '"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"/></svg>' + (notes().count ? '<b>' + notes().count + '</b>' : '') + '</button>' +
      '<details class="menu"><summary aria-label="Account menu">' + esc((u.name || '?').charAt(0).toUpperCase()) + '</summary><div><p><b>' + esc(u.name) + '</b><br><small>' + esc(u.roleName || u.role) + (u.department ? ', ' + esc(u.department) : '') + '</small></p><button class="btn btn-sm" id="pw" type="button">Password</button><button class="btn btn-sm" id="refresh" type="button">Refresh</button><button class="btn btn-sm" id="signout" type="button">Sign out</button></div></details></div>' +
      '<nav class="nav" aria-label="Main"><div class="nav-in">' + items.map(function (i) { return '<a href="#/' + i[0] + '"' + (i[0] === S.route ? ' aria-current="page"' : '') + '>' + esc(i[1]) + '</a>'; }).join('') + '</div></nav></header>' +
      '<div id="ibar" class="install-bar hidden"></div><main id="view"></main>';
    refreshInstallUi();
    document.getElementById('bell').onclick = showNotes;
    document.getElementById('signout').onclick = function () { logout(); };
    document.getElementById('pw').onclick = function () {
      var f = function (id, text, type) { return '<div class="field"><label for="' + id + '">' + text + '</label><input id="' + id + '" type="' + type + '"></div>'; };
      openDlg('<h2 id="dlg-title">Set your password</h2>' + f('pu', 'Username', 'text') + f('pc', 'Current password (if you signed in with one)', 'password') + f('pn', 'New password (8 or more characters)', 'password') + '<div class="dlg-err" id="derr" role="alert"></div><div class="dlg-act"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Save password</button></div>',
        function () { var g = function (id) { return document.getElementById(id).value; }; return write('setPassword', { username: g('pu'), current: g('pc'), password: g('pn') }).then(function () { setTimeout(function () { logout('Password saved. Sign in again.'); }); }); });
    };
    document.getElementById('refresh').onclick = function () { load(true).then(function () { toast('Updated'); }); };
    var v = document.getElementById('view');
    if (S.route === 'dashboard') viewDashboard(v);
    else if (S.route === 'my') viewTasks(v, 'my');
    else if (S.route === 'team') viewTasks(v, 'team');
    else if (S.route === 'approvals') viewTasks(v, 'approvals');
    else if (S.route === 'users') viewUsers(v);
    else if (S.route === 'settings') viewSettings(v);
    else if (S.route === 'activity') viewActivity(v);
  }

  /* ---------- notifications ---------- */
  function toApprove(t) { return t.approval === 'Pending' && canManage(t); }
  function notes() {
    var u = S.data.user, all = S.data.tasks;
    var mine = all.filter(function (t) { return isMe(t) && t.approval === 'Approved' && t.status === 'Being Done'; });
    var late = mine.filter(function (t) { return t.dueDate && t.dueDate < todayIso(); });
    var rows = [
      [all.filter(toApprove).length, 'waiting for your approval', 'approvals'],
      [late.length, 'overdue', 'my'],
      [mine.length - late.length, 'assigned to you, in progress', 'my'],
      [all.filter(function (t) { return t.createdBy === u.email && t.approval === 'Pending' && !canManage(t); }).length, 'of your requests not yet approved', 'approvals'],
      [all.filter(function (t) { return t.createdBy === u.email && t.approval === 'Rejected'; }).length, 'of your requests rejected', 'approvals']
    ].filter(function (r) { return r[0]; });
    return { rows: rows, count: rows.reduce(function (n, r) { return n + r[0]; }, 0) };
  }
  function showNotes() {
    var rows = notes().rows;
    openDlg('<h2 id="dlg-title">Notifications</h2>' + (rows.length ? rows.map(function (r) { return '<button class="btn note" type="button" data-go="' + r[2] + '">' + r[0] + ' ' + r[1] + '</button>'; }).join('') : '<p class="empty">Nothing needs your attention.</p>') + '<div class="dlg-act"><button class="btn" type="button" data-close>Close</button></div>');
    Array.prototype.forEach.call($dlg.querySelectorAll('[data-go]'), function (b) { b.onclick = function () { $dlg.close(); location.hash = '#/' + b.getAttribute('data-go'); }; });
  }

  /* ---------- dashboard ---------- */
  function barRow(o, sub) {
    var t = o.total;
    var seg = t ? '<span class="c-doing" style="width:' + pct(o.being, t) + '%"></span><span class="c-done" style="width:' + pct(o.done, t) + '%"></span><span class="c-fail" style="width:' + pct(o.failed, t) + '%"></span>' : '';
    return '<div class="row-bar"><div class="row-top"><span>' + esc(o.name) + (sub ? ' <small>· ' + esc(sub) + '</small>' : '') + '</span><small>' + t + ' task' + (t === 1 ? '' : 's') + '</small></div>' +
      '<div class="bar" role="img" aria-label="' + esc(o.name) + ': ' + o.being + ' in progress, ' + o.done + ' done, ' + o.failed + ' failed">' + seg + '</div>' +
      '<div class="nums"><span><i class="dot c-doing"></i>In progress <b>' + o.being + '</b></span><span><i class="dot c-done"></i>Done <b>' + o.done + '</b></span><span><i class="dot c-fail"></i>Failed <b>' + o.failed + '</b></span><span>Success rate <b>' + (o.rate === null ? '–' : o.rate + '%') + '</b></span></div></div>';
  }
  function viewDashboard(v) {
    var d = S.data.dashboard, o = d.overall;
    var legend = '<div class="legend"><span><i class="c-doing"></i>In progress</span><span><i class="c-done"></i>Done</span><span><i class="c-fail"></i>Failed</span></div>';
    v.innerHTML = '<div class="page-h"><h1>Dashboard</h1></div><p class="sub">' + o.total + ' task' + (o.total === 1 ? '' : 's') + ' in total. Success rate = Done ÷ (Done + Failed).</p>' +
      '<div class="kpis"><div class="kpi doing"><b>' + o.being + '</b><span>In progress</span></div><div class="kpi done"><b>' + o.done + '</b><span>Done</span></div><div class="kpi fail"><b>' + o.failed + '</b><span>Failed</span></div><div class="kpi rate"><b>' + (o.rate === null ? '–' : o.rate + '%') + '</b><span>Success rate</span></div></div>' +
      '<div class="two"><section class="card" aria-labelledby="h-dep"><h2 id="h-dep">By department</h2>' + legend +
      (d.byDepartment.length ? d.byDepartment.map(function (x) { return barRow(x); }).join('') : '<p class="empty">No departments yet.</p>') + '</section>' +
      '<section class="card" aria-labelledby="h-per"><h2 id="h-per">By person</h2>' + legend +
      (d.byPerson.length ? d.byPerson.map(function (x) { return barRow(x, x.department); }).join('') : '<p class="empty">No tasks assigned yet.</p>') + '</section></div>';
  }

  /* ---------- tasks ---------- */
  function isMe(t) { return t.assignedTo === S.data.user.email; }
  function canManage(t) { var u = S.data.user; return u.role === 'Superadmin' || (u.role === 'Department Lead' && u.department === t.department); }
  function canUpdate(t) { return canManage(t) || isMe(t); }
  function personName(email) { return !email ? 'Unassigned' : (S.data.names[email] || email); }
  function statusRank(s) { return s === 'Being Done' ? 0 : s === 'Failed' ? 1 : 2; }
  function sortTasks(a, b) {
    return statusRank(a.status) - statusRank(b.status) || (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || a.id.localeCompare(b.id);
  }
  function viewTasks(v, mode) {
    var u = S.data.user, all = S.data.tasks.slice();
    var list = mode === 'my' ? all.filter(function (t) { return isMe(t) || t.createdBy === u.email; }) : all;
    var f = S.f, appr = mode === 'approvals';
    if (appr) { f = {}; list = all.filter(function (t) { return t.approval !== 'Approved' && (toApprove(t) || t.createdBy === u.email); }); }
    else list = list.filter(function (t) { return t.approval === 'Approved'; });
    if (f.q) { var q = f.q.toLowerCase(); list = list.filter(function (t) { return (t.title + ' ' + t.id + ' ' + personName(t.assignedTo)).toLowerCase().indexOf(q) !== -1; }); }
    if (f.status) list = list.filter(function (t) { return t.status === f.status; });
    if (mode === 'team') {
      if (f.dept) list = list.filter(function (t) { return t.department === f.dept; });
      if (f.person) list = list.filter(function (t) { return t.assignedTo === f.person; });
    }
    list.sort(sortTasks);
    var canAdd = !appr;
    var people = {}; all.forEach(function (t) { if (t.assignedTo) people[t.assignedTo] = 1; });
    var title = appr ? 'Approvals' : mode === 'my' ? 'My tasks' : (u.role === 'Superadmin' ? 'All tasks' : 'Department tasks');
    v.innerHTML = '<div class="page-h"><h1>' + title + '</h1>' + (canAdd ? '<button class="btn btn-primary" id="add" type="button">+ New task</button>' : '') + '</div>' +
      '<div class="filters' + (appr ? ' hidden' : '') + '"><div class="full"><label class="lbl" for="fq">Search</label><input id="fq" type="search" placeholder="Title, ID or person" value="' + esc(f.q) + '"></div>' +
      '<div><label class="lbl" for="fs">Status</label><select id="fs">' + opt('', 'All', !f.status) + S.data.settings.statuses.map(function (s) { return opt(s, label(s), f.status === s); }).join('') + '</select></div>' +
      (mode === 'team' ? '<div><label class="lbl" for="fd">Department</label><select id="fd">' + opt('', 'All', !f.dept) + S.data.settings.departments.map(function (s) { return opt(s, s, f.dept === s); }).join('') + '</select></div>' +
        '<div><label class="lbl" for="fp">Person</label><select id="fp">' + opt('', 'All', !f.person) + Object.keys(people).sort().map(function (e) { return opt(e, personName(e), f.person === e); }).join('') + '</select></div>' : '') + '</div>' +
      '<p class="sub">' + list.length + ' task' + (list.length === 1 ? '' : 's') + '</p>' +
      '<div class="tasks" id="tasklist">' + (appr ? group('Waiting for your approval', list.filter(toApprove)) + group('Your requests', list.filter(function (t) { return !toApprove(t); })) : list.length ? list.map(taskCard).join('') : '<div class="card empty">' + (mode === 'my' ? 'Nothing assigned to you yet.' : 'No tasks match.') + '</div>') + '</div>';
    var fq = document.getElementById('fq');
    fq.oninput = function () { S.f.q = fq.value; var pos = fq.selectionStart; viewTasks(v, mode); var n = document.getElementById('fq'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) {} };
    document.getElementById('fs').onchange = function (e) { S.f.status = e.target.value; viewTasks(v, mode); };
    if (mode === 'team') {
      document.getElementById('fd').onchange = function (e) { S.f.dept = e.target.value; viewTasks(v, mode); };
      document.getElementById('fp').onchange = function (e) { S.f.person = e.target.value; viewTasks(v, mode); };
    }
    if (canAdd) document.getElementById('add').onclick = function () { taskForm(null); };
    var tl = document.getElementById('tasklist');
    tl.onchange = function (e) { var sel = e.target.closest('select[data-status]'); if (sel) changeStatus(sel.getAttribute('data-status'), sel.value, sel); };
    tl.onclick = function (e) {
      var b = e.target.closest('button[data-act]'); if (!b) return;
      var t = S.data.tasks.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0]; if (!t) return;
      var act = b.getAttribute('data-act');
      if (act === 'ok' || act === 'no') { write('approveTask', { id: t.id, approve: act === 'ok' }).then(function () { toast(act === 'ok' ? 'Task approved' : 'Task rejected'); render(); }, function (er) { if (er.message !== 'auth') toast(er.message); }); return; }
      if (act === 'edit') taskForm(t); else if (b.getAttribute('data-act') === 'del') confirmDlg('Delete task ' + t.id + '?', '"' + t.title + '" will be removed for everyone. This cannot be undone.', 'Delete', function () { return write('deleteTask', { id: t.id }).then(function () { toast('Task deleted'); render(); }); });
    };
  }
  function group(title, items) { return '<h2 class="grp">' + title + ' (' + items.length + ')</h2>' + (items.length ? items.map(taskCard).join('') : '<div class="card empty">None.</div>'); }
  function taskCard(t) {
    var overdue = t.dueDate && t.status === 'Being Done' && t.dueDate < todayIso();
    var sel = canUpdate(t) && t.approval === 'Approved' ? '<label class="hint" for="st-' + esc(t.id) + '" style="position:absolute;left:-9999px">Status of ' + esc(t.title) + '</label><select id="st-' + esc(t.id) + '" data-status="' + esc(t.id) + '">' + S.data.settings.statuses.map(function (s) { return opt(s, label(s), t.status === s); }).join('') + '</select>' : '';
    return '<article class="task s-' + sc(t.status) + '"><div class="task-h"><div><span class="tid">' + esc(t.id) + '</span><h3>' + esc(t.title) + '</h3></div><div>' + badge(t.status) + '</div></div>' +
      '<div class="meta"><span>' + esc(t.department) + '</span><span>Assigned: <b>' + esc(personName(t.assignedTo)) + '</b></span>' +
      '<span class="badge b-pri-' + esc(t.priority) + '">' + esc(t.priority) + '</span>' +
      (t.dueDate ? '<span class="' + (overdue ? 'overdue' : '') + '">Due ' + esc(fmtDate(t.dueDate)) + (overdue ? ' (overdue)' : '') + '</span>' : '') +
      (t.startDate ? '<span>Start ' + esc(fmtDate(t.startDate)) + '</span>' : '') + '</div>' +
      (t.status === 'Failed' && t.failureReason ? '<div class="reason"><b>Why it failed:</b> ' + esc(t.failureReason) + '</div>' : '') +
      '<div class="task-act">' + sel + (t.approval === 'Pending' ? '<b class="hint">Waiting for approval</b>' + (canManage(t) ? '<button class="btn btn-sm btn-primary" type="button" data-act="ok" data-id="' + esc(t.id) + '">Approve</button><button class="btn btn-sm btn-danger" type="button" data-act="no" data-id="' + esc(t.id) + '">Reject</button>' : '') : t.approval === 'Rejected' ? '<b class="overdue">Rejected</b>' : '') + (canManage(t) ? '<button class="btn btn-sm" type="button" data-act="edit" data-id="' + esc(t.id) + '">Edit</button>' : '') +
      (S.data.user.role === 'Superadmin' ? '<button class="btn btn-sm btn-danger" type="button" data-act="del" data-id="' + esc(t.id) + '">Delete</button>' : '') +
      '<span class="hint" style="margin-left:auto">Updated ' + esc(fmtTime(t.updatedAt)) + '</span></div></article>';
  }
  function changeStatus(id, status, selEl) {
    var t = S.data.tasks.filter(function (x) { return x.id === id; })[0]; if (!t || t.status === status) return;
    function done() { toast('Status updated'); render(); }
    if (status === 'Failed') {
      openDlg('<h2 id="dlg-title">Why did it fail?</h2><div class="field"><label for="fr">Short reason</label><textarea id="fr" maxlength="500" required></textarea></div><div class="dlg-err" id="derr" role="alert"></div><div class="dlg-act"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">Mark as failed</button></div>',
        function () { return write('updateStatus', { id: id, status: 'Failed', failureReason: document.getElementById('fr').value }).then(done); }, function () { render(); });
    } else {
      write('updateStatus', { id: id, status: status }).then(done, function (e) { if (e.message !== 'auth') { toast(e.message); render(); } });
    }
  }
  function taskForm(t) {
    var u = S.data.user, st = S.data.settings, isNew = !t;
    t = t || { title: '', department: u.department || '', assignedTo: '', status: 'Being Done', priority: st.priorities[0], startDate: todayIso(), dueDate: '', failureReason: '' };
    var deps = isNew || u.role === 'Superadmin' ? st.departments : st.departments.filter(function (d) { return d === u.department; });
    var people = S.data.directory;
    openDlg('<h2 id="dlg-title">' + (isNew ? 'New task' : 'Edit ' + esc(t.id)) + '</h2><div class="form-grid">' +
      '<div class="field span2"><label for="tf-title">Title</label><input id="tf-title" maxlength="200" required value="' + esc(t.title) + '"></div>' +
      '<div class="field"><label for="tf-dep">Department</label><select id="tf-dep" required>' + opt('', 'Choose…', !t.department) + deps.map(function (d) { return opt(d, d, d === t.department); }).join('') + '</select></div>' +
      '<div class="field"><label for="tf-who">Assigned to</label><select id="tf-who">' + opt('', 'Unassigned', !t.assignedTo) + people.map(function (p) { return opt(p.email, p.name + (p.department ? ' (' + p.department + ')' : ''), p.email === t.assignedTo); }).join('') + '</select></div>' +
      '<div class="field' + (u.role === 'Staff' ? ' hidden' : '') + '"><label for="tf-st">Status</label><select id="tf-st">' + st.statuses.map(function (s) { return opt(s, label(s), s === t.status); }).join('') + '</select></div>' +
      '<div class="field"><label for="tf-pri">Priority</label><select id="tf-pri">' + st.priorities.map(function (s) { return opt(s, s, s === t.priority); }).join('') + '</select></div>' +
      '<div class="field"><label for="tf-s">Start date</label><input id="tf-s" type="date" value="' + esc(t.startDate) + '"></div>' +
      '<div class="field"><label for="tf-d">Due date</label><input id="tf-d" type="date" value="' + esc(t.dueDate) + '"></div>' +
      '<div class="field span2' + (t.status === 'Failed' ? '' : ' hidden') + '" id="tf-rw"><label for="tf-r">Why it failed</label><textarea id="tf-r" maxlength="500">' + esc(t.failureReason) + '</textarea></div></div>' +
      '<div class="dlg-err" id="derr" role="alert"></div><div class="dlg-act"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">' + (isNew ? 'Create task' : 'Save changes') + '</button></div>',
      function () {
        var g = function (id) { return document.getElementById(id).value; };
        return write('saveTask', { id: isNew ? '' : t.id, title: g('tf-title'), department: g('tf-dep'), assignedTo: g('tf-who'), status: g('tf-st'), priority: g('tf-pri'), startDate: g('tf-s'), dueDate: g('tf-d'), failureReason: g('tf-r') })
          .then(function () { toast(isNew ? (u.role === 'Staff' ? 'Sent for approval' : 'Task created') : 'Task saved'); render(); });
      });
    document.getElementById('tf-st').onchange = function (e) { document.getElementById('tf-rw').classList.toggle('hidden', e.target.value !== 'Failed'); };
  }

  /* ---------- users ---------- */
  function viewUsers(v) {
    var users = S.data.users;
    v.innerHTML = '<div class="page-h"><h1>Users</h1><button class="btn btn-primary" id="add" type="button">+ Add user</button></div>' +
      '<p class="sub">Only people listed here can sign in. Roles: <b>Superadmin</b> manages everything, <b>Department Lead</b> manages their department’s tasks, <b>Staff</b> updates their own tasks.</p>' +
      '<div class="card"><div class="tbl-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Department</th><th>Role</th><th>Active</th><th></th></tr></thead><tbody>' +
      users.map(function (u) { return '<tr><td><b>' + esc(u.name) + '</b></td><td>' + esc(u.email) + '</td><td>' + esc(u.department || '–') + '</td><td>' + esc(u.roleName) + '</td><td>' + (u.active === 'Yes' ? 'Yes' : '<span class="overdue">No</span>') + '</td><td style="white-space:nowrap"><button class="btn btn-sm" type="button" data-act="edit" data-id="' + esc(u.id) + '">Edit</button> <button class="btn btn-sm btn-danger" type="button" data-act="del" data-id="' + esc(u.id) + '">Delete</button></td></tr>'; }).join('') +
      '</tbody></table></div></div>';
    document.getElementById('add').onclick = function () { userForm(null); };
    v.onclick = function (e) {
      var b = e.target.closest('button[data-act]'); if (!b) return;
      var u = users.filter(function (x) { return x.id === b.getAttribute('data-id'); })[0]; if (!u) return;
      if (b.getAttribute('data-act') === 'edit') userForm(u);
      else confirmDlg('Delete ' + u.name + '?', 'They will no longer be able to sign in. Their tasks stay in the list. To keep a record, untick Active instead.', 'Delete user', function () { return write('deleteUser', { id: u.id }).then(function () { toast('User deleted'); render(); }); });
    };
  }
  function userForm(u) {
    var isNew = !u, st = S.data.settings;
    u = u || { name: '', email: '', department: '', role: 'Staff', active: 'Yes' };
    openDlg('<h2 id="dlg-title">' + (isNew ? 'Add user' : 'Edit user') + '</h2><div class="form-grid">' +
      '<div class="field"><label for="uf-n">Full name</label><input id="uf-n" maxlength="100" required value="' + esc(u.name) + '"></div>' +
      '<div class="field"><label for="uf-e">Email</label><input id="uf-e" type="email" maxlength="254" required value="' + esc(u.email) + '"></div>' +
      '<div class="field"><label for="uf-r">Role</label><select id="uf-r">' + Object.keys(st.roles).map(function (r) { return opt(r, r, r === (u.roleName || u.role)); }).join('') + '</select></div>' +
      '<div class="field"><label for="uf-d">Department</label><select id="uf-d">' + opt('', '(none)', !u.department) + st.departments.map(function (d) { return opt(d, d, d === u.department); }).join('') + '</select></div>' +
      '<div class="field"><label for="uf-u">Username (to change or add)</label><input id="uf-u" autocomplete="off"></div><div class="field"><label for="uf-p">Temporary password</label><input id="uf-p" type="password" autocomplete="new-password"></div>' +
      '<div class="field span2"><label for="uf-a">Active</label><select id="uf-a">' + opt('Yes', 'Yes, can sign in', u.active === 'Yes') + opt('No', 'No, blocked', u.active === 'No') + '</select></div></div>' +
      '<div class="dlg-err" id="derr" role="alert"></div><div class="dlg-act"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit">' + (isNew ? 'Add user' : 'Save changes') + '</button></div>',
      function () {
        var g = function (id) { return document.getElementById(id).value; };
        return write('saveUser', { id: isNew ? '' : u.id, name: g('uf-n'), email: g('uf-e'), role: g('uf-r'), department: g('uf-d'), active: g('uf-a'), username: g('uf-u'), password: g('uf-p') }).then(function () { toast(isNew ? 'User added' : 'User saved'); render(); });
      });
  }

  /* ---------- settings ---------- */
  function viewSettings(v) {
    var st = S.data.settings;
    v.innerHTML = '<div class="page-h"><h1>Settings</h1></div>' +
      '<form class="card" id="sform"><h2>Departments</h2><div class="field"><label for="sd" class="hint">One per line. Renaming a department does not rename it on existing tasks or users.</label><textarea id="sd" rows="6">' + esc(st.departments.join('\n')) + '</textarea></div>' +
      '<h2>Priorities</h2><div class="field"><label for="sp" class="hint">One per line, from lowest to highest.</label><textarea id="sp" rows="4">' + esc(st.priorities.join('\n')) + '</textarea></div>' +
      '<h2>Extra roles</h2><div class="field"><label for="sr" class="hint">One per line as Name = level. Levels: Superadmin, Department Lead, Staff.</label><textarea id="sr" rows="4">' + esc(Object.keys(st.roles).filter(function (n) { return st.roles[n] !== n; }).map(function (n) { return n + ' = ' + st.roles[n]; }).join('\n')) + '</textarea></div>' +
      '<h2>Task statuses</h2><p class="hint">Fixed so the dashboard stays accurate:</p><p>' + st.statuses.map(badge).join(' ') + '</p>' +
      '<div class="dlg-err" id="serr" role="alert"></div><button class="btn btn-primary" type="submit">Save settings</button></form>';
    document.getElementById('sform').onsubmit = function (e) {
      e.preventDefault();
      var lines = function (id) { return document.getElementById(id).value.split('\n'); };
      write('saveSettings', { departments: lines('sd'), priorities: lines('sp'), roles: lines('sr') }).then(function () { toast('Settings saved'); render(); }, function (err) { if (err.message !== 'auth') document.getElementById('serr').textContent = err.message; });
    };
  }

  /* ---------- activity ---------- */
  function viewActivity(v) {
    v.innerHTML = '<div class="page-h"><h1>Activity</h1></div><p class="sub">Latest 300 changes: who did what, and when.</p><div class="card"><div class="loading">Loading…</div></div>';
    api('getAudit').then(function (r) {
      var rows = r.audit;
      v.querySelector('.card').innerHTML = rows.length ? '<div class="tbl-wrap"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Task</th><th>Details</th></tr></thead><tbody>' +
        rows.map(function (a) { return '<tr><td style="white-space:nowrap">' + esc(fmtTime(a.time)) + '</td><td>' + esc(a.user) + '</td><td>' + esc(a.action) + '</td><td>' + esc(a.taskId) + '</td><td>' + esc(label(a.details)) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="empty">Nothing yet.</p>';
    }, function (e) { if (e.message !== 'auth') v.querySelector('.card').innerHTML = '<p class="empty">' + esc(e.message) + '</p>'; });
  }

  /* ---------- dialogs ---------- */
  function openDlg(inner, onSubmit, onCancel) {
    $dlg.innerHTML = '<form class="dlg" method="dialog" novalidate>' + inner + '</form>';
    var form = $dlg.firstChild;
    var submitted = false;
    $dlg.onclose = function () { if (!submitted && onCancel) onCancel(); };
    form.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) { e.preventDefault(); $dlg.close(); } });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = document.getElementById('derr'); if (err) err.textContent = '';
      var all = form.querySelectorAll('[required]');
      for (var i = 0; i < all.length; i++) { if (!String(all[i].value).trim()) { if (err) err.textContent = 'Please fill in all required fields.'; all[i].focus(); return; } }
      var btn = form.querySelector('[type="submit"]'); btn.disabled = true;
      Promise.resolve().then(onSubmit).then(function () { submitted = true; $dlg.close(); }, function (er) { btn.disabled = false; if (er.message !== 'auth' && err) err.textContent = er.message; });
    });
    if (!$dlg.open) $dlg.showModal();
    var first = form.querySelector('input,select,textarea'); if (first) first.focus();
  }
  function confirmDlg(title, text, okLabel, onOk) {
    openDlg('<h2 id="dlg-title">' + esc(title) + '</h2><p>' + esc(text) + '</p><div class="dlg-err" id="derr" role="alert"></div><div class="dlg-act"><button class="btn" type="button" data-close>Cancel</button><button class="btn btn-danger" type="submit">' + esc(okLabel) + '</button></div>', onOk);
  }

  /* ---------- boot ---------- */
  window.addEventListener('hashchange', function () { S.route = routeFromHash(); if (S.data) render(); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && S.data && Date.now() - S.loadedAt > 60000 && !$dlg.open) load(true); });
  setInterval(function () { var a = document.activeElement; if (!document.hidden && S.data && !$dlg.open && !document.querySelector('.menu[open]') && !(a && /INPUT|SELECT|TEXTAREA/.test(a.tagName))) load(true); }, 120000);
  S.route = routeFromHash();
  S.cred = loadCred();
  if (S.cred && configured()) load(); else renderLogin();
})();
