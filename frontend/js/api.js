/* Dual-mode API client: uses Flask REST API when running, with seamless LocalStorage offline fallback */
(function (global) {
  'use strict';

  const KEY = 'sstm_academic_v2';
  const TOKEN_KEY = 'sstm_token_v2';
  const AI_KEY_STORAGE = 'sstm_ai_key';
  const AI_PROV_STORAGE = 'sstm_ai_provider';

  const {
    localDateOffset,
    localToday,
    daysBetween,
    parseTopicsFromSyllabus,
    predictPriority,
    buildStudyPlan,
    analyzeNotesLocal,
    explainConceptLocal,
    generateRecommendations,
  } = global.AILocal;

  let backendBase = null; // '' if same origin, 'http://127.0.0.1:5000' if local file/other port, null if offline
  let backendInfo = { checked: false, online: false, db_type: 'localStorage', ai_configured: false };

  function getToken() {
    return localStorage.getItem(TOKEN_KEY) || '';
  }

  function setToken(t) {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  }

  async function detectBackend() {
    if (backendInfo.checked) return backendInfo;
    const candidates = window.location.protocol.startsWith('http')
      ? ['', 'http://127.0.0.1:5000']
      : ['http://127.0.0.1:5000'];

    for (const base of candidates) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 1100);
        const resp = await fetch(`${base}/api/health`, { signal: ctrl.signal });
        clearTimeout(timer);
        if (resp.ok) {
          const data = await resp.json();
          if (data && data.status === 'ok') {
            backendBase = base;
            backendInfo = {
              checked: true,
              online: true,
              db_type: data.db_type || 'sqlite',
              ai_configured: Boolean(data.ai_configured),
            };
            return backendInfo;
          }
        }
      } catch (_) {
        // try next candidate
      }
    }
    backendBase = null;
    backendInfo = { checked: true, online: false, db_type: 'localStorage', ai_configured: false };
    return backendInfo;
  }

  /* ---------- Offline LocalStorage Store ---------- */
  function seedOfflineStore() {
    let id = 0;
    const wrap = obj => ({ id: ++id, student_id: 1, ...obj });
    return {
      users: [
        {
          id: 1,
          name: 'Phani Kumar',
          reg_no: 'DEMO-231FA04001',
          branch: 'CSE - Data Science',
          section: 'A',
          email: 'phani@demo.edu',
          college: 'Vignan Foundation of Science and Technology',
          password: 'demo123',
          is_demo: 1,
        },
      ],
      assignments: [
        { subject: 'Linear Algebra', title: 'Linear Algebra Assignment [DEMO]', description: 'Solve eigenvalue & diagonalization problem set', due_date: localDateOffset(2), priority: 'High', status: 'In Progress', submitted_at: null },
        { subject: 'Engineering Chemistry', title: 'Chemistry Lab Record [DEMO]', description: 'Complete titration & polymer experiment observations', due_date: localDateOffset(5), priority: 'Medium', status: 'Pending', submitted_at: null },
        { subject: 'Programming for Problem Solving', title: 'C Programming Lab Record [DEMO]', description: 'Write and test pointer & file handling programs', due_date: localDateOffset(-1), priority: 'High', status: 'Pending', submitted_at: null },
        { subject: 'Technical English', title: 'Technical Report Draft [DEMO]', description: 'Prepare IEEE-style mini project abstract', due_date: localDateOffset(9), priority: 'Low', status: 'Completed', submitted_at: localToday() },
      ].map(wrap),
      exams: [
        { name: 'Mid-Term I [DEMO]', subject: 'Linear Algebra', exam_date: localDateOffset(10), exam_type: 'Internal', syllabus: 'Eigenvalues, Diagonalization, Cayley-Hamilton Theorem, Vector Spaces', topic_progress: { Eigenvalues: true } },
        { name: 'Mid-Term I [DEMO]', subject: 'Engineering Chemistry', exam_date: localDateOffset(14), exam_type: 'Internal', syllabus: 'Water Technology, Polymers, Electrochemistry, Corrosion', topic_progress: { 'Water Technology': true } },
        { name: 'End Semester [DEMO]', subject: 'Programming for Problem Solving', exam_date: localDateOffset(24), exam_type: 'Semester', syllabus: 'Arrays, Pointers, Dynamic Memory, Structures, File Handling', topic_progress: {} },
        { name: 'Lab Practical [DEMO]', subject: 'C Programming Lab', exam_date: localDateOffset(7), exam_type: 'Practical', syllabus: 'Recursion, Sorting Algorithms, Linked List Basics', topic_progress: {} },
      ].map(wrap),
      tasks: [
        { title: 'Submit C lab observation book [DEMO]', due_date: localDateOffset(0), priority: 'High', done: 0 },
        { title: 'Revise Eigenvalue properties [DEMO]', due_date: localDateOffset(1), priority: 'Medium', done: 0 },
        { title: 'Morning code practice (45 mins) [DEMO]', due_date: localDateOffset(0), priority: 'Low', done: 1 },
        { title: 'Prepare formula sheet for Chemistry [DEMO]', due_date: localDateOffset(3), priority: 'Medium', done: 0 },
        { title: 'Return library reference book [DEMO]', due_date: localDateOffset(-1), priority: 'High', done: 0 },
      ].map(wrap),
      events: [
        { title: 'Technical Seminar: AI in Healthcare [DEMO]', event_date: localDateOffset(4), category: 'Academic', notes: 'Main Auditorium, 10:00 AM' },
        { title: 'Internal Marks Verification [DEMO]', event_date: localDateOffset(11), category: 'Department', notes: 'Verify Mid-1 attendance & marks' },
      ].map(wrap),
      plans: [],
      logs: [-6, -5, -4, -3, -2, -1].map((off, idx) => ({
        id: ++id,
        student_id: 1,
        log_date: localDateOffset(off),
        hours: [2.0, 3.0, 1.5, 3.5, 2.5, 2.0][idx],
        tasks_completed: [1, 2, 1, 3, 2, 1][idx],
        subject: 'General Study',
        notes: 'Demo study session',
      })),
      reports: [],
      nextId: 1000,
    };
  }

  function loadStore() {
    let s;
    try {
      s = JSON.parse(localStorage.getItem(KEY));
    } catch (_) {}
    if (!s || !Array.isArray(s.users)) {
      s = seedOfflineStore();
      saveStore(s);
    }
    return s;
  }

  function saveStore(s) {
    localStorage.setItem(KEY, JSON.stringify(s));
  }

  function fail(msg) {
    throw new Error(msg);
  }

  function requireFields(obj, ...fields) {
    const missing = fields.filter(f => !String(obj[f] ?? '').trim());
    if (missing.length) fail('Missing required field(s): ' + missing.join(', '));
  }

  async function offlineApi(path, method = 'GET', body = null) {
    const S = loadStore();
    const [route, qs] = path.split('?');
    const query = new URLSearchParams(qs || '');
    const seg = route.split('/');
    const b = body || {};

    if (route === 'register') {
      requireFields(b, 'name', 'email', 'password');
      const email = b.email.trim().toLowerCase();
      if (b.password.length < 6) fail('Password must be at least 6 characters');
      if (S.users.find(u => u.email === email)) fail('Email is already registered');
      S.users.push({
        id: ++S.nextId,
        name: b.name.trim(),
        email,
        reg_no: String(b.reg_no || '').trim(),
        branch: String(b.branch || 'CSE - Data Science').trim(),
        section: String(b.section || '').trim(),
        college: String(b.college || '').trim(),
        password: b.password,
        is_demo: 0,
      });
      saveStore(S);
      return { ok: true };
    }

    if (route === 'login') {
      requireFields(b, 'email', 'password');
      const email = b.email.trim().toLowerCase();
      const u = S.users.find(x => x.email === email && x.password === b.password);
      if (!u) fail('Invalid email or password');
      const { password, ...pub } = u;
      return { token: `local-${u.id}`, name: u.name, student: pub };
    }

    const tok = getToken();
    const uid = tok.startsWith('local-') ? Number(tok.slice(6)) : 0;
    const me = S.users.find(u => u.id === uid);
    if (!me) fail('Session expired. Please sign in again.');
    const mine = arr => arr.filter(x => x.student_id === uid);

    if (route === 'profile' && method === 'GET') {
      const { password, ...pub } = me;
      return pub;
    }
    if (route === 'profile' && method === 'PUT') {
      requireFields(b, 'name', 'email');
      const email = b.email.trim().toLowerCase();
      if (S.users.some(u => u.email === email && u.id !== uid)) fail('Email already in use');
      ['name', 'reg_no', 'branch', 'section', 'college'].forEach(k => {
        if (k in b) me[k] = String(b[k] || '').trim();
      });
      me.email = email;
      saveStore(S);
      return { ok: true };
    }
    if (route === 'profile/password' && method === 'PUT') {
      requireFields(b, 'current_password', 'new_password');
      if (b.current_password !== me.password) fail('Current password is incorrect');
      if (b.new_password.length < 6) fail('New password must be at least 6 characters');
      me.password = b.new_password;
      saveStore(S);
      return { ok: true };
    }

    if (seg[0] === 'assignments') {
      if (method === 'GET') {
        return mine(S.assignments)
          .sort((a, b2) => a.due_date.localeCompare(b2.due_date))
          .map(a => {
            const d = daysBetween(a.due_date);
            return { ...a, days_left: d, is_overdue: !['Completed', 'Submitted'].includes(a.status) && d < 0 };
          });
      }
      if (method === 'POST') {
        requireFields(b, 'subject', 'title', 'due_date');
        const status = b.status || 'Pending';
        const row = {
          id: ++S.nextId,
          student_id: uid,
          subject: b.subject.trim(),
          title: b.title.trim(),
          description: String(b.description || '').trim(),
          due_date: b.due_date,
          priority: b.priority || 'Medium',
          status,
          submitted_at: ['Completed', 'Submitted'].includes(status) ? localToday() : null,
        };
        S.assignments.push(row);
        saveStore(S);
        return { id: row.id };
      }
      const row = S.assignments.find(x => x.id === Number(seg[1]) && x.student_id === uid);
      if (!row) fail('Assignment not found');
      if (method === 'PUT') {
        ['subject', 'title', 'description', 'due_date', 'priority', 'status'].forEach(k => {
          if (k in b) row[k] = String(b[k] ?? '').trim();
        });
        row.submitted_at = ['Completed', 'Submitted'].includes(row.status) ? (row.submitted_at || localToday()) : null;
      } else if (method === 'DELETE') {
        S.assignments.splice(S.assignments.indexOf(row), 1);
      }
      saveStore(S);
      return { ok: true };
    }

    if (seg[0] === 'exams') {
      if (method === 'GET') {
        return mine(S.exams)
          .sort((a, b2) => a.exam_date.localeCompare(b2.exam_date))
          .map(x => {
            const topics = String(x.syllabus || '').split(',').map(t => t.trim()).filter(Boolean);
            const prog = x.topic_progress || {};
            const topic_progress = {};
            topics.forEach(t => { topic_progress[t] = Boolean(prog[t]); });
            const doneCount = Object.values(topic_progress).filter(Boolean).length;
            return {
              ...x,
              days_left: daysBetween(x.exam_date),
              topic_progress,
              syllabus_pct: topics.length ? Math.round((100 * doneCount) / topics.length) : 0,
            };
          });
      }
      if (method === 'POST') {
        requireFields(b, 'name', 'subject', 'exam_date');
        const row = {
          id: ++S.nextId,
          student_id: uid,
          name: b.name.trim(),
          subject: b.subject.trim(),
          exam_date: b.exam_date,
          exam_type: b.exam_type || 'Internal',
          syllabus: String(b.syllabus || '').trim(),
          topic_progress: b.topic_progress || {},
        };
        S.exams.push(row);
        saveStore(S);
        return { id: row.id };
      }
      const row = S.exams.find(x => x.id === Number(seg[1]) && x.student_id === uid);
      if (!row) fail('Exam not found');
      if (method === 'PUT') {
        ['name', 'subject', 'exam_date', 'exam_type', 'syllabus'].forEach(k => {
          if (k in b) row[k] = String(b[k] ?? '').trim();
        });
        if ('topic_progress' in b) row.topic_progress = b.topic_progress || {};
      } else if (method === 'DELETE') {
        S.exams.splice(S.exams.indexOf(row), 1);
      }
      saveStore(S);
      return { ok: true };
    }

    if (seg[0] === 'tasks') {
      if (method === 'GET') {
        return mine(S.tasks)
          .sort((a, b2) => a.due_date.localeCompare(b2.due_date))
          .map(t => ({ ...t, days_left: daysBetween(t.due_date) }));
      }
      if (method === 'POST') {
        requireFields(b, 'title', 'due_date');
        const row = {
          id: ++S.nextId,
          student_id: uid,
          title: b.title.trim(),
          due_date: b.due_date,
          priority: b.priority || 'Medium',
          done: b.done ? 1 : 0,
        };
        S.tasks.push(row);
        saveStore(S);
        return { id: row.id };
      }
      const row = S.tasks.find(x => x.id === Number(seg[1]) && x.student_id === uid);
      if (!row) fail('Task not found');
      if (method === 'PUT') {
        const wasDone = Boolean(row.done);
        if ('title' in b) row.title = String(b.title).trim();
        if ('due_date' in b) row.due_date = b.due_date;
        if ('priority' in b) row.priority = b.priority;
        if ('done' in b) row.done = b.done ? 1 : 0;
        if (row.done && !wasDone) {
          S.logs.push({ id: ++S.nextId, student_id: uid, log_date: localToday(), hours: 0, tasks_completed: 1, subject: '', notes: row.title });
        }
      } else if (method === 'DELETE') {
        S.tasks.splice(S.tasks.indexOf(row), 1);
      }
      saveStore(S);
      return { ok: true };
    }

    if (seg[0] === 'events') {
      if (method === 'GET') {
        return mine(S.events).sort((a, b2) => a.event_date.localeCompare(b2.event_date));
      }
      if (method === 'POST') {
        requireFields(b, 'title', 'event_date');
        const row = {
          id: ++S.nextId,
          student_id: uid,
          title: b.title.trim(),
          event_date: b.event_date,
          category: b.category || 'Academic',
          notes: String(b.notes || '').trim(),
        };
        S.events.push(row);
        saveStore(S);
        return { id: row.id };
      }
      const row = S.events.find(x => x.id === Number(seg[1]) && x.student_id === uid);
      if (!row) fail('Event not found');
      if (method === 'DELETE') S.events.splice(S.events.indexOf(row), 1);
      saveStore(S);
      return { ok: true };
    }

    if (route === 'planner/generate' && method === 'POST') {
      requireFields(b, 'subject', 'exam_date');
      if (!(b.topics || []).length) fail('Add at least one topic');
      const hours = Number(b.hours ?? 2);
      const prep = Number(b.prep ?? 30);
      if (!(hours >= 0.5 && hours <= 16 && prep >= 0 && prep <= 100)) fail('Hours must be 0.5-16 and preparation 0-100');
      const sessions = buildStudyPlan(b.exam_date, hours, prep, b.topics).map(s => ({ ...s, id: ++S.nextId }));
      if (b.plan_id) S.plans = S.plans.filter(p => !(p.id === Number(b.plan_id) && p.student_id === uid));
      const plan = { id: ++S.nextId, student_id: uid, subject: b.subject.trim(), exam_date: b.exam_date, hours_per_day: hours, preparation: prep, sessions };
      S.plans.push(plan);
      saveStore(S);
      return { plan_id: plan.id, sessions, mode: 'rule_based' };
    }

    if (route === 'planner' && method === 'GET') {
      return mine(S.plans)
        .sort((a, b2) => a.exam_date.localeCompare(b2.exam_date))
        .map(p => ({ ...p, sessions: p.sessions.slice().sort((a, b2) => a.day_date.localeCompare(b2.day_date) || a.id - b2.id) }));
    }

    if (seg[0] === 'planner' && method === 'DELETE') {
      S.plans = S.plans.filter(p => !(p.id === Number(seg[1]) && p.student_id === uid));
      saveStore(S);
      return { ok: true };
    }

    if (seg[0] === 'sessions' && method === 'PUT') {
      let target = null;
      let parentPlan = null;
      mine(S.plans).forEach(pl => pl.sessions.forEach(s => {
        if (s.id === Number(seg[1])) { target = s; parentPlan = pl; }
      }));
      if (!target) fail('Study session not found');
      const wasDone = Boolean(target.done);
      if ('topic' in b) target.topic = String(b.topic).trim();
      if ('day_date' in b) target.day_date = b.day_date;
      if ('hours' in b) target.hours = Number(b.hours) || target.hours;
      if ('done' in b) target.done = b.done ? 1 : 0;
      if (target.done && !wasDone) {
        S.logs.push({ id: ++S.nextId, student_id: uid, log_date: localToday(), hours: target.hours, tasks_completed: 1, subject: parentPlan.subject, notes: target.topic });
      }
      saveStore(S);
      return { ok: true };
    }

    if (route === 'study-logs' && method === 'POST') {
      const hours = Number(b.hours || 0);
      if (!(hours >= 0.25 && hours <= 16)) fail('Hours must be between 0.25 and 16');
      const row = {
        id: ++S.nextId,
        student_id: uid,
        log_date: b.log_date || localToday(),
        hours,
        tasks_completed: Number(b.tasks_completed || 0),
        subject: String(b.subject || 'Self Study').trim(),
        notes: String(b.notes || '').trim(),
      };
      S.logs.push(row);
      saveStore(S);
      return { id: row.id };
    }

    if (route === 'suggest-priority') {
      return predictPriority(query.get('due_date'));
    }

    if (route === 'notifications') {
      const alerts = [];
      mine(S.assignments).forEach(a => {
        if (['Completed', 'Submitted'].includes(a.status)) return;
        const d = daysBetween(a.due_date);
        if (d < 0) alerts.push({ message: `Overdue assignment: ${a.title} (${a.subject}) was due ${-d} day(s) ago`, level: 'danger' });
        else if (d <= 3) alerts.push({ message: `Assignment deadline in ${d} day(s): ${a.title} (${a.subject})`, level: 'warning' });
      });
      mine(S.exams).forEach(x => {
        const d = daysBetween(x.exam_date);
        if (d >= 0 && d <= 7) alerts.push({ message: `Exam in ${d} day(s): ${x.subject} – ${x.name} (${x.exam_type})`, level: d <= 2 ? 'danger' : 'warning' });
      });
      mine(S.tasks).forEach(t => {
        if (t.done) return;
        const d = daysBetween(t.due_date);
        if (d < 0) alerts.push({ message: `Overdue daily task: ${t.title}`, level: 'danger' });
        else if (d === 0) alerts.push({ message: `Task due today: ${t.title}`, level: 'info' });
      });
      mine(S.plans).forEach(p => {
        p.sessions.filter(s => s.day_date === localToday() && !s.done).forEach(s => {
          alerts.push({ message: `Study session today: ${p.subject} – ${s.topic} (${s.hours}h)`, level: 'info' });
        });
      });
      const ord = { danger: 0, warning: 1, info: 2 };
      return alerts.sort((a, b2) => ord[a.level] - ord[b2.level]);
    }

    if (route === 'stats') {
      const A = mine(S.assignments);
      const T = mine(S.tasks);
      const X = mine(S.exams).filter(x => daysBetween(x.exam_date) >= 0).map(x => ({ ...x, days_left: daysBetween(x.exam_date) })).sort((a, b2) => a.exam_date.localeCompare(b2.exam_date));
      const P = mine(S.plans);
      const L = mine(S.logs);
      const todayS = localToday();

      const doneA = A.filter(a => ['Completed', 'Submitted'].includes(a.status));
      const overdueA = A.filter(a => !['Completed', 'Submitted'].includes(a.status) && daysBetween(a.due_date) < 0);
      const doneT = T.filter(t => t.done);
      const overdueT = T.filter(t => !t.done && daysBetween(t.due_date) < 0);

      const tot = A.length + T.length;
      const completion = tot ? Math.round((100 * (doneA.length + doneT.length)) / tot) : 0;
      const assignPct = A.length ? Math.round((100 * doneA.length) / A.length) : 0;

      const allSessions = P.flatMap(pl => pl.sessions.map(s => ({ ...s, subject: pl.subject })));
      const todaySessions = allSessions.filter(s => s.day_date === todayS);
      const loggedToday = L.filter(l => l.log_date === todayS).reduce((acc, l) => acc + Number(l.hours || 0), 0);
      const plannedToday = todaySessions.reduce((acc, s) => acc + Number(s.hours || 0), 0);
      const studyHoursToday = Number(Math.max(loggedToday, plannedToday).toFixed(2));
      const totalStudyHours = Number(L.reduce((acc, l) => acc + Number(l.hours || 0), 0).toFixed(2));

      const subject_progress = P.map(pl => ({
        subject: pl.subject,
        pct: pl.sessions.length ? Math.round((100 * pl.sessions.filter(s => s.done).length) / pl.sessions.length) : 0,
      }));

      const activeDates = new Set(L.filter(l => l.hours > 0 || l.tasks_completed > 0).map(l => l.log_date));
      const weekly = [6, 5, 4, 3, 2, 1, 0].map(off => {
        const day = localDateOffset(-off);
        const dl = L.filter(l => l.log_date === day);
        return {
          day,
          hours: Number(dl.reduce((a, x) => a + Number(x.hours || 0), 0).toFixed(2)),
          tasks: dl.reduce((a, x) => a + Number(x.tasks_completed || 0), 0),
        };
      });

      let streak = 0;
      let cursor = activeDates.has(todayS) ? 0 : -1;
      while (activeDates.has(localDateOffset(cursor))) {
        streak++;
        cursor--;
      }

      const sessionPct = allSessions.length ? Math.round((100 * allSessions.filter(s => s.done).length) / allSessions.length) : completion;
      const onTimeRatio = A.length ? Math.round((100 * Math.max(0, A.length - overdueA.length)) / A.length) : 100;
      const streakScore = Math.min(100, streak * 20);
      const productivityScore = Math.round(0.35 * completion + 0.25 * sessionPct + 0.25 * onTimeRatio + 0.15 * streakScore);

      const deadlines = A.filter(a => !['Completed', 'Submitted'].includes(a.status))
        .sort((a, b2) => a.due_date.localeCompare(b2.due_date))
        .slice(0, 5)
        .map(a => ({ ...a, days_left: daysBetween(a.due_date) }));

      const statsObj = {
        total_assignments: A.length,
        pending: A.length - doneA.length,
        completed: doneA.length,
        overdue_assignments: overdueA.length,
        assignment_completion_pct: assignPct,
        completed_tasks: doneT.length,
        pending_tasks: T.length - doneT.length,
        overdue_tasks: overdueT.length,
        upcoming_exams: X.length,
        next_exam: X[0] || null,
        completion,
        study_hours_today: studyHoursToday,
        total_study_hours: totalStudyHours,
        streak_days: streak,
        productivity_score: productivityScore,
        today_sessions: todaySessions,
        subject_progress,
        weekly,
        deadlines,
      };
      statsObj.recommendations = generateRecommendations(statsObj);
      return statsObj;
    }

    if (route === 'reports/snapshot' && method === 'POST') {
      const st = await offlineApi('stats', 'GET');
      const snap = {
        id: ++S.nextId,
        student_id: uid,
        report_date: localToday(),
        assignment_completion_pct: st.assignment_completion_pct,
        productivity_score: st.productivity_score,
        total_study_hours: st.total_study_hours,
        streak_days: st.streak_days,
      };
      S.reports.unshift(snap);
      saveStore(S);
      return snap;
    }

    if (route === 'reports/history' && method === 'GET') {
      return mine(S.reports).slice(0, 10);
    }

    if (route === 'ai/detect-topics') {
      return { topics: parseTopicsFromSyllabus(b.syllabus || ''), mode: 'rule_based' };
    }

    if (route === 'ai/analyze-notes') {
      if (String(b.notes || '').trim().length < 40) fail('Paste at least 40 characters of notes');
      const base = analyzeNotesLocal(b.notes);
      const llm = await callBrowserLlm(
        `Analyze these B.Tech study notes and return JSON with keys summary (array of 4 strings), keywords (array of up to 8 terms), flashcards (array of {q, a}), exam_questions (array of {type, question}):\n\n${b.notes.slice(0, 4000)}`
      );
      if (llm) {
        try {
          const parsed = JSON.parse(llm.text.replace(/^```(?:json)?\s*|\s*```$/gm, '').trim());
          return {
            mode: 'ai_api',
            mode_label: `Live AI API (${llm.provider})`,
            summary: parsed.summary || base.summary,
            keywords: parsed.keywords || base.keywords,
            flashcards: parsed.flashcards || base.flashcards,
            exam_questions: parsed.exam_questions || base.exam_questions,
            revision_tasks: base.revision_tasks,
          };
        } catch (_) {
          return { ...base, mode: 'ai_api', mode_label: `Live AI API (${llm.provider})`, summary: llm.text.split('\n').filter(Boolean).slice(0, 6) };
        }
      }
      return base;
    }

    if (route === 'ai/explain') {
      requireFields(b, 'concept');
      const llm = await callBrowserLlm(
        `Explain the B.Tech engineering concept "${b.concept}" clearly with: 1) Definition, 2) Key formula/steps, 3) Exam tip.${b.context ? '\nContext:\n' + b.context.slice(0, 1500) : ''}`
      );
      if (llm) {
        return { mode: 'ai_api', mode_label: `Live AI API (${llm.provider})`, concept: b.concept, explanation: llm.text };
      }
      return explainConceptLocal(b.concept, b.context || '');
    }

    if (route === 'ai/weekly-coach') {
      const st = await offlineApi('stats', 'GET');
      const llm = await callBrowserLlm(
        `Give 4 concise weekly study recommendations for a B.Tech student with ${st.completed}/${st.total_assignments} assignments done, ${st.overdue_assignments} overdue, ${st.total_study_hours}h studied, streak ${st.streak_days}d, productivity ${st.productivity_score}/100.`
      );
      if (llm) {
        return {
          mode: 'ai_api',
          mode_label: `Live AI API (${llm.provider})`,
          insights: llm.text.split('\n').map(s => s.replace(/^[-•*\d.)\s]+/, '').trim()).filter(Boolean).slice(0, 5),
        };
      }
      return {
        mode: 'rule_based',
        mode_label: 'Rule-Based Academic Coach (Offline)',
        insights: (st.recommendations || []).map(r => `${r.title}: ${r.detail}`),
      };
    }

    fail('Endpoint not found');
  }

  async function callBrowserLlm(prompt) {
    const key = (localStorage.getItem(AI_KEY_STORAGE) || '').trim();
    if (!key) return null;
    let prov = (localStorage.getItem(AI_PROV_STORAGE) || '').trim().toLowerCase();
    if (!prov) prov = key.startsWith('sk-ant-') ? 'anthropic' : (key.startsWith('AIza') || key.startsWith('AQ.')) ? 'gemini' : 'openai';
    try {
      if (prov === 'anthropic') {
        const r = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
          body: JSON.stringify({ model: 'claude-3-5-sonnet-latest', max_tokens: 900, messages: [{ role: 'user', content: prompt }] }),
        });
        const j = await r.json();
        const text = j.content?.[0]?.text;
        return text ? { text, provider: 'Anthropic Claude' } : null;
      }
      if (prov === 'gemini') {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(key)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
        });
        const j = await r.json();
        const text = j.candidates?.[0]?.content?.parts?.[0]?.text;
        return text ? { text, provider: 'Google Gemini' } : null;
      }
      const r = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: prompt }], max_tokens: 900 }),
      });
      const j = await r.json();
      const text = j.choices?.[0]?.message?.content;
      return text ? { text, provider: 'OpenAI' } : null;
    } catch (_) {
      return null;
    }
  }

  /* ---------- Public API Function ---------- */
  async function request(path, method = 'GET', body = null) {
    const info = await detectBackend();
    if (!info.online) {
      return offlineApi(path, method, body);
    }

    const headers = { 'Content-Type': 'application/json' };
    const tok = getToken();
    if (tok && !tok.startsWith('local-')) {
      headers.Authorization = `Bearer ${tok}`;
    }
    const aiKey = localStorage.getItem(AI_KEY_STORAGE);
    const aiProv = localStorage.getItem(AI_PROV_STORAGE);
    if (aiKey) headers['X-AI-Key'] = aiKey;
    if (aiProv) headers['X-AI-Provider'] = aiProv;

    const resp = await fetch(`${backendBase}/api/${path}`, {
      method,
      headers,
      body: body && method !== 'GET' ? JSON.stringify(body) : undefined,
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      if (resp.status === 401 && path !== 'login' && path !== 'register') {
        setToken('');
        if (typeof global.onSessionExpired === 'function') global.onSessionExpired();
      }
      throw new Error(data.error || `Request failed (${resp.status})`);
    }
    return data;
  }

  global.API = {
    detectBackend,
    request,
    getToken,
    setToken,
    getBackendInfo: () => backendInfo,
    getAiConfig: () => ({
      key: localStorage.getItem(AI_KEY_STORAGE) || '',
      provider: localStorage.getItem(AI_PROV_STORAGE) || 'gemini',
    }),
    setAiConfig: (key, provider) => {
      if (key) localStorage.setItem(AI_KEY_STORAGE, key.trim());
      else localStorage.removeItem(AI_KEY_STORAGE);
      if (provider) localStorage.setItem(AI_PROV_STORAGE, provider.trim());
      else localStorage.removeItem(AI_PROV_STORAGE);
    },
  };
})(window);
