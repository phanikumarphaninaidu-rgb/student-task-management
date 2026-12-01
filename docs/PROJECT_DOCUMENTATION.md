# Project Documentation: Smart Student Task Manager – AI-Based Academic Planner

## 1. Introduction & Problem Statement

Engineering (B.Tech) students juggle multiple concurrent academic commitments every semester: lab records, theory assignments, mid-term/internal examinations, practical viva exams, end-semester exams, and daily self-study goals. Managing these across scattered notes, WhatsApp announcements, and static calendars frequently leads to missed deadlines, poor syllabus coverage, and last-minute exam cramming.

**Smart Student Task Manager – AI-Based Academic Planner** solves this by unifying task tracking, deadline prediction, syllabus progress monitoring, rule-based intelligent study scheduling, and AI-assisted note summarization inside one responsive web platform.

---

## 2. Project Objectives

- Reduce missed assignment and task deadlines through automatic overdue detection and prioritized alerts.
- Provide a unified dashboard reflecting live academic completion, exam countdowns, study hours, consistency streaks, and an Academic Productivity Score.
- Generate balanced daily study timetables weighted by topic difficulty and current student preparation level.
- Support real AI API integration (Google Gemini / OpenAI / Anthropic) for note summarization, flashcard creation, exam-oriented question generation, and concept explanations, while maintaining a deterministic rule-based NLP fallback when offline.
- Ensure strict multi-user privacy by isolating every record by `student_id` and separating `[DEMO]` sample records from real student accounts.

---

## 3. Module Breakdown

| Module | Key Responsibilities | Implementation |
|---|---|---|
| **1. Authentication & Profile** | Registration, login, logout, password hashing (`pbkdf2:sha256`), HMAC bearer tokens, profile & password update | `backend/auth.py`, `backend/app.py`, `frontend/js/app.js` |
| **2. Student Dashboard** | 8 live KPI cards, completion & weekly productivity Chart.js graphs, upcoming deadlines, today's schedule, personalized recommendations | `/api/stats`, `Pages.dashboard` |
| **3. Assignment Management** | CRUD, search, priority/status/overdue filtering, deadline sorting, smart priority prediction, submission timestamps | `/api/assignments`, `/api/suggest-priority`, `Pages.assignments` |
| **4. Examination Management** | `Internal`, `Semester`, `Practical` categorization, countdowns, 7-day warning badges, interactive syllabus topic checklist | `/api/exams`, `Pages.exams` |
| **5. AI Study Planner** | Difficulty-weighted timetable generation (`Easy=1`, `Medium=2`, `Hard=3`), practice & revision day allocation, session completion & hour logging | `build_study_plan`, `/api/planner/*`, `Pages.planner` |
| **6. AI Study Assistant** | Syllabus topic auto-detection, notes upload/paste analysis (summary, keywords, flashcards, 2M/5M/10M questions), concept explainer | `backend/ai_engine.py`, `/api/ai/*`, `Pages.assistant` |
| **7. Daily Tasks & Reminders** | Grouped view (Overdue, Today, Tomorrow, Upcoming), add/edit/delete, completion logs | `/api/tasks`, `Pages.tasks` |
| **8. Academic Calendar** | Monthly calendar grid merging assignments, exams, tasks, study sessions, and custom events; day agenda modal | `/api/events`, `Pages.calendar` |
| **9. Notifications** | Severity-sorted alerts (`danger`, `warning`, `info`), live sidebar badge, optional Desktop Notifications API | `/api/notifications`, `Pages.notifications` |
| **10. Progress Reports** | Subject-wise preparation bar chart, weekly productivity chart, AI Study Coach, DB snapshots, CSV & printable PDF export | `/api/reports/*`, `/api/ai/weekly-coach`, `Pages.reports` |

---

## 4. Transparency: Live AI API vs. Rule-Based Intelligence

To ensure academic integrity and avoid misleading "fake AI" claims, every intelligent feature clearly labels its execution engine:

1. **Rule-Based / Algorithmic Intelligence (`mode: "rule_based"`)**:
   - **Smart Priority Prediction**: Computes remaining days to deadline (`<= 3 days` or overdue → `High`, `4–7 days` → `Medium`, `> 7 days` → `Low`).
   - **Weighted Study Timetable Generator**: Allocates available study days proportionally to `(difficulty_weight * (1 + (100 - prep_pct)/100))`, sorts foundational topics first, reserves practice problem days, and places a full revision & mock test on the day prior to the exam.
   - **Extractive NLP Notes Fallback**: Scores sentences by non-stopword term frequency, extracts top keywords, matches definition patterns (`is/are/means/refers to`) into flashcards, and builds structured 2M/5M/10M question templates.
2. **Live Generative AI API (`mode: "ai_api"`)**:
   - When `AI_API_KEY` is configured in `backend/.env` (or supplied in browser AI Key Settings), `backend/ai_engine.py` dispatches prompts to **Google Gemini**, **OpenAI**, or **Anthropic** for abstractive summaries, custom flashcards, exam questions, concept explanations, and weekly study coaching.
   - If the network is unavailable or the API returns an error, the system gracefully falls back to `rule_based` mode and updates the UI badge accordingly.

---

## 5. Advanced Innovations

1. **Academic Productivity Score (0–100)**:
   $$\text{Score} = 0.35 \times \text{Completion\%} + 0.25 \times \text{SessionAdherence\%} + 0.25 \times \text{OnTimeRatio\%} + 0.15 \times \min(100, 20 \times \text{StreakDays})$$
2. **Study Consistency Streak**: Counts consecutive days (ending today or yesterday) with logged study hours or completed tasks.
3. **Interactive Syllabus Tracker**: Lets students check off individual comma-separated exam syllabus topics directly on exam cards and feeds incomplete topics straight into the study planner.
4. **Printable PDF Academic Report**: Uses dedicated `@media print` CSS layout (`#printReport`) to export a clean, formatted academic report via the browser's Print-to-PDF engine without requiring heavy external PDF binaries.
