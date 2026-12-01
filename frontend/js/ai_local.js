/* Local deterministic NLP / Rule-based engine + date helpers (used in offline mode & shared UI utilities) */
(function (global) {
  'use strict';

  const DIFFW = { Easy: 1, Medium: 2, Hard: 3 };
  const DIFF_ORDER = { Easy: 0, Medium: 1, Hard: 2 };
  const STOP_WORDS = new Set(
    'the a an and or of to in on for with is are was were be been being it its this that these those as at by from which can will has have had not but also into their there than then such when where how what why who all any each more most other some only very using used use'.split(' ')
  );

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function localDateOffset(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function localToday() {
    return localDateOffset(0);
  }

  function parseUtcDayMs(isoStr) {
    const parts = String(isoStr || '').split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return NaN;
    return Date.UTC(parts[0], parts[1] - 1, parts[2]);
  }

  function daysBetween(targetIso, baseIso = localToday()) {
    const t = parseUtcDayMs(targetIso);
    const b = parseUtcDayMs(baseIso);
    if (isNaN(t) || isNaN(b)) return NaN;
    return Math.round((t - b) / 86400000);
  }

  function classifyTopicDifficulty(name) {
    const s = String(name || '');
    if (/theorem|proof|deriv|advanced|transform|differential|optimi|algorithm|complex|cayley|eigen|dynamic|recursion|pointer|electro|quantum|laplace|fourier/i.test(s)) {
      return 'Hard';
    }
    if (/intro|basic|overview|definition|grammar|letters|history|fundamentals|types/i.test(s)) {
      return 'Easy';
    }
    return 'Medium';
  }

  function parseTopicsFromSyllabus(syllabus) {
    return String(syllabus || '')
      .split(/[,;\n•]+/)
      .map(s => s.trim())
      .filter(s => s.length > 2)
      .map(name => ({ name, difficulty: classifyTopicDifficulty(name) }));
  }

  function predictPriority(dueDate) {
    const d = daysBetween(dueDate);
    if (isNaN(d)) return { priority: 'Medium', days_left: null, reason: 'Select a valid due date' };
    if (d < 0) return { priority: 'High', days_left: d, reason: `Overdue by ${-d} day(s)` };
    if (d <= 3) return { priority: 'High', days_left: d, reason: `Due in ${d} day(s) (urgent)` };
    if (d <= 7) return { priority: 'Medium', days_left: d, reason: `Due in ${d} day(s)` };
    return { priority: 'Low', days_left: d, reason: `Due in ${d} day(s)` };
  }

  function buildStudyPlan(examDate, hoursPerDay, prepPct, topics) {
    const n = daysBetween(examDate);
    if (isNaN(n) || n < 1) throw new Error('Exam date must be at least 1 day in the future');

    const pending = (topics || [])
      .filter(t => !t.done)
      .slice()
      .sort((a, b) => (DIFF_ORDER[a.difficulty] ?? 1) - (DIFF_ORDER[b.difficulty] ?? 1));

    const studyDays = Math.max(n - 1, 1);
    const slots = [];

    if (pending.length) {
      const prepFactor = 1 + (100 - Math.max(0, Math.min(100, prepPct))) / 100;
      const weights = pending.map(t => (DIFFW[t.difficulty] || 2) * prepFactor);
      const reserve = studyDays > pending.length ? 1 : 0;
      const avail = Math.max(studyDays - reserve, 1);
      const totalW = weights.reduce((a, b) => a + b, 0) || 1;
      const alloc = weights.map(w => Math.max(1, Math.round((avail * w) / totalW)));

      while (alloc.reduce((a, b) => a + b, 0) > avail && Math.max(...alloc) > 1) {
        alloc[alloc.indexOf(Math.max(...alloc))]--;
      }

      pending.forEach((t, i) => {
        const diff = t.difficulty || 'Medium';
        for (let p = 0; p < alloc[i]; p++) {
          slots.push({
            topic: alloc[i] > 1 ? `${t.name} (part ${p + 1}/${alloc[i]})` : t.name,
            difficulty: diff,
            kind: 'topic',
          });
        }
      });

      if (reserve) {
        slots.push({
          topic: 'Solved Problems & Previous Year Papers',
          difficulty: 'Hard',
          kind: 'practice',
        });
      }
    }

    const out = slots.slice(0, studyDays).map((slot, idx) => ({
      day_date: localDateOffset(idx),
      topic: slot.topic,
      difficulty: slot.difficulty,
      hours: Number(hoursPerDay),
      kind: slot.kind,
      done: 0,
    }));

    const examDt = new Date(parseUtcDayMs(examDate) - 86400000);
    const revDate = `${examDt.getUTCFullYear()}-${pad2(examDt.getUTCMonth() + 1)}-${pad2(examDt.getUTCDate())}`;
    out.push({
      day_date: revDate,
      topic: 'Full Syllabus Revision & Mock Practice Test',
      difficulty: 'Hard',
      hours: Number(hoursPerDay),
      kind: 'revision',
      done: 0,
    });

    return out;
  }

  function tokenize(text) {
    return (String(text || '').toLowerCase().match(/[a-z][a-z\-]{2,}/g) || []).filter(w => !STOP_WORDS.has(w));
  }

  function splitSentences(text) {
    const cleaned = String(text || '').replace(/\s+/g, ' ').trim();
    return (cleaned.match(/[^.!?]+[.!?]?/g) || []).map(s => s.trim()).filter(s => s.length > 20);
  }

  function analyzeNotesLocal(notes) {
    const sents = splitSentences(notes);
    const words = tokenize(notes);
    const freq = {};
    words.forEach(w => { freq[w] = (freq[w] || 0) + 1; });

    const scored = sents.map((s, i) => {
      const toks = tokenize(s);
      const score = toks.reduce((sum, t) => sum + (freq[t] || 0), 0) / Math.sqrt(Math.max(toks.length, 1));
      return { s, i, score };
    });

    const summary = scored
      .slice()
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .sort((a, b) => a.i - b.i)
      .map(x => x.s);

    const keywords = Object.entries(freq)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 8)
      .map(x => x[0]);

    const flashcards = [];
    for (const sent of sents) {
      const m = sent.match(/^(.{3,65}?)\s+(is|are|means|refers to|states that|represents)\s+(.+)$/i);
      if (m) {
        const subj = m[1].trim();
        const verb = m[2].toLowerCase();
        const q = ['means', 'refers to', 'states that', 'represents'].includes(verb)
          ? `What does ${subj} mean or state?`
          : `What ${verb === 'are' ? 'are' : 'is'} ${subj}?`;
        flashcards.push({ q, a: m[3].trim() });
      }
      if (flashcards.length >= 5) break;
    }

    const exam_questions = [];
    keywords.slice(0, 3).forEach(kw => {
      exam_questions.push({
        type: 'Short Answer (2 Marks)',
        question: `Define ${kw} and state its primary role in this topic.`,
      });
    });
    if (keywords.length >= 2) {
      exam_questions.push({
        type: 'Descriptive (5 Marks)',
        question: `Explain the relationship between ${keywords[0]} and ${keywords[1]} with a suitable example.`,
      });
    }
    if (sents.length) {
      exam_questions.push({
        type: 'Application / Analysis (10 Marks)',
        question: `Discuss the core principles summarized in: "${sents[0].slice(0, 90)}..." and illustrate its engineering application.`,
      });
    }

    return {
      mode: 'rule_based',
      mode_label: 'Built-in Extractive NLP Engine (Offline / Rule-Based)',
      summary: summary.length ? summary : [notes.slice(0, 200)],
      keywords,
      flashcards,
      exam_questions,
      revision_tasks: keywords.slice(0, 3).map(k => `Revise concept: ${k}`),
    };
  }

  function explainConceptLocal(concept, context = '') {
    const matching = splitSentences(context).filter(s => s.toLowerCase().includes(concept.toLowerCase()));
    const core = matching.length
      ? matching.slice(0, 2).join(' ')
      : `No live AI API key is active in offline mode, so this is a structured study guide for "${concept}" rather than a generative textbook answer.`;
    return {
      mode: 'rule_based',
      mode_label: 'Rule-Based Concept Guide (Connect backend or add AI key for live LLM answers)',
      concept,
      explanation:
        `Core Concept: ${concept}\n${core}\n\n` +
        `Recommended 3-Step Mastery Approach:\n` +
        `1. Definition & Notation: Write a 2-line formal definition and list all variables/units for "${concept}".\n` +
        `2. Worked Example: Solve 2 standard problems (1 direct formula application, 1 edge case).\n` +
        `3. Self-Test: Recall the derivation or algorithm steps from memory in under 3 minutes.`,
    };
  }

  function generateRecommendations(stats) {
    const recs = [];
    if ((stats.overdue_assignments || 0) > 0 || (stats.overdue_tasks || 0) > 0) {
      recs.push({
        type: 'urgent',
        title: 'Clear overdue backlog first',
        detail: `You have ${stats.overdue_assignments} overdue assignment(s) and ${stats.overdue_tasks} overdue task(s). Finish the highest-priority overdue item before starting new topics.`,
      });
    }
    if (stats.next_exam && stats.next_exam.days_left <= 7) {
      recs.push({
        type: 'exam',
        title: `Exam sprint: ${stats.next_exam.subject} in ${stats.next_exam.days_left} day(s)`,
        detail: 'Focus 70% of today’s study time on Hard syllabus topics and solve at least one previous question paper.',
      });
    }
    const pendingToday = (stats.today_sessions || []).filter(s => !s.done);
    if (pendingToday.length) {
      recs.push({
        type: 'schedule',
        title: `${pendingToday.length} planned study session(s) left today`,
        detail: `Next up: ${pendingToday[0].subject} — ${pendingToday[0].topic} (${pendingToday[0].hours}h).`,
      });
    } else if (!(stats.today_sessions || []).length) {
      recs.push({
        type: 'planner',
        title: 'Generate a study timetable for your next exam',
        detail: 'You have no scheduled study sessions for today. Open AI Study Planner to allocate daily blocks.',
      });
    }
    const weak = (stats.subject_progress || []).filter(x => x.pct < 50).sort((a, b) => a.pct - b.pct);
    if (weak.length) {
      recs.push({
        type: 'subject',
        title: `Boost preparation in ${weak[0].subject} (${weak[0].pct}%)`,
        detail: `${weak[0].subject} currently has the lowest completion rate. Schedule an extra 1-hour revision block this week.`,
      });
    }
    if ((stats.streak_days || 0) >= 3) {
      recs.push({
        type: 'consistency',
        title: `Keep your ${stats.streak_days}-day study streak alive!`,
        detail: 'Logging even a 30-minute focused session today preserves your consistency momentum.',
      });
    } else {
      recs.push({
        type: 'consistency',
        title: 'Build a 3-day study consistency habit',
        detail: 'Complete a study session or log study hours daily to boost your Academic Productivity Score.',
      });
    }
    return recs.slice(0, 4);
  }

  global.AILocal = {
    localDateOffset,
    localToday,
    daysBetween,
    classifyTopicDifficulty,
    parseTopicsFromSyllabus,
    predictPriority,
    buildStudyPlan,
    analyzeNotesLocal,
    explainConceptLocal,
    generateRecommendations,
  };
})(window);
