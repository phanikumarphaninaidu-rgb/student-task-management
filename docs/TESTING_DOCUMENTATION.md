# Testing Documentation

## 1. Test Strategy

Testing covers three layers:
1. **Automated Backend API & Business Logic Tests** (`backend/tests/test_api.py`): Uses Flask's test client against isolated temporary SQLite databases to verify authentication, student data isolation, input validation, CRUD operations, overdue/countdown calculations, study planner scheduling, study hour logging, productivity score calculation, and rule-based AI fallbacks.
2. **Frontend Static & Integration Verification**: Syntax validation and end-to-end UI workflow verification across light/dark modes, responsive viewports, and print-to-PDF layout.
3. **Security & Isolation Checks**: Verifies password hashing (`pbkdf2:sha256`), signed token rejection on tampering/missing headers, and strict isolation between demo account (`phani@demo.edu`) and real student registrations.

---

## 2. Test Case Matrix

| ID | Module | Test Scenario | Expected Result | Automated Ref |
|---|---|---|---|---|
| **TC-01** | Auth | Register with password `< 6` chars | HTTP 400 validation error | `test_registration_validation` |
| **TC-02** | Auth | Register duplicate email | HTTP 409 conflict error | `test_registration_validation` |
| **TC-03** | Isolation | Login as demo user vs newly registered student | Demo has `[DEMO]` records; real student starts with `[]` | `test_health_and_demo_account_isolation` |
| **TC-04** | Profile | Update profile details & change password | Profile updates persist; old password rejected after change | Manual / API |
| **TC-05** | Assignments | Smart priority prediction (`due_date` in 2 days) | Returns `High` with reason | `test_assignments_crud_overdue_and_priority` |
| **TC-06** | Assignments | Assignment with past `due_date` & `Pending` status | `is_overdue = true`; clears when marked `Completed` | `test_assignments_crud_overdue_and_priority` |
| **TC-07** | Assignments | Search & filter without losing input focus | Grid updates dynamically while search box stays focused | UI Verified |
| **TC-08** | Exams | Create `Internal` exam and toggle syllabus topics | `syllabus_pct` updates accurately (e.g., 2/4 = `50%`) | `test_exams_and_syllabus_progress` |
| **TC-09** | Planner | Generate plan with Easy/Medium/Hard topics | Allocates weighted slots + final-day `revision` session | `test_ai_planner_sessions_notifications_and_stats` |
| **TC-10** | Planner | Regenerate existing plan | Preserves topic difficulty, skips completed topics, replaces old plan | UI Verified |
| **TC-11** | Study Logs | Mark study session `done = 1` | Logs hours to `study_logs`, increments streak & productivity score | `test_ai_planner_sessions_notifications_and_stats` |
| **TC-12** | Daily Tasks | Add, edit, complete, delete tasks across Today/Tomorrow/Overdue | Task groups reflect local date buckets accurately | API + UI |
| **TC-13** | Calendar | View monthly grid & add custom Academic Event | Event appears on date cell and inside Day Agenda modal | UI Verified |
| **TC-14** | Notifications | Overdue assignment/task + exam `<= 7` days | Sorted alerts (`danger`, `warning`, `info`) + sidebar badge count | API + UI |
| **TC-15** | AI Assistant | Analyze notes without external key | Returns `mode = "rule_based"`, summary, keywords, flashcards, exam Qs | `test_ai_notes_and_concept_fallback` |
| **TC-16** | AI Assistant | Analyze notes with valid Gemini/OpenAI/Anthropic key | Returns `mode = "ai_api"` with live LLM output | Live API / `.env` |
| **TC-17** | Reports | Save snapshot, download CSV, export PDF | Snapshot stored in DB; CSV downloads; `#printReport` formats for PDF | `test_ai_planner_sessions_notifications_and_stats` + UI |

---

## 3. Running Automated Tests

```bash
cd backend
pip install -r requirements.txt
pytest -v
```
Or with Python's standard library test runner:
```bash
cd backend
python -m unittest discover -s tests -v
```
