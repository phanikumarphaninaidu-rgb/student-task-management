/* Smart Student Task Manager - Main Frontend Application */
(function () {
  'use strict';

  const {
    localDateOffset,
    localToday,
    daysBetween,
    parseTopicsFromSyllabus,
  } = window.AILocal;

  const $ = sel => document.querySelector(sel);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  const PAGES = [
    ['dashboard', 'Dashboard', 'speedometer2'],
    ['assignments', 'My Assignments', 'journal-check'],
    ['exams', 'Examination Schedule', 'calendar-event'],
    ['planner', 'AI Study Planner', 'stars'],
    ['assistant', 'AI Study Assistant', 'cpu'],
    ['tasks', 'Daily Tasks', 'list-check'],
    ['calendar', 'Academic Calendar', 'calendar3'],
    ['notifications', 'Notifications', 'bell'],
    ['reports', 'Progress Reports', 'graph-up'],
    ['profile', 'My Profile', 'person-circle'],
    ['logout', 'Logout', 'box-arrow-left'],
  ];

  const COLORS = ['#0f766e', '#b45309', '#2f855a', '#a16207', '#b91c1c'];

  let charts = [];
  let regMode = false;
  let currentPage = 'dashboard';
  let plannerTopics = [];
  let editingPlanId = null;
  let calDate = new Date();
  let assignFilters = { q: '', pri: '', status: '', sort: 'due_date' };
  let lastNotifKey = '';
  let askedBrowserNotif = false;

  // Store cached objects by id to avoid fragile inline JSON serialization
  const cache = {
    assignments: new Map(),
    exams: new Map(),
    tasks: new Map(),
    sessions: new Map(),
    plans: new Map(),
    events: new Map(),
  };

  function toast(msg, ok = true) {
    const el = document.createElement('div');
    el.className = `alert alert-${ok ? 'success' : 'danger'} position-fixed bottom-0 end-0 m-3 shadow`;
    el.style.zIndex = 2000;
    el.textContent = msg;
    document.body.append(el);
    setTimeout(() => el.remove(), 2800);
  }

  function safeAction(fn) {
    return async (...args) => {
      try {
        await fn(...args);
      } catch (err) {
        toast(err.message || 'Operation failed', false);
      }
    };
  }

  function addChart(canvasId, cfg) {
    const ctx = document.getElementById(canvasId);
    if (ctx) charts.push(new Chart(ctx, cfg));
  }

  function deadlineBadge(dueDate, done) {
    if (done) return '<span class="badge bg-success">Completed</span>';
    const d = daysBetween(dueDate);
    if (isNaN(d)) return '';
    if (d < 0) return `<span class="badge bg-danger">Overdue ${-d}d</span>`;
    if (d === 0) return '<span class="badge bg-warning text-dark">Due today</span>';
    if (d <= 3) return `<span class="badge bg-warning text-dark">${d}d left</span>`;
    return `<span class="badge bg-info">${d}d left</span>`;
  }

  function showModal(title, html) {
    $('#mt').textContent = title;
    $('#mb').innerHTML = html;
    bootstrap.Modal.getOrCreateInstance($('#modal')).show();
  }

  function hideModal() {
    const inst = bootstrap.Modal.getInstance($('#modal'));
    if (inst) inst.hide();
  }

  const fv = id => (document.getElementById(id)?.value ?? '');
  const field = (id, label, type = 'text', val = '', extra = '') =>
    `<label class="form-label small mb-1 mt-2" for="${id}">${label}</label>` +
    `<input id="${id}" type="${type}" class="form-control" value="${esc(val)}" ${extra}>`;
  const selectField = (id, label, opts, val) =>
    `<label class="form-label small mb-1 mt-2" for="${id}">${label}</label>` +
    `<select id="${id}" class="form-select">${opts.map(o => `<option value="${esc(o)}" ${o === val ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;

  /* ---------- Auth & Startup ---------- */
  function toggleRegMode() {
    regMode = !regMode;
    $('#regF').classList.toggle('d-none', !regMode);
    $('#authHeading').textContent = regMode ? 'Create student account' : 'Welcome back';
    $('#authSub').textContent = regMode
      ? 'Register with your B.Tech details. Your academic data stays private.'
      : 'Sign in to continue to your academic dashboard.';
    $('#authBtn').textContent = regMode ? 'Create Account' : 'Login';
    $('#toggleAuthLink').textContent = regMode ? 'Already registered? Sign in' : 'Need an account? Register';
    $('#authErr').classList.add('d-none');
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    $('#authErr').classList.add('d-none');
    try {
      const email = fv('aemail').trim();
      const password = fv('apass');
      if (regMode) {
        await window.API.request('register', 'POST', {
          name: fv('rname').trim(),
          reg_no: fv('rreg').trim(),
          section: fv('rsec').trim(),
          branch: fv('rbranch').trim() || 'CSE - Data Science',
          college: fv('rcollege').trim(),
          email,
          password,
        });
        toggleRegMode();
        $('#aemail').value = email;
        $('#apass').value = '';
        toast('Registration successful! Please sign in.');
        return;
      }
      const res = await window.API.request('login', 'POST', { email, password });
      window.API.setToken(res.token);
      await startWorkspace();
    } catch (err) {
      $('#authErr').textContent = err.message;
      $('#authErr').classList.remove('d-none');
    }
  }

  function logout() {
    window.API.setToken('');
    $('#app').classList.add('d-none');
    $('#auth').classList.remove('d-none');
  }

  window.onSessionExpired = logout;

  function renderSidebar() {
    $('#menu').innerHTML = PAGES.map(([id, label, icon]) => {
      const badgeHtml = id === 'notifications' ? '<span id="notifBadge" class="badge rounded-pill bg-danger d-none">0</span>' : '';
      return `<a data-p="${id}"><span><i class="bi bi-${icon}"></i>${label}</span>${badgeHtml}</a>`;
    }).join('');
    document.querySelectorAll('#menu a').forEach(a => {
      a.addEventListener('click', () => go(a.dataset.p));
    });
  }

  async function startWorkspace() {
    $('#auth').classList.add('d-none');
    $('#app').classList.remove('d-none');
    renderSidebar();
    const info = window.API.getBackendInfo();
    $('#modeBadge').innerHTML = info.online
      ? `<span class="badge text-bg-success"><i class="bi bi-hdd-network"></i> Flask + ${esc(info.db_type.toUpperCase())}</span>`
      : `<span class="badge text-bg-warning text-dark"><i class="bi bi-laptop"></i> Offline Mode</span>`;
    try {
      const me = await window.API.request('profile');
      $('#sideUser').innerHTML = `<div class="text-white fw-medium text-truncate">${esc(me.name)}</div><div class="text-truncate">${esc(me.reg_no || me.email)}</div>`;
    } catch (_) {}
    await go('dashboard');
    await pollNotifications();
  }

  async function go(page) {
    if (page === 'logout') return logout();
    currentPage = page;
    $('#side').classList.remove('open');
    charts.forEach(c => c.destroy());
    charts = [];
    document.querySelectorAll('#menu a').forEach(a => a.classList.toggle('active', a.dataset.p === page));
    const meta = PAGES.find(x => x[0] === page);
    $('#title').textContent = meta ? meta[1] : '';
    try {
      await Pages[page]();
    } catch (err) {
      $('#view').innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
    }
  }

  async function pollNotifications() {
    try {
      const list = await window.API.request('notifications');
      const badgeEl = $('#notifBadge');
      if (badgeEl) {
        badgeEl.textContent = String(list.length);
        badgeEl.classList.toggle('d-none', list.length === 0);
      }
      const key = list.map(x => x.message).join('|');
      if ('Notification' in window && Notification.permission === 'granted' && key && key !== lastNotifKey) {
        list.filter(x => x.level !== 'info').slice(0, 2).forEach(x => {
          new Notification('SmartTask Academic Alert', { body: x.message });
        });
      }
      lastNotifKey = key;
    } catch (_) {}
  }

  /* ---------- Pages ---------- */
  const Pages = {};

  // 1. Dashboard
  Pages.dashboard = async () => {
    const [s, me] = await Promise.all([
      window.API.request('stats'),
      window.API.request('profile'),
    ]);

    const statCard = (label, val, icon, sub = '') =>
      `<div class="col-6 col-md-4 col-xl-3"><div class="cardx h-100">
        <div class="d-flex justify-content-between align-items-center">
          <span class="small text-secondary">${label}</span>
          <i class="bi bi-${icon} text-info"></i>
        </div>
        <div class="stat mt-1">${val}</div>
        ${sub ? `<div class="small text-secondary mt-1">${sub}</div>` : ''}
      </div></div>`;

    $('#view').innerHTML = `
      <div class="cardx mb-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
        <div>
          <h3 class="grad fw-bold mb-1">Welcome back, ${esc(me.name)}</h3>
          <div class="small text-secondary">
            ${new Date().toDateString()} · ${esc(me.branch || 'B.Tech')} ${me.section ? '· Sec ' + esc(me.section) : ''}
            ${me.is_demo ? ' · <span class="badge text-bg-secondary">Demo Workspace</span>' : ''}
          </div>
        </div>
        <div class="d-flex gap-2">
          <button class="btn btn-sm btn-outline-info" id="dashPlanBtn"><i class="bi bi-stars"></i> AI Planner</button>
          <button class="btn btn-sm btn-acc" id="dashAssignBtn"><i class="bi bi-plus-lg"></i> Add Assignment</button>
        </div>
      </div>

      <div class="row g-3 mb-3">
        ${statCard('Total Assignments', s.total_assignments, 'journal-text', `${s.overdue_assignments} overdue`)}
        ${statCard('Pending / Active', s.pending, 'hourglass-split', `${s.pending_tasks} tasks left`)}
        ${statCard('Completed', s.completed, 'check-circle', `${s.assignment_completion_pct}% assignments`)}
        ${statCard('Upcoming Exams', s.upcoming_exams, 'calendar-event', s.next_exam ? `${esc(s.next_exam.subject)} in ${s.next_exam.days_left}d` : 'None scheduled')}
        ${statCard("Today's Study Hours", `${s.study_hours_today}h`, 'clock', `${s.total_study_hours}h total logged`)}
        ${statCard('Overall Completion', `${s.completion}%`, 'pie-chart', 'Assignments + daily tasks')}
        ${statCard('Productivity Score', `${s.productivity_score}/100`, 'award', 'Composite academic index')}
        ${statCard('Study Consistency', `${s.streak_days} day(s)`, 'fire', 'Active daily streak')}
      </div>

      <div class="row g-3 mb-3">
        <div class="col-lg-5">
          <div class="cardx h-100">
            <h6 class="fw-semibold">Overall Completion</h6>
            <canvas id="c1" height="190"></canvas>
          </div>
        </div>
        <div class="col-lg-7">
          <div class="cardx h-100">
            <h6 class="fw-semibold">Weekly Study Hours &amp; Tasks</h6>
            <canvas id="c2" height="190"></canvas>
          </div>
        </div>
      </div>

      <div class="row g-3">
        <div class="col-lg-4">
          <div class="cardx h-100">
            <h6 class="fw-semibold mb-2">Upcoming Deadlines</h6>
            ${(s.deadlines || []).map(a => `
              <div class="d-flex justify-content-between align-items-center border-bottom py-2">
                <div class="text-truncate me-2">
                  <div class="fw-medium text-truncate">${esc(a.title)}</div>
                  <div class="small text-secondary">${esc(a.subject)} · ${a.due_date}</div>
                </div>
                ${deadlineBadge(a.due_date, false)}
              </div>
            `).join('') || '<p class="text-secondary small mb-0">No pending deadlines.</p>'}
          </div>
        </div>

        <div class="col-lg-4">
          <div class="cardx h-100">
            <h6 class="fw-semibold mb-2">Today's Study Schedule</h6>
            ${(s.today_sessions || []).map(x => `
              <div class="d-flex justify-content-between align-items-center border-bottom py-2">
                <div>
                  <div class="fw-medium">${esc(x.subject)}</div>
                  <div class="small text-secondary">${esc(x.topic)} (${x.hours}h)</div>
                </div>
                <span class="badge bg-${x.done ? 'success' : 'secondary'}">${x.done ? 'Done' : 'Planned'}</span>
              </div>
            `).join('') || '<p class="text-secondary small mb-0">No study sessions scheduled for today. Create one in AI Study Planner.</p>'}
          </div>
        </div>

        <div class="col-lg-4">
          <div class="cardx h-100">
            <h6 class="fw-semibold mb-2"><i class="bi bi-lightbulb text-info"></i> Personalized Recommendations</h6>
            <div class="d-flex flex-column gap-2">
              ${(s.recommendations || []).map(r => `
                <div class="rec-item rec-${esc(r.type)}">
                  <div class="small fw-semibold">${esc(r.title)}</div>
                  <div class="small text-secondary">${esc(r.detail)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      </div>`;

    $('#dashPlanBtn').addEventListener('click', () => go('planner'));
    $('#dashAssignBtn').addEventListener('click', () => openAssignmentModal());

    addChart('c1', {
      type: 'doughnut',
      data: {
        labels: ['Completed', 'Remaining'],
        datasets: [{ data: [s.completion, Math.max(0, 100 - s.completion)], backgroundColor: [COLORS[0], '#d5d9e0'] }],
      },
      options: { plugins: { legend: { position: 'bottom' } } },
    });

    addChart('c2', {
      type: 'bar',
      data: {
        labels: s.weekly.map(w => w.day.slice(5)),
        datasets: [
          { label: 'Study Hours', data: s.weekly.map(w => w.hours), backgroundColor: COLORS[0] },
          { label: 'Tasks Completed', data: s.weekly.map(w => w.tasks), backgroundColor: COLORS[1] },
        ],
      },
      options: { scales: { y: { beginAtZero: true } } },
    });
  };

  // 2. Assignments
  function renderAssignmentGrid(allItems) {
    const q = assignFilters.q.toLowerCase();
    const filtered = allItems.filter(a => {
      const matchText = (a.title + ' ' + a.subject + ' ' + (a.description || '')).toLowerCase().includes(q);
      const matchPri = !assignFilters.pri || a.priority === assignFilters.pri;
      const matchStatus = !assignFilters.status
        || (assignFilters.status === 'Overdue' ? a.is_overdue : a.status === assignFilters.status);
      return matchText && matchPri && matchStatus;
    });

    filtered.sort((a, b) => {
      if (assignFilters.sort === 'priority') {
        return ['High', 'Medium', 'Low'].indexOf(a.priority) - ['High', 'Medium', 'Low'].indexOf(b.priority);
      }
      return a.due_date.localeCompare(b.due_date);
    });

    const grid = $('#assignGrid');
    if (!grid) return;

    grid.innerHTML = filtered.map(a => {
      const done = ['Completed', 'Submitted'].includes(a.status);
      return `
        <div class="col-md-6 col-xl-4">
          <div class="cardx h-100 d-flex flex-column ${a.is_overdue ? 'border-danger' : ''}">
            <div class="d-flex justify-content-between align-items-start gap-2">
              <strong class="fs-6">${esc(a.title)}</strong>
              ${deadlineBadge(a.due_date, done)}
            </div>
            <div class="small text-secondary mt-1">${esc(a.subject)} · Due ${a.due_date}</div>
            <p class="small my-2 flex-grow-1">${esc(a.description || 'No description')}</p>
            <div class="d-flex align-items-center gap-2 mb-2">
              <span class="pri-${esc(a.priority)} small">● ${esc(a.priority)}</span>
              <span class="badge bg-${done ? 'success' : a.is_overdue ? 'danger' : 'secondary'}">${a.is_overdue ? 'Overdue' : esc(a.status)}</span>
            </div>
            <div class="d-flex gap-1">
              <button class="btn btn-sm btn-success" data-act="done" data-id="${a.id}" ${done ? 'disabled' : ''} title="Mark Completed"><i class="bi bi-check2"></i></button>
              <button class="btn btn-sm btn-outline-info" data-act="edit" data-id="${a.id}" title="Edit"><i class="bi bi-pencil"></i></button>
              <button class="btn btn-sm btn-outline-danger ms-auto" data-act="del" data-id="${a.id}" title="Delete"><i class="bi bi-trash"></i></button>
            </div>
          </div>
        </div>`;
    }).join('') || '<div class="col-12"><p class="text-secondary">No assignments match your filter.</p></div>';

    grid.querySelectorAll('button[data-act]').forEach(btn => {
      const id = Number(btn.dataset.id);
      const act = btn.dataset.act;
      btn.addEventListener('click', safeAction(async () => {
        if (act === 'done') {
          await window.API.request(`assignments/${id}`, 'PUT', { status: 'Completed' });
          toast('Assignment marked completed');
          await Pages.assignments();
          await pollNotifications();
        } else if (act === 'edit') {
          openAssignmentModal(cache.assignments.get(id));
        } else if (act === 'del') {
          if (!confirm('Delete this assignment?')) return;
          await window.API.request(`assignments/${id}`, 'DELETE');
          toast('Assignment deleted');
          await Pages.assignments();
          await pollNotifications();
        }
      }));
    });
  }

  Pages.assignments = async () => {
    const list = await window.API.request('assignments');
    cache.assignments.clear();
    list.forEach(a => cache.assignments.set(a.id, a));

    $('#view').innerHTML = `
      <div class="d-flex flex-wrap gap-2 mb-3 align-items-center">
        <input class="form-control w-auto" id="sq" placeholder="Search subject or title..." value="${esc(assignFilters.q)}">
        <select class="form-select w-auto" id="spri">
          <option value="">All priorities</option>
          ${['High', 'Medium', 'Low'].map(p => `<option value="${p}" ${assignFilters.pri === p ? 'selected' : ''}>${p}</option>`).join('')}
        </select>
        <select class="form-select w-auto" id="sstat">
          <option value="">All statuses</option>
          ${['Pending', 'In Progress', 'Submitted', 'Completed', 'Overdue'].map(st => `<option value="${st}" ${assignFilters.status === st ? 'selected' : ''}>${st}</option>`).join('')}
        </select>
        <select class="form-select w-auto" id="ssort">
          <option value="due_date" ${assignFilters.sort === 'due_date' ? 'selected' : ''}>Sort: Deadline</option>
          <option value="priority" ${assignFilters.sort === 'priority' ? 'selected' : ''}>Sort: Priority</option>
        </select>
        <button class="btn btn-acc ms-auto" id="addAssignBtn"><i class="bi bi-plus-lg"></i> Add Assignment</button>
      </div>
      <div class="row g-3" id="assignGrid"></div>`;

    $('#sq').addEventListener('input', e => {
      assignFilters.q = e.target.value;
      renderAssignmentGrid(list);
    });
    $('#spri').addEventListener('change', e => {
      assignFilters.pri = e.target.value;
      renderAssignmentGrid(list);
    });
    $('#sstat').addEventListener('change', e => {
      assignFilters.status = e.target.value;
      renderAssignmentGrid(list);
    });
    $('#ssort').addEventListener('change', e => {
      assignFilters.sort = e.target.value;
      renderAssignmentGrid(list);
    });
    $('#addAssignBtn').addEventListener('click', () => openAssignmentModal());
    renderAssignmentGrid(list);
  };

  function openAssignmentModal(a = {}) {
    showModal(a.id ? 'Edit Assignment' : 'New Assignment', `
      <div id="modalErr" class="alert alert-danger py-2 d-none"></div>
      ${field('f_subject', 'Subject *', 'text', a.subject || '')}
      ${field('f_title', 'Assignment Title *', 'text', a.title || '')}
      ${field('f_description', 'Description', 'text', a.description || '')}
      ${field('f_due_date', 'Submission Date *', 'date', a.due_date || localDateOffset(3))}
      <div class="d-flex align-items-center gap-2 mt-2">
        <button type="button" class="btn btn-sm btn-outline-info" id="predictPriBtn"><i class="bi bi-magic"></i> Smart Priority</button>
        <span id="priReason" class="small text-secondary"></span>
      </div>
      ${selectField('f_priority', 'Priority', ['High', 'Medium', 'Low'], a.priority || 'Medium')}
      ${selectField('f_status', 'Status', ['Pending', 'In Progress', 'Submitted', 'Completed'], a.status || 'Pending')}
      <button type="button" class="btn btn-acc w-100 mt-3" id="saveAssignBtn">Save Assignment</button>
    `);

    const runPredict = safeAction(async () => {
      const r = await window.API.request(`suggest-priority?due_date=${encodeURIComponent(fv('f_due_date'))}`);
      $('#f_priority').value = r.priority;
      $('#priReason').textContent = r.reason || '';
    });

    $('#predictPriBtn').addEventListener('click', runPredict);
    $('#f_due_date').addEventListener('change', runPredict);
    $('#saveAssignBtn').addEventListener('click', async () => {
      try {
        const payload = {
          subject: fv('f_subject').trim(),
          title: fv('f_title').trim(),
          description: fv('f_description').trim(),
          due_date: fv('f_due_date'),
          priority: fv('f_priority'),
          status: fv('f_status'),
        };
        if (a.id) await window.API.request(`assignments/${a.id}`, 'PUT', payload);
        else await window.API.request('assignments', 'POST', payload);
        hideModal();
        toast('Assignment saved');
        await go('assignments');
        await pollNotifications();
      } catch (err) {
        $('#modalErr').textContent = err.message;
        $('#modalErr').classList.remove('d-none');
      }
    });
  }

  // 3. Examinations (with interactive syllabus tracker)
  Pages.exams = async () => {
    const list = await window.API.request('exams');
    cache.exams.clear();
    list.forEach(x => cache.exams.set(x.id, x));

    $('#view').innerHTML = `
      <div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
        <span class="text-secondary small">Track Internal, Semester, and Practical exams and check off syllabus topics as you prepare.</span>
        <button class="btn btn-acc" id="addExamBtn"><i class="bi bi-plus-lg"></i> Add Examination</button>
      </div>
      <div class="row g-3" id="examGrid">
        ${list.map(x => {
          const n = x.days_left ?? daysBetween(x.exam_date);
          const topics = Object.keys(x.topic_progress || {});
          const pct = x.syllabus_pct || 0;
          return `
            <div class="col-md-6 col-xl-4">
              <div class="cardx h-100 d-flex flex-column ${n >= 0 && n <= 7 ? 'border-warning' : ''}">
                <div class="d-flex justify-content-between align-items-start">
                  <div>
                    <strong>${esc(x.subject)}</strong>
                    <div class="small text-secondary">${esc(x.name)} · <span class="badge bg-info">${esc(x.exam_type)}</span> · ${x.exam_date}</div>
                  </div>
                  <span class="badge bg-${n < 0 ? 'secondary' : n <= 7 ? 'danger' : 'info'}">${n < 0 ? 'Finished' : `${n}d left`}</span>
                </div>

                <div class="mt-2">
                  <div class="d-flex justify-content-between small">
                    <span>Syllabus Preparation</span>
                    <strong>${pct}%</strong>
                  </div>
                  <div class="progress mt-1" style="height:6px"><div class="progress-bar" style="width:${pct}%"></div></div>
                </div>

                <div class="my-2 flex-grow-1 small">
                  ${topics.length
                    ? topics.map((t, idx) => `
                        <label class="d-flex align-items-center gap-2 py-1 border-bottom" style="cursor:pointer">
                          <input type="checkbox" class="form-check-input exam-topic-chk" data-eid="${x.id}" data-topic="${esc(t)}" ${x.topic_progress[t] ? 'checked' : ''} id="et_${x.id}_${idx}">
                          <span class="${x.topic_progress[t] ? 'text-decoration-line-through text-secondary' : ''}">${esc(t)}</span>
                        </label>
                      `).join('')
                    : `<span class="text-secondary">Syllabus: ${esc(x.syllabus || 'Not added')}</span>`}
                </div>

                ${n >= 0 && n <= 7 ? '<div class="text-warning small mb-2"><i class="bi bi-exclamation-triangle"></i> Exam approaching soon!</div>' : ''}
                <div class="d-flex gap-1">
                  <button class="btn btn-sm btn-outline-info" data-act="plan" data-id="${x.id}"><i class="bi bi-stars"></i> Plan</button>
                  <button class="btn btn-sm btn-outline-info" data-act="edit" data-id="${x.id}"><i class="bi bi-pencil"></i></button>
                  <button class="btn btn-sm btn-outline-danger ms-auto" data-act="del" data-id="${x.id}"><i class="bi bi-trash"></i></button>
                </div>
              </div>
            </div>`;
        }).join('') || '<div class="col-12"><p class="text-secondary">No examinations added yet.</p></div>'}
      </div>`;

    $('#addExamBtn').addEventListener('click', () => openExamModal());

    document.querySelectorAll('.exam-topic-chk').forEach(chk => {
      chk.addEventListener('change', safeAction(async () => {
        const eid = Number(chk.dataset.eid);
        const exam = cache.exams.get(eid);
        const updated = { ...(exam.topic_progress || {}), [chk.dataset.topic]: chk.checked };
        await window.API.request(`exams/${eid}`, 'PUT', { topic_progress: updated });
        await Pages.exams();
      }));
    });

    $('#examGrid').querySelectorAll('button[data-act]').forEach(btn => {
      const id = Number(btn.dataset.id);
      const act = btn.dataset.act;
      btn.addEventListener('click', safeAction(async () => {
        const exam = cache.exams.get(id);
        if (act === 'edit') openExamModal(exam);
        else if (act === 'del') {
          if (!confirm('Delete this examination?')) return;
          await window.API.request(`exams/${id}`, 'DELETE');
          toast('Examination deleted');
          await Pages.exams();
          await pollNotifications();
        } else if (act === 'plan') {
          plannerTopics = parseTopicsFromSyllabus(exam.syllabus).map(t => ({
            ...t,
            done: Boolean((exam.topic_progress || {})[t.name]),
          }));
          editingPlanId = null;
          window._prefillPlan = { subject: exam.subject, exam_date: exam.exam_date };
          await go('planner');
        }
      }));
    });
  };

  function openExamModal(x = {}) {
    showModal(x.id ? 'Edit Examination' : 'New Examination', `
      <div id="modalErr" class="alert alert-danger py-2 d-none"></div>
      ${field('f_name', 'Exam Name * (e.g. Mid-Term I)', 'text', x.name || '')}
      ${field('f_subject', 'Subject Name *', 'text', x.subject || '')}
      ${field('f_exam_date', 'Examination Date *', 'date', x.exam_date || localDateOffset(10))}
      ${selectField('f_exam_type', 'Category', ['Internal', 'Semester', 'Practical'], ['Internal', 'Semester', 'Practical'].includes(x.exam_type) ? x.exam_type : 'Internal')}
      <label class="form-label small mb-1 mt-2" for="f_syllabus">Syllabus Topics (comma-separated)</label>
      <textarea id="f_syllabus" class="form-control" rows="3" placeholder="e.g. Eigenvalues, Diagonalization, Cayley-Hamilton">${esc(x.syllabus || '')}</textarea>
      <button type="button" class="btn btn-acc w-100 mt-3" id="saveExamBtn">Save Examination</button>
    `);

    $('#saveExamBtn').addEventListener('click', async () => {
      try {
        const payload = {
          name: fv('f_name').trim(),
          subject: fv('f_subject').trim(),
          exam_date: fv('f_exam_date'),
          exam_type: fv('f_exam_type'),
          syllabus: fv('f_syllabus').trim(),
        };
        if (x.id) await window.API.request(`exams/${x.id}`, 'PUT', payload);
        else await window.API.request('exams', 'POST', payload);
        hideModal();
        toast('Examination saved');
        await go('exams');
        await pollNotifications();
      } catch (err) {
        $('#modalErr').textContent = err.message;
        $('#modalErr').classList.remove('d-none');
      }
    });
  }

  // 4. AI Study Planner
  Pages.planner = async () => {
    const [plans, exams] = await Promise.all([
      window.API.request('planner'),
      window.API.request('exams'),
    ]);
    cache.plans.clear();
    cache.sessions.clear();
    plans.forEach(p => {
      cache.plans.set(p.id, p);
      (p.sessions || []).forEach(s => cache.sessions.set(s.id, s));
    });

    const pre = window._prefillPlan || {};
    window._prefillPlan = null;

    $('#view').innerHTML = `
      <div class="cardx mb-3">
        <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
          <h6 class="fw-semibold mb-0">Generate Study Timetable <span class="badge bg-info ms-1">Rule-Based Weighted Scheduler</span></h6>
          <div class="d-flex gap-2">
            ${exams.filter(x => daysBetween(x.exam_date) >= 1).length ? `
              <select id="loadExamSel" class="form-select form-select-sm w-auto">
                <option value="">Import from exam...</option>
                ${exams.filter(x => daysBetween(x.exam_date) >= 1).map(x => `<option value="${x.id}">${esc(x.subject)} (${x.exam_date})</option>`).join('')}
              </select>` : ''}
            <button class="btn btn-sm btn-outline-secondary" id="loadSampleTopicsBtn">Sample Topics</button>
          </div>
        </div>

        <div class="row g-2">
          <div class="col-md-4">${field('p_subject', 'Subject *', 'text', pre.subject || 'Linear Algebra')}</div>
          <div class="col-md-4">${field('p_exam', 'Exam Date *', 'date', pre.exam_date || localDateOffset(8))}</div>
          <div class="col-md-2">${field('p_hours', 'Hours / day', 'number', 2, 'step="0.5" min="0.5" max="16"')}</div>
          <div class="col-md-2">${field('p_prep', 'Current Prep %', 'number', 30, 'min="0" max="100"')}</div>
        </div>

        <div class="row g-2 mt-1 align-items-end">
          <div class="col-md-6">${field('t_name', 'Syllabus Topic', 'text', '')}</div>
          <div class="col-md-3">${selectField('t_diff', 'Difficulty', ['Easy', 'Medium', 'Hard'], 'Medium')}</div>
          <div class="col-md-3"><button type="button" class="btn btn-outline-info w-100" id="addTopicBtn">Add Topic</button></div>
        </div>

        <div id="tlist" class="my-2"></div>
        <div class="d-flex gap-2 align-items-center">
          <button type="button" class="btn btn-acc" id="genPlanBtn">${editingPlanId ? 'Update & Regenerate Timetable' : 'Generate Timetable'}</button>
          ${editingPlanId ? '<button type="button" class="btn btn-sm btn-outline-secondary" id="cancelRegenBtn">Cancel Regenerate</button>' : ''}
        </div>
      </div>

      <div id="plansList">
        ${plans.map(p => {
          const doneCount = (p.sessions || []).filter(s => s.done).length;
          const totalCount = (p.sessions || []).length || 1;
          const pct = Math.round((100 * doneCount) / totalCount);
          return `
            <div class="cardx mb-3">
              <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
                <div>
                  <h6 class="fw-bold mb-0">${esc(p.subject)} · Exam ${p.exam_date} · ${p.hours_per_day}h/day</h6>
                  <div class="small text-secondary">${doneCount}/${totalCount} sessions completed (${pct}%)</div>
                </div>
                <div class="d-flex gap-2">
                  <button class="btn btn-sm btn-outline-info" data-act="regen" data-id="${p.id}">Regenerate</button>
                  <button class="btn btn-sm btn-outline-danger" data-act="delplan" data-id="${p.id}"><i class="bi bi-trash"></i></button>
                </div>
              </div>
              <div class="progress mb-2" style="height:6px"><div class="progress-bar" style="width:${pct}%"></div></div>
              ${(p.sessions || []).map((s, idx) => `
                <div class="d-flex align-items-center gap-2 border-bottom py-2">
                  <input type="checkbox" class="form-check-input sess-chk" data-sid="${s.id}" ${s.done ? 'checked' : ''}>
                  <span class="text-secondary small" style="min-width:135px">Day ${idx + 1} · ${s.day_date}</span>
                  <span class="flex-grow-1 ${s.done ? 'text-decoration-line-through text-secondary' : ''}">
                    ${esc(s.topic)}
                    <span class="badge bg-${s.kind === 'revision' ? 'warning text-dark' : s.kind === 'practice' ? 'info' : 'secondary'} ms-1">${esc(s.kind)}</span>
                    <span class="badge bg-${s.difficulty === 'Hard' ? 'danger' : s.difficulty === 'Easy' ? 'success' : 'secondary'} ms-1">${esc(s.difficulty || 'Medium')}</span>
                  </span>
                  <span class="small fw-medium">${s.hours}h</span>
                  <button class="btn btn-sm btn-outline-secondary" data-act="editsess" data-sid="${s.id}"><i class="bi bi-pencil"></i></button>
                </div>
              `).join('')}
            </div>`;
        }).join('') || '<p class="text-secondary">No study plans generated yet.</p>'}
      </div>`;

    drawPlannerTopics();

    $('#addTopicBtn').addEventListener('click', () => {
      const name = fv('t_name').trim();
      if (!name) return toast('Enter a topic name', false);
      plannerTopics.push({ name, difficulty: fv('t_diff'), done: false });
      $('#t_name').value = '';
      drawPlannerTopics();
    });

    $('#loadSampleTopicsBtn').addEventListener('click', () => {
      plannerTopics = [
        { name: 'Vector Spaces', difficulty: 'Easy', done: false },
        { name: 'Eigenvalues and Eigenvectors', difficulty: 'Medium', done: false },
        { name: 'Diagonalization', difficulty: 'Medium', done: false },
        { name: 'Cayley-Hamilton Theorem', difficulty: 'Hard', done: false },
      ];
      drawPlannerTopics();
    });

    const loadExamSel = $('#loadExamSel');
    if (loadExamSel) {
      loadExamSel.addEventListener('change', () => {
        const eid = Number(loadExamSel.value);
        const ex = exams.find(x => x.id === eid);
        if (!ex) return;
        $('#p_subject').value = ex.subject;
        $('#p_exam').value = ex.exam_date;
        plannerTopics = parseTopicsFromSyllabus(ex.syllabus).map(t => ({
          ...t,
          done: Boolean((ex.topic_progress || {})[t.name]),
        }));
        drawPlannerTopics();
      });
    }

    if ($('#cancelRegenBtn')) {
      $('#cancelRegenBtn').addEventListener('click', () => {
        editingPlanId = null;
        plannerTopics = [];
        Pages.planner();
      });
    }

    $('#genPlanBtn').addEventListener('click', safeAction(async () => {
      await window.API.request('planner/generate', 'POST', {
        subject: fv('p_subject').trim(),
        exam_date: fv('p_exam'),
        hours: Number(fv('p_hours')),
        prep: Number(fv('p_prep')),
        topics: plannerTopics,
        plan_id: editingPlanId,
      });
      toast('Study timetable generated');
      editingPlanId = null;
      plannerTopics = [];
      await Pages.planner();
      await pollNotifications();
    }));

    document.querySelectorAll('.sess-chk').forEach(chk => {
      chk.addEventListener('change', safeAction(async () => {
        await window.API.request(`sessions/${chk.dataset.sid}`, 'PUT', { done: chk.checked ? 1 : 0 });
        if (chk.checked) toast('Session completed & study hours logged!');
        await Pages.planner();
        await pollNotifications();
      }));
    });

    $('#plansList').querySelectorAll('button[data-act]').forEach(btn => {
      const act = btn.dataset.act;
      if (act === 'regen') {
        btn.addEventListener('click', () => {
          const pl = cache.plans.get(Number(btn.dataset.id));
          if (!pl) return;
          const seen = new Map();
          (pl.sessions || []).filter(s => s.kind === 'topic').forEach(s => {
            const clean = s.topic.replace(/ \(part \d+\/\d+\)$/, '');
            if (!seen.has(clean)) {
              seen.set(clean, { name: clean, difficulty: s.difficulty || 'Medium', done: Boolean(s.done) });
            } else if (!s.done) {
              seen.get(clean).done = false;
            }
          });
          plannerTopics = Array.from(seen.values());
          editingPlanId = pl.id;
          $('#p_subject').value = pl.subject;
          $('#p_exam').value = pl.exam_date;
          $('#p_hours').value = pl.hours_per_day;
          $('#p_prep').value = pl.preparation;
          drawPlannerTopics();
          $('#genPlanBtn').textContent = 'Update & Regenerate Timetable';
          toast('Loaded topics (completed topics skipped). Click Update & Regenerate.');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
      } else if (act === 'delplan') {
        btn.addEventListener('click', safeAction(async () => {
          if (!confirm('Delete this study plan?')) return;
          await window.API.request(`planner/${btn.dataset.id}`, 'DELETE');
          toast('Study plan deleted');
          await Pages.planner();
        }));
      } else if (act === 'editsess') {
        btn.addEventListener('click', () => {
          const s = cache.sessions.get(Number(btn.dataset.sid));
          if (!s) return;
          showModal('Edit Study Session', `
            ${field('f_topic', 'Topic', 'text', s.topic)}
            ${field('f_day_date', 'Date', 'date', s.day_date)}
            ${field('f_hours', 'Hours', 'number', s.hours, 'step="0.5" min="0.5" max="16"')}
            <button type="button" class="btn btn-acc w-100 mt-3" id="saveSessBtn">Save Session</button>
          `);
          $('#saveSessBtn').addEventListener('click', safeAction(async () => {
            await window.API.request(`sessions/${s.id}`, 'PUT', {
              topic: fv('f_topic').trim(),
              day_date: fv('f_day_date'),
              hours: Number(fv('f_hours')),
            });
            hideModal();
            toast('Session updated');
            await Pages.planner();
          }));
        });
      }
    });
  };

  function drawPlannerTopics() {
    const el = $('#tlist');
    if (!el) return;
    el.innerHTML = plannerTopics.map((t, idx) => `
      <span class="badge bg-${t.difficulty === 'Hard' ? 'danger' : t.difficulty === 'Easy' ? 'success' : 'secondary'} me-1 mb-1">
        ${esc(t.name)} · ${esc(t.difficulty)} ${t.done ? '(done)' : ''}
        <a href="#" class="text-white ms-1 text-decoration-none" data-rm="${idx}">×</a>
      </span>
    `).join('');
    el.querySelectorAll('a[data-rm]').forEach(a => {
      a.addEventListener('click', e => {
        e.preventDefault();
        plannerTopics.splice(Number(a.dataset.rm), 1);
        drawPlannerTopics();
      });
    });
  }

  // 5. AI Study Assistant
  Pages.assistant = async () => {
    const exams = (await window.API.request('exams')).filter(x => daysBetween(x.exam_date) >= 1);
    const bInfo = window.API.getBackendInfo();
    const aiCfg = window.API.getAiConfig();
    const aiActive = bInfo.ai_configured || Boolean(aiCfg.key);

    $('#view').innerHTML = `
      <div class="alert alert-${aiActive ? 'success' : 'info'} py-2 small d-flex justify-content-between align-items-center flex-wrap gap-2">
        <span>
          <i class="bi bi-cpu"></i>
          ${aiActive
            ? '<strong>Live AI API active</strong> — Notes analysis, exam questions, and concept explanations use your configured LLM API with automatic rule-based fallback.'
            : '<strong>Built-in Rule-Based / Extractive NLP Engine active</strong> — Works 100% offline. Configure an optional AI API key to enable generative LLM responses.'}
        </span>
        <button class="btn btn-sm btn-outline-dark" id="aiCfgBtn"><i class="bi bi-key"></i> AI Key Settings</button>
      </div>

      <div class="row g-3">
        <div class="col-lg-5">
          <div class="cardx mb-3">
            <h6 class="fw-semibold"><i class="bi bi-calendar2-check text-info"></i> Syllabus-to-Timetable Builder</h6>
            <p class="small text-secondary">Select an upcoming exam. Topics and difficulties are automatically analyzed from the syllabus.</p>
            <label class="form-label small mb-1">Select Exam</label>
            <select id="a_ex" class="form-select">
              ${exams.map((x, idx) => `<option value="${idx}">${esc(x.subject)} (${esc(x.exam_type)}) – ${x.exam_date}</option>`).join('') || '<option value="">No upcoming exams</option>'}
            </select>
            <div class="row g-2">
              <div class="col-6">${field('a_hours', 'Hours / day', 'number', 2, 'step="0.5" min="0.5" max="16"')}</div>
              <div class="col-6">${field('a_prep', 'Current Prep %', 'number', 30, 'min="0" max="100"')}</div>
            </div>
            <div id="a_prev" class="my-3 small"></div>
            <button type="button" class="btn btn-acc w-100" id="aiBuildPlanBtn">Generate Timetable</button>
          </div>

          <div class="cardx">
            <h6 class="fw-semibold"><i class="bi bi-chat-square-text text-info"></i> Concept Explainer</h6>
            <p class="small text-secondary">Enter a difficult engineering concept to get a structured breakdown.</p>
            ${field('c_topic', 'Concept (e.g. Cayley-Hamilton Theorem)', 'text', '')}
            <button type="button" class="btn btn-outline-info w-100 mt-2" id="explainBtn">Explain Concept</button>
            <div id="c_out" class="mt-3 small"></div>
          </div>
        </div>

        <div class="col-lg-7">
          <div class="cardx h-100">
            <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-1">
              <h6 class="fw-semibold mb-0"><i class="bi bi-journal-text text-info"></i> Notes Summarizer, Flashcards &amp; Exam Questions</h6>
              <label class="btn btn-sm btn-outline-secondary mb-0">
                <i class="bi bi-upload"></i> Upload .txt/.md
                <input type="file" id="noteFile" accept=".txt,.md,.csv" hidden>
              </label>
            </div>
            <p class="small text-secondary">Paste or upload lecture notes to extract key points, keywords, flashcards, and exam-oriented questions.</p>
            <textarea id="a_notes" class="form-control" rows="7" placeholder="Paste your class notes here (at least 40 characters)..."></textarea>
            <div class="d-flex gap-2 mt-2 flex-wrap">
              <button type="button" class="btn btn-acc" id="aiSumBtn">Analyze Notes</button>
              <button type="button" class="btn btn-outline-secondary btn-sm" id="sampleNotesBtn">Load Sample Notes</button>
            </div>
            <div id="a_out" class="mt-3"></div>
          </div>
        </div>
      </div>`;

    const updateExamPreview = () => {
      const idx = Number(fv('a_ex'));
      const ex = exams[idx];
      const box = $('#a_prev');
      if (!ex) {
        box.innerHTML = '<span class="text-secondary">Add an upcoming exam with syllabus topics first.</span>';
        return;
      }
      const topics = parseTopicsFromSyllabus(ex.syllabus);
      box.innerHTML = '<strong>Detected Topics &amp; Difficulty</strong><div class="mt-1">' +
        (topics.map(t => `<span class="badge bg-${t.difficulty === 'Hard' ? 'danger' : t.difficulty === 'Easy' ? 'success' : 'secondary'} me-1 mb-1">${esc(t.name)} · ${t.difficulty}</span>`).join('') || '<span class="text-secondary">No topics listed</span>') +
        '</div>';
    };
    updateExamPreview();
    $('#a_ex').addEventListener('change', updateExamPreview);

    $('#aiCfgBtn').addEventListener('click', () => {
      const cfg = window.API.getAiConfig();
      showModal('AI Provider Configuration', `
        <p class="small text-secondary">Optional: enter an OpenAI, Google Gemini, or Anthropic key in this browser (stored in localStorage and sent via header when using the Flask backend). Leave blank to use backend <code>.env</code> or the built-in NLP engine.</p>
        ${selectField('cfg_prov', 'AI Provider', ['gemini', 'openai', 'anthropic'], cfg.provider)}
        ${field('cfg_key', 'API Key', 'password', cfg.key)}
        <button type="button" class="btn btn-acc w-100 mt-3" id="saveAiCfgBtn">Save AI Settings</button>
      `);
      $('#saveAiCfgBtn').addEventListener('click', () => {
        window.API.setAiConfig(fv('cfg_key'), fv('cfg_prov'));
        hideModal();
        toast('AI settings updated');
        Pages.assistant();
      });
    });

    $('#aiBuildPlanBtn').addEventListener('click', safeAction(async () => {
      const ex = exams[Number(fv('a_ex'))];
      if (!ex) throw new Error('Select an upcoming exam');
      const topics = parseTopicsFromSyllabus(ex.syllabus);
      if (!topics.length) throw new Error('Selected exam has no syllabus topics');
      await window.API.request('planner/generate', 'POST', {
        subject: ex.subject,
        exam_date: ex.exam_date,
        hours: Number(fv('a_hours')),
        prep: Number(fv('a_prep')),
        topics,
      });
      toast('Timetable generated from exam syllabus!');
      await go('planner');
    }));

    $('#noteFile').addEventListener('change', async e => {
      const file = e.target.files?.[0];
      if (!file) return;
      $('#a_notes').value = await file.text();
      toast(`Loaded ${file.name}`);
    });

    $('#sampleNotesBtn').addEventListener('click', () => {
      $('#a_notes').value =
        'An eigenvalue is a scalar that scales an eigenvector when a linear transformation matrix acts on it. ' +
        'Diagonalization is the process of decomposing a square matrix into a product involving its eigenvalues and eigenvectors. ' +
        'A matrix is diagonalizable when it has n linearly independent eigenvectors. ' +
        'The Cayley-Hamilton theorem states that every square matrix satisfies its own characteristic polynomial equation. ' +
        'A vector space is a collection of vectors closed under vector addition and scalar multiplication.';
    });

    $('#aiSumBtn').addEventListener('click', safeAction(async () => {
      const notes = fv('a_notes').trim();
      $('#a_out').innerHTML = '<div class="text-secondary small">Analyzing notes...</div>';
      const res = await window.API.request('ai/analyze-notes', 'POST', { notes });
      $('#a_out').innerHTML = `
        <div class="d-flex justify-content-between align-items-center mb-2">
          <span class="badge bg-${res.mode === 'ai_api' ? 'success' : 'secondary'}">${esc(res.mode_label)}</span>
        </div>
        <div class="small text-uppercase text-secondary fw-semibold">Summary</div>
        <ul class="mb-2">${(res.summary || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>

        <div class="small text-uppercase text-secondary fw-semibold mt-2">Important Keywords</div>
        <div class="mb-2">${(res.keywords || []).map(k => `<span class="badge bg-info me-1 mb-1">${esc(k)}</span>`).join('')}</div>

        <div class="small text-uppercase text-secondary fw-semibold mt-2">Flashcards</div>
        ${(res.flashcards || []).map(c => `
          <details class="border rounded p-2 mb-1">
            <summary class="fw-medium">${esc(c.q)}</summary>
            <div class="mt-1 text-secondary">${esc(c.a)}</div>
          </details>
        `).join('') || '<p class="text-secondary small">No explicit definition patterns found.</p>'}

        <div class="small text-uppercase text-secondary fw-semibold mt-2">Exam-Oriented Questions</div>
        <ul class="small mb-2">
          ${(res.exam_questions || []).map(eq => `<li><strong>${esc(eq.type)}:</strong> ${esc(eq.question)}</li>`).join('')}
        </ul>

        <button type="button" class="btn btn-outline-info btn-sm mt-2" id="addRevTasksBtn">
          <i class="bi bi-list-check"></i> Add Revision Tasks for Tomorrow
        </button>`;

      $('#addRevTasksBtn').addEventListener('click', safeAction(async () => {
        const revItems = (res.revision_tasks || []).slice(0, 3);
        const tomorrow = localDateOffset(1);
        for (const title of revItems) {
          await window.API.request('tasks', 'POST', { title, due_date: tomorrow, priority: 'Medium' });
        }
        toast('Revision tasks added to Daily Tasks for tomorrow');
        await pollNotifications();
      }));
    }));

    $('#explainBtn').addEventListener('click', safeAction(async () => {
      const concept = fv('c_topic').trim();
      if (!concept) throw new Error('Enter a concept to explain');
      $('#c_out').innerHTML = '<div class="text-secondary">Generating explanation...</div>';
      const res = await window.API.request('ai/explain', 'POST', { concept, context: fv('a_notes').trim() });
      $('#c_out').innerHTML = `
        <span class="badge bg-${res.mode === 'ai_api' ? 'success' : 'secondary'} mb-2">${esc(res.mode_label)}</span>
        <div class="border rounded p-2" style="white-space:pre-wrap">${esc(res.explanation)}</div>`;
    }));
  };

  // 6. Daily Tasks
  Pages.tasks = async () => {
    const list = await window.API.request('tasks');
    cache.tasks.clear();
    list.forEach(t => cache.tasks.set(t.id, t));

    const t = localToday();
    const tm = localDateOffset(1);

    const renderGroup = (heading, items) => `
      <div class="cardx mb-3">
        <h6 class="fw-semibold mb-2">${heading} <span class="badge bg-secondary">${items.length}</span></h6>
        ${items.map(k => `
          <div class="d-flex align-items-center gap-2 py-2 border-bottom">
            <input type="checkbox" class="form-check-input task-chk" data-id="${k.id}" ${k.done ? 'checked' : ''}>
            <span class="flex-grow-1 ${k.done ? 'text-decoration-line-through text-secondary' : ''}">${esc(k.title)}</span>
            <span class="pri-${esc(k.priority)} small">● ${esc(k.priority)}</span>
            <small class="text-secondary">${k.due_date}</small>
            <button class="btn btn-sm btn-outline-info" data-act="edit" data-id="${k.id}"><i class="bi bi-pencil"></i></button>
            <button class="btn btn-sm btn-outline-danger" data-act="del" data-id="${k.id}"><i class="bi bi-trash"></i></button>
          </div>
        `).join('') || '<span class="text-secondary small">Nothing here</span>'}
      </div>`;

    $('#view').innerHTML = `
      <div class="d-flex justify-content-between align-items-center mb-3">
        <span class="text-secondary small">Organize daily academic tasks and automatic reminders.</span>
        <button class="btn btn-acc" id="addTaskBtn"><i class="bi bi-plus-lg"></i> Add Task</button>
      </div>
      ${renderGroup('Overdue / Pending', list.filter(k => !k.done && k.due_date < t))}
      ${renderGroup('Today', list.filter(k => k.due_date === t))}
      ${renderGroup('Tomorrow', list.filter(k => k.due_date === tm))}
      ${renderGroup('Upcoming (Next 7+ Days)', list.filter(k => k.due_date > tm))}`;

    $('#addTaskBtn').addEventListener('click', () => openTaskModal());

    document.querySelectorAll('.task-chk').forEach(chk => {
      chk.addEventListener('change', safeAction(async () => {
        await window.API.request(`tasks/${chk.dataset.id}`, 'PUT', { done: chk.checked ? 1 : 0 });
        await Pages.tasks();
        await pollNotifications();
      }));
    });

    $('#view').querySelectorAll('button[data-act]').forEach(btn => {
      const id = Number(btn.dataset.id);
      const act = btn.dataset.act;
      btn.addEventListener('click', safeAction(async () => {
        if (act === 'edit') openTaskModal(cache.tasks.get(id));
        else if (act === 'del') {
          if (!confirm('Delete this task?')) return;
          await window.API.request(`tasks/${id}`, 'DELETE');
          toast('Task deleted');
          await Pages.tasks();
          await pollNotifications();
        }
      }));
    });
  };

  function openTaskModal(k = {}) {
    showModal(k.id ? 'Edit Task' : 'New Task / Reminder', `
      <div id="modalErr" class="alert alert-danger py-2 d-none"></div>
      ${field('f_title', 'Task / Reminder *', 'text', k.title || '')}
      ${field('f_due_date', 'Deadline *', 'date', k.due_date || localToday())}
      ${selectField('f_priority', 'Priority', ['High', 'Medium', 'Low'], k.priority || 'Medium')}
      <button type="button" class="btn btn-acc w-100 mt-3" id="saveTaskBtn">Save Task</button>
    `);

    $('#saveTaskBtn').addEventListener('click', async () => {
      try {
        const payload = {
          title: fv('f_title').trim(),
          due_date: fv('f_due_date'),
          priority: fv('f_priority'),
        };
        if (k.id) await window.API.request(`tasks/${k.id}`, 'PUT', payload);
        else await window.API.request('tasks', 'POST', payload);
        hideModal();
        toast('Task saved');
        await go('tasks');
        await pollNotifications();
      } catch (err) {
        $('#modalErr').textContent = err.message;
        $('#modalErr').classList.remove('d-none');
      }
    });
  }

  // 7. Academic Calendar
  Pages.calendar = async () => {
    const [A, X, T, P, E] = await Promise.all([
      window.API.request('assignments'),
      window.API.request('exams'),
      window.API.request('tasks'),
      window.API.request('planner'),
      window.API.request('events'),
    ]);

    const y = calDate.getFullYear();
    const m = calDate.getMonth();
    const first = new Date(y, m, 1).getDay();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const evMap = {};
    const addEv = (d, label, kind, meta = null) => {
      (evMap[d] = evMap[d] || []).push({ label, kind, meta });
    };

    A.forEach(a => addEv(a.due_date, `📝 ${a.title}`, 'assignment'));
    X.forEach(x => addEv(x.exam_date, `🎓 ${x.subject} (${x.exam_type})`, 'exam'));
    T.forEach(t => addEv(t.due_date, `✔ ${t.title}`, 'task'));
    P.forEach(p => (p.sessions || []).forEach(s => addEv(s.day_date, `📘 ${p.subject}: ${s.topic}`, 'session')));
    E.forEach(ev => addEv(ev.event_date, `📅 ${ev.title}`, 'event', ev));

    let cells = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
      .map(d => `<div class="cal-hdr">${d}</div>`)
      .join('');
    cells += '<div class="cal-empty"></div>'.repeat(first);

    const tIso = localToday();
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const list = evMap[iso] || [];
      cells += `
        <div class="cal-cell ${iso === tIso ? 'today' : ''}" data-day="${iso}">
          <strong>${d}</strong>
          ${list.slice(0, 3).map(item => `<div class="text-truncate">${esc(item.label)}</div>`).join('')}
          ${list.length > 3 ? `<small class="text-secondary">+${list.length - 3} more</small>` : ''}
        </div>`;
    }

    $('#view').innerHTML = `
      <div class="cardx">
        <div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
          <div class="d-flex align-items-center gap-2">
            <button class="btn btn-sm btn-outline-secondary" id="prevMoBtn">‹</button>
            <h6 class="mb-0 fw-bold">${calDate.toLocaleString('default', { month: 'long' })} ${y}</h6>
            <button class="btn btn-sm btn-outline-secondary" id="nextMoBtn">›</button>
          </div>
          <div class="d-flex gap-2 align-items-center small">
            <span>📝 Assignment · 🎓 Exam · ✔ Task · 📘 Study · 📅 Event</span>
            <button class="btn btn-sm btn-acc" id="addEventBtn"><i class="bi bi-plus-lg"></i> Add Event</button>
          </div>
        </div>
        <div class="cal">${cells}</div>
      </div>`;

    $('#prevMoBtn').addEventListener('click', () => { calDate.setMonth(calDate.getMonth() - 1); Pages.calendar(); });
    $('#nextMoBtn').addEventListener('click', () => { calDate.setMonth(calDate.getMonth() + 1); Pages.calendar(); });
    $('#addEventBtn').addEventListener('click', () => openEventModal(localToday()));

    document.querySelectorAll('.cal-cell[data-day]').forEach(cell => {
      cell.addEventListener('click', () => {
        const iso = cell.dataset.day;
        const items = evMap[iso] || [];
        showModal(`Agenda · ${iso}`, `
          ${items.map(it => `
            <div class="d-flex justify-content-between align-items-center border-bottom py-2">
              <span>${esc(it.label)}</span>
              ${it.kind === 'event' ? `<button class="btn btn-sm btn-outline-danger del-ev-btn" data-eid="${it.meta.id}"><i class="bi bi-trash"></i></button>` : ''}
            </div>
          `).join('') || '<p class="text-secondary small">No academic items scheduled on this date.</p>'}
          <button type="button" class="btn btn-outline-info btn-sm mt-3" id="addEvDayBtn">+ Add Event on ${iso}</button>
        `);
        $('#addEvDayBtn').addEventListener('click', () => openEventModal(iso));
        document.querySelectorAll('.del-ev-btn').forEach(b => {
          b.addEventListener('click', safeAction(async () => {
            await window.API.request(`events/${b.dataset.eid}`, 'DELETE');
            hideModal();
            toast('Event removed');
            await Pages.calendar();
          }));
        });
      });
    });
  };

  function openEventModal(defaultDate) {
    showModal('New Academic Event', `
      ${field('f_ev_title', 'Event Title *', 'text', '')}
      ${field('f_ev_date', 'Date *', 'date', defaultDate || localToday())}
      ${selectField('f_ev_cat', 'Category', ['Academic', 'Department', 'Workshop', 'Holiday'], 'Academic')}
      ${field('f_ev_notes', 'Notes / Venue', 'text', '')}
      <button type="button" class="btn btn-acc w-100 mt-3" id="saveEvBtn">Save Event</button>
    `);
    $('#saveEvBtn').addEventListener('click', safeAction(async () => {
      await window.API.request('events', 'POST', {
        title: fv('f_ev_title').trim(),
        event_date: fv('f_ev_date'),
        category: fv('f_ev_cat'),
        notes: fv('f_ev_notes').trim(),
      });
      hideModal();
      toast('Academic event added');
      await Pages.calendar();
    }));
  }

  // 8. Notifications
  Pages.notifications = async () => {
    const n = await window.API.request('notifications');
    const perm = 'Notification' in window ? Notification.permission : 'unsupported';

    $('#view').innerHTML = `
      <div class="d-flex justify-content-between align-items-center mb-3">
        <span class="text-secondary small">Live alerts derived from your assignments, exams, daily tasks, and study sessions.</span>
        ${perm === 'default' || perm === 'denied'
          ? '<button class="btn btn-sm btn-outline-info" id="enableDeskNotifBtn"><i class="bi bi-bell"></i> Enable Desktop Alerts</button>'
          : perm === 'granted' ? '<span class="badge bg-success">Desktop Alerts Active</span>' : ''}
      </div>
      <div class="cardx">
        ${n.map(x => `<div class="alert alert-${esc(x.level)} py-2 mb-2">${esc(x.message)}</div>`).join('') || '<p class="text-secondary mb-0">You are all caught up! No urgent alerts.</p>'}
      </div>`;

    const btn = $('#enableDeskNotifBtn');
    if (btn && 'Notification' in window) {
      btn.addEventListener('click', async () => {
        if (!askedBrowserNotif) askedBrowserNotif = true;
        const p = await Notification.requestPermission();
        toast(p === 'granted' ? 'Desktop notifications enabled' : 'Permission not granted', p === 'granted');
        Pages.notifications();
      });
    }
  };

  // 9. Progress Reports (CSV + Printable PDF + Snapshot History)
  Pages.reports = async () => {
    const [s, me, history] = await Promise.all([
      window.API.request('stats'),
      window.API.request('profile'),
      window.API.request('reports/history').catch(() => []),
    ]);

    $('#view').innerHTML = `
      <div class="cardx mb-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
        <div class="small">
          <strong>Assignment Completion:</strong> ${s.assignment_completion_pct}% ·
          <strong>Productivity Score:</strong> ${s.productivity_score}/100 ·
          <strong>Study Hours:</strong> ${s.total_study_hours}h ·
          <strong>Streak:</strong> ${s.streak_days}d
        </div>
        <div class="d-flex gap-2 flex-wrap">
          <button class="btn btn-sm btn-outline-info" id="snapReportBtn"><i class="bi bi-bookmark-plus"></i> Save Snapshot</button>
          <button class="btn btn-sm btn-outline-secondary" id="csvReportBtn"><i class="bi bi-filetype-csv"></i> Download CSV</button>
          <button class="btn btn-sm btn-acc" id="pdfReportBtn"><i class="bi bi-file-earmark-pdf"></i> Export PDF Report</button>
        </div>
      </div>

      <div class="row g-3 mb-3">
        <div class="col-lg-6">
          <div class="cardx h-100">
            <h6 class="fw-semibold">Subject-Wise Preparation (%)</h6>
            <canvas id="r1" height="200"></canvas>
          </div>
        </div>
        <div class="col-lg-6">
          <div class="cardx h-100">
            <h6 class="fw-semibold">Weekly Study Hours &amp; Tasks</h6>
            <canvas id="r2" height="200"></canvas>
          </div>
        </div>
      </div>

      <div class="row g-3">
        <div class="col-lg-6">
          <div class="cardx h-100">
            <div class="d-flex justify-content-between align-items-center mb-2">
              <h6 class="fw-semibold mb-0">Weekly Study Recommendations</h6>
              <button class="btn btn-sm btn-outline-info" id="aiCoachBtn"><i class="bi bi-stars"></i> AI Study Coach</button>
            </div>
            <div id="coachOut"></div>
            <div class="d-flex flex-column gap-2 mt-2">
              ${(s.recommendations || []).map(r => `
                <div class="rec-item rec-${esc(r.type)}">
                  <div class="small fw-semibold">${esc(r.title)}</div>
                  <div class="small text-secondary">${esc(r.detail)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
        <div class="col-lg-6">
          <div class="cardx h-100">
            <h6 class="fw-semibold">Saved Report Snapshots</h6>
            ${history.length
              ? `<div class="table-responsive"><table class="table table-sm small mb-0">
                  <thead><tr><th>Date</th><th>Assignments</th><th>Score</th><th>Hours</th><th>Streak</th></tr></thead>
                  <tbody>${history.map(h => `<tr><td>${h.report_date}</td><td>${h.assignment_completion_pct}%</td><td>${h.productivity_score}/100</td><td>${h.total_study_hours}h</td><td>${h.streak_days}d</td></tr>`).join('')}</tbody>
                </table></div>`
              : '<p class="text-secondary small mb-0">No saved snapshots yet. Click "Save Snapshot" to record your weekly milestone.</p>'}
          </div>
        </div>
      </div>`;

    addChart('r1', {
      type: 'bar',
      data: {
        labels: s.subject_progress.map(x => x.subject),
        datasets: [{ label: '% Prepared', data: s.subject_progress.map(x => x.pct), backgroundColor: COLORS[1] }],
      },
      options: { indexAxis: 'y', scales: { x: { max: 100, beginAtZero: true } } },
    });

    addChart('r2', {
      type: 'line',
      data: {
        labels: s.weekly.map(w => w.day.slice(5)),
        datasets: [
          { label: 'Study Hours', data: s.weekly.map(w => w.hours), borderColor: COLORS[0], tension: 0.25 },
          { label: 'Tasks Done', data: s.weekly.map(w => w.tasks), borderColor: COLORS[2], tension: 0.25 },
        ],
      },
    });

    $('#snapReportBtn').addEventListener('click', safeAction(async () => {
      await window.API.request('reports/snapshot', 'POST', {});
      toast('Progress snapshot saved');
      await Pages.reports();
    }));

    $('#aiCoachBtn').addEventListener('click', safeAction(async () => {
      $('#coachOut').innerHTML = '<div class="small text-secondary mb-2">Generating weekly study insights...</div>';
      const res = await window.API.request('ai/weekly-coach', 'POST', {});
      $('#coachOut').innerHTML = `
        <div class="border rounded p-2 mb-2">
          <span class="badge bg-${res.mode === 'ai_api' ? 'success' : 'secondary'} mb-1">${esc(res.mode_label)}</span>
          <ul class="small mb-0 ps-3">${(res.insights || []).map(i => `<li>${esc(i)}</li>`).join('')}</ul>
        </div>`;
    }));

    $('#csvReportBtn').addEventListener('click', () => {
      const rows = [
        ['Student', me.name],
        ['Reg No', me.reg_no || ''],
        ['Date', localToday()],
        ['Total Assignments', s.total_assignments],
        ['Completed Assignments', s.completed],
        ['Pending Assignments', s.pending],
        ['Assignment Completion %', s.assignment_completion_pct],
        ['Completed Tasks', s.completed_tasks],
        ['Pending Tasks', s.pending_tasks],
        ['Overall Completion %', s.completion],
        ['Academic Productivity Score', s.productivity_score],
        ['Study Consistency Streak (days)', s.streak_days],
        ['Total Study Hours Logged', s.total_study_hours],
        ...s.subject_progress.map(x => [`Subject Prep: ${x.subject}`, `${x.pct}%`]),
      ];
      const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = `academic_progress_${localToday()}.csv`;
      a.click();
    });

    $('#pdfReportBtn').addEventListener('click', () => {
      $('#printReport').innerHTML = `
        <h2 style="margin-bottom:4px">Smart Student Task Manager – Academic Progress Report</h2>
        <p style="color:#555;margin-top:0">Student: <strong>${esc(me.name)}</strong> (${esc(me.reg_no || 'N/A')}) · ${esc(me.branch || '')} · Generated on ${localToday()}</p>
        <hr>
        <h4>Summary Metrics</h4>
        <table border="1" cellpadding="6" cellspacing="0" width="100%" style="border-collapse:collapse;font-size:13px">
          <tr><td><strong>Assignment Completion</strong></td><td>${s.assignment_completion_pct}% (${s.completed}/${s.total_assignments})</td><td><strong>Productivity Score</strong></td><td>${s.productivity_score} / 100</td></tr>
          <tr><td><strong>Daily Tasks Completed</strong></td><td>${s.completed_tasks} done / ${s.pending_tasks} pending</td><td><strong>Study Consistency Streak</strong></td><td>${s.streak_days} day(s)</td></tr>
          <tr><td><strong>Total Study Hours</strong></td><td>${s.total_study_hours} hrs</td><td><strong>Upcoming Exams</strong></td><td>${s.upcoming_exams}</td></tr>
        </table>
        <h4 style="margin-top:16px">Subject-Wise Preparation</h4>
        <ul>${s.subject_progress.map(sp => `<li>${esc(sp.subject)}: <strong>${sp.pct}%</strong></li>`).join('') || '<li>No active study plans</li>'}</ul>
        <h4>Recommendations</h4>
        <ul>${(s.recommendations || []).map(r => `<li><strong>${esc(r.title)}:</strong> ${esc(r.detail)}</li>`).join('')}</ul>
      `;
      window.print();
    });
  };

  // 10. Profile
  Pages.profile = async () => {
    const p = await window.API.request('profile');
    $('#view').innerHTML = `
      <div class="row g-3">
        <div class="col-lg-7">
          <div class="cardx">
            <h6 class="fw-semibold mb-2">Student Profile</h6>
            <div class="row">
              <div class="col-md-6">${field('pf_name', 'Full Name *', 'text', p.name)}</div>
              <div class="col-md-6">${field('pf_reg_no', 'Registration Number', 'text', p.reg_no || '')}</div>
              <div class="col-md-6">${field('pf_branch', 'Branch / Department', 'text', p.branch || p.department || '')}</div>
              <div class="col-md-6">${field('pf_section', 'Section', 'text', p.section || '')}</div>
              <div class="col-md-6">${field('pf_email', 'Email *', 'email', p.email)}</div>
              <div class="col-md-6">${field('pf_college', 'College / University', 'text', p.college || '')}</div>
            </div>
            <button type="button" class="btn btn-acc mt-3" id="saveProfBtn">Update Profile</button>
          </div>
        </div>
        <div class="col-lg-5">
          <div class="cardx">
            <h6 class="fw-semibold mb-2">Change Password</h6>
            ${field('pw_curr', 'Current Password', 'password', '')}
            ${field('pw_new', 'New Password (min 6 chars)', 'password', '')}
            <button type="button" class="btn btn-outline-info mt-3" id="savePwdBtn">Update Password</button>
          </div>
        </div>
      </div>`;

    $('#saveProfBtn').addEventListener('click', safeAction(async () => {
      await window.API.request('profile', 'PUT', {
        name: fv('pf_name').trim(),
        reg_no: fv('pf_reg_no').trim(),
        branch: fv('pf_branch').trim(),
        section: fv('pf_section').trim(),
        email: fv('pf_email').trim(),
        college: fv('pf_college').trim(),
      });
      toast('Profile updated');
      const updated = await window.API.request('profile');
      $('#sideUser').innerHTML = `<div class="text-white fw-medium text-truncate">${esc(updated.name)}</div><div class="text-truncate">${esc(updated.reg_no || updated.email)}</div>`;
      await go('profile');
    }));

    $('#savePwdBtn').addEventListener('click', safeAction(async () => {
      await window.API.request('profile/password', 'PUT', {
        current_password: fv('pw_curr'),
        new_password: fv('pw_new'),
      });
      $('#pw_curr').value = '';
      $('#pw_new').value = '';
      toast('Password updated');
    }));
  };

  /* ---------- Quick Log Study Modal ---------- */
  function openQuickLogModal() {
    showModal('Log Focus Study Session', `
      ${field('ql_subj', 'Subject', 'text', 'Self Study')}
      ${field('ql_hrs', 'Hours Studied', 'number', 1.5, 'step="0.25" min="0.25" max="16"')}
      ${field('ql_notes', 'Notes / Topics Covered', 'text', '')}
      <button type="button" class="btn btn-acc w-100 mt-3" id="saveQlBtn">Log Hours</button>
    `);
    $('#saveQlBtn').addEventListener('click', safeAction(async () => {
      await window.API.request('study-logs', 'POST', {
        subject: fv('ql_subj').trim(),
        hours: Number(fv('ql_hrs')),
        notes: fv('ql_notes').trim(),
        log_date: localToday(),
      });
      hideModal();
      toast('Study session logged!');
      if (currentPage === 'dashboard' || currentPage === 'reports') await go(currentPage);
    }));
  }

  /* ---------- Boot ---------- */
  document.addEventListener('DOMContentLoaded', async () => {
    if (localStorage.getItem('sstm_theme')) {
      document.documentElement.dataset.bsTheme = localStorage.getItem('sstm_theme');
    }

    const info = await window.API.detectBackend();
    const badge = $('#backendBadge');
    if (badge) {
      badge.textContent = info.online ? `Server: Flask + ${info.db_type}` : 'Standalone Browser Mode';
    }

    $('#toggleAuthLink').addEventListener('click', e => { e.preventDefault(); toggleRegMode(); });
    $('#fillDemoBtn').addEventListener('click', () => {
      if (regMode) toggleRegMode();
      $('#aemail').value = 'phani@demo.edu';
      $('#apass').value = 'demo123';
    });
    $('#togglePwdBtn').addEventListener('click', () => {
      const inp = $('#apass');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
    $('#authForm').addEventListener('submit', handleAuthSubmit);

    $('#openSideBtn').addEventListener('click', () => $('#side').classList.add('open'));
    $('#closeSideBtn').addEventListener('click', () => $('#side').classList.remove('open'));
    $('#themeBtn').addEventListener('click', () => {
      const h = document.documentElement;
      h.dataset.bsTheme = h.dataset.bsTheme === 'dark' ? 'light' : 'dark';
      localStorage.setItem('sstm_theme', h.dataset.bsTheme);
      go(currentPage);
    });
    $('#quickLogBtn').addEventListener('click', openQuickLogModal);

    if (window.API.getToken()) {
      await startWorkspace();
    }
  });
})();
