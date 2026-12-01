# Smart Student Task Manager – AI-Based Academic Planner

An intelligent academic management web application designed for **B.Tech engineering students** to manage assignments, internal/semester/practical examinations, daily tasks, AI-assisted study timetables, lecture notes analysis, academic calendars, smart alerts, and exportable progress reports.

---

## Features Overview

1. **Student Authentication & Profile**: Secure registration, login/logout (`pbkdf2:sha256` password hashing + HMAC-signed bearer tokens), profile management (name, registration number, branch, section, college), and password updates.
2. **Interactive Dashboard**: Real-time summary cards (total/pending/completed assignments, upcoming exams, today's study hours, overall completion %, **Academic Productivity Score**, **Study Consistency Streak**), Chart.js visualizations, upcoming deadlines, today's study schedule, and personalized academic recommendations.
3. **Assignment Management**: Full CRUD, search, filter by priority/status/overdue, sort by deadline/priority, submission status tracking (`Pending`, `In Progress`, `Submitted`, `Completed`), automatic overdue detection, and **Smart Priority Prediction** from due dates.
4. **Examination Management**: Categorize exams (`Internal`, `Semester`, `Practical`), live countdown badges, approaching-exam alerts (`<= 7 days`), **interactive syllabus topic completion tracker**, and one-click timetable export to the AI Study Planner.
5. **AI Study Planner**: Weighted difficulty scheduling algorithm (`Easy`, `Medium`, `Hard` scaled by current preparation %) with prerequisite progression, solved-problems practice slots, dedicated final-day revision/mock test, session completion logging, and difficulty-preserving regeneration.
6. **AI Study Assistant**:
   - **Live AI API Mode** (Google Gemini / OpenAI / Anthropic via `backend/.env`) + **Built-in Rule-Based / Extractive NLP Fallback** (transparently labeled in UI).
   - Summarizes pasted or uploaded (`.txt` / `.md`) notes, extracts keywords, generates definition flashcards, produces 2M/5M/10M exam-oriented questions, explains difficult concepts, and creates tomorrow's revision tasks.
7. **Daily Tasks & Reminders**: Grouped into Overdue/Pending, Today, Tomorrow, and Upcoming, with add/edit/delete and check-off logging.
8. **Academic Calendar**: Monthly grid consolidating assignments, exams, tasks, study sessions, and custom academic events with click-to-view day agenda.
9. **Notifications**: Live alert badge and severity-sorted alerts for overdue items, urgent deadlines, upcoming exams, and today's study sessions, plus optional browser Desktop Notifications.
10. **Progress Reports**: Subject-wise preparation chart, weekly productivity line chart, AI Study Coach weekly insights, database report snapshots, **CSV download**, and **printable PDF export**.

---

## Demo Student Account

Sample demo records (labeled `[DEMO]`) are strictly isolated under the demo user (`is_demo = 1`) and never appear in newly registered student accounts (`is_demo = 0`).

- **Email:** `phani@demo.edu`
- **Password:** `demo123`

---

## Project Structure

```text
.
├── README.md
├── backend/
│   ├── app.py                # Flask REST API & static frontend server
│   ├── auth.py               # Password hashing & HMAC bearer token auth
│   ├── db.py                 # Unified SQLite / MySQL database wrapper
│   ├── ai_engine.py          # Live AI API integration + rule-based NLP/scheduler
│   ├── seed_demo.py          # Isolated demo student & [DEMO] data seeder
│   ├── schema.sql            # MySQL 8.0 relational database schema
│   ├── schema_sqlite.sql     # SQLite zero-config schema
│   ├── requirements.txt      # Python dependencies
│   ├── .env.example          # Environment variable template
│   └── tests/
│       └── test_api.py       # Backend API unit & integration tests
├── frontend/
│   ├── index.html            # Responsive UI shell (Bootstrap 5 + Chart.js)
│   ├── css/styles.css        # Navy/Teal/Gold theme, dark mode, print-PDF CSS
│   └── js/
│       ├── ai_local.js       # Deterministic NLP/scheduler utilities & date helpers
│       ├── api.js            # Auto-detecting Flask REST client + offline fallback
│       └── app.js            # All 10 UI modules & Chart.js rendering
└── docs/
    ├── PROJECT_DOCUMENTATION.md
    ├── ARCHITECTURE_AND_DIAGRAMS.md
    └── TESTING_DOCUMENTATION.md
```

---

## Installation & Execution Instructions

### Prerequisites
- **Python 3.10+** (`python --version`)
- *(Optional)* **MySQL 8.0+** if you prefer MySQL instead of the default zero-config SQLite database.

### 1. Install Backend Dependencies
```bash
cd backend
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
# macOS/Linux:
# source .venv/bin/activate

pip install -r requirements.txt
```

### 2. Configure Environment (`.env`)
Copy `backend/.env.example` to `backend/.env` (a local `.env` is already present for local development):
- Keep `DB_TYPE=sqlite` for instant local execution (`smart_planner.db` is created automatically on startup), **or**
- Set `DB_TYPE=mysql` and run `mysql -u root -p < backend/schema.sql`, then update `MYSQL_HOST`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` in `backend/.env`.
- Configure `AI_PROVIDER` (`gemini`, `openai`, or `anthropic`) and `AI_API_KEY` in `backend/.env` for live generative AI analysis. When omitted or offline, the app transparently uses the built-in rule-based NLP engine.

### 3. Run the Application
```bash
cd backend
python app.py
```
Open your browser and visit: **`http://127.0.0.1:5000`**

> **Note:** If you open `frontend/index.html` directly without starting Flask, the frontend automatically detects that the backend is offline and switches to **Standalone Browser Mode (`localStorage`)** so you can still preview the UI. For full database persistence and server-side AI API integration, always run `python backend/app.py`.

### 4. Run Backend Tests
```bash
cd backend
pytest -v
# or using built-in unittest:
python -m unittest discover -s tests -v
```

---

## Deploying to Vercel

The project includes root [app.py](app.py), [api/index.py](api/index.py), [requirements.txt](requirements.txt), and [vercel.json](vercel.json) so Vercel can run the full Flask API and serve the frontend from the repository root (`.`).

1. Import `phanikumarphaninaidu-rgb/student-task-management` in Vercel with **Root Directory** set to `.` (default).
2. Add Environment Variables in **Vercel Project Settings → Environment Variables**:
   - `SECRET_KEY` — any long random secret string
   - `AI_PROVIDER` — `gemini` (or `openai` / `anthropic`)
   - `AI_API_KEY` — your AI provider key
   - `AI_MODEL` — e.g. `gemini-2.0-flash`
   - *(Optional for persistent cloud database)* `DB_TYPE=mysql`, `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`. If omitted, SQLite runs in `/tmp/smart_planner.db` (ephemeral across serverless cold starts).
3. Deploy!
