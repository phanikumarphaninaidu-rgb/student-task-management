# Software Architecture, Database ER & Data Flow Diagrams

## 1. Software Architecture Diagram (3-Tier Architecture)

```mermaid
flowchart TB
    subgraph Client["Presentation Tier (Frontend SPA - Bootstrap 5 + Chart.js)"]
        UI["HTML5 / CSS3 Views (10 Modules)"]
        ApiClient["api.js (Auto-detect REST Client / LocalStorage Fallback)"]
        LocalAI["ai_local.js (Date Helpers & Offline Fallback Engine)"]
        UI --> ApiClient
        ApiClient --> LocalAI
    end

    subgraph Server["Application Tier (Python Flask REST API)"]
        Auth["auth.py (pbkdf2:sha256 & HMAC Token Guard)"]
        Routes["app.py (REST Endpoints /api/* & Static Serving)"]
        AIEngine["ai_engine.py (Weighted Scheduler + NLP + LLM Client)"]
        DBLayer["db.py (Unified SQLite / MySQL Adapter)"]
        Routes --> Auth
        Routes --> AIEngine
        Routes --> DBLayer
    end

    subgraph Data["Data & External Services Tier"]
        SQLite[("SQLite (smart_planner.db)")]
        MySQL[("MySQL 8.0 (smart_student_planner)")]
        LLM["External AI API (Google Gemini / OpenAI / Anthropic)"]
    end

    ApiClient -- "HTTPS / JSON + Bearer Token" --> Routes
    DBLayer --> SQLite
    DBLayer --> MySQL
    AIEngine -- "HTTPS JSON (when AI_API_KEY set)" --> LLM
```

---

## 2. Database Entity-Relationship (ER) Diagram

```mermaid
erDiagram
    STUDENTS ||--o{ ASSIGNMENTS : owns
    STUDENTS ||--o{ EXAMINATIONS : schedules
    STUDENTS ||--o{ DAILY_TASKS : tracks
    STUDENTS ||--o{ ACADEMIC_EVENTS : creates
    STUDENTS ||--o{ STUDY_PLANS : generates
    STUDENTS ||--o{ STUDY_LOGS : records
    STUDENTS ||--o{ NOTIFICATIONS : receives
    STUDENTS ||--o{ PROGRESS_REPORTS : archives
    STUDY_PLANS ||--o{ STUDY_SESSIONS : contains

    STUDENTS {
        int id PK
        string name
        string email UK
        string reg_no
        string branch
        string section
        string college
        string password_hash
        bool is_demo
        datetime created_at
    }

    ASSIGNMENTS {
        int id PK
        int student_id FK
        string subject
        string title
        text description
        date due_date
        enum priority
        enum status
        datetime submitted_at
    }

    EXAMINATIONS {
        int id PK
        int student_id FK
        string name
        string subject
        date exam_date
        enum exam_type
        text syllabus
        text topic_progress_json
    }

    DAILY_TASKS {
        int id PK
        int student_id FK
        string title
        date due_date
        enum priority
        bool done
    }

    ACADEMIC_EVENTS {
        int id PK
        int student_id FK
        string title
        date event_date
        string category
        text notes
    }

    STUDY_PLANS {
        int id PK
        int student_id FK
        string subject
        date exam_date
        float hours_per_day
        int preparation
    }

    STUDY_SESSIONS {
        int id PK
        int plan_id FK
        int student_id FK
        date day_date
        string topic
        enum difficulty
        float hours
        enum kind
        bool done
    }

    STUDY_LOGS {
        int id PK
        int student_id FK
        date log_date
        float hours
        int tasks_completed
        string subject
        string notes
    }

    NOTIFICATIONS {
        int id PK
        int student_id FK
        string message
        enum level
        string source_type
        int source_id
        bool is_read
    }

    PROGRESS_REPORTS {
        int id PK
        int student_id FK
        date report_date
        int assignment_completion_pct
        int productivity_score
        float total_study_hours
        int streak_days
        text summary_json
    }
```

---

## 3. Data Flow Diagram (DFD)

### Level 0 (Context Diagram)

```mermaid
flowchart LR
    Student(["B.Tech Student"]) -- "Login, Tasks, Assignments, Exams, Study Notes" --> System["Smart Student Task Manager & AI Planner"]
    System -- "Dashboard KPIs, Timetables, Alerts, Notes Summary, PDF/CSV Reports" --> Student
    System -- "Prompt Payload (Notes / Concept / Stats)" --> AIProvider(["External AI API (Gemini / OpenAI / Anthropic)"])
    AIProvider -- "Generated Summary / Q&A / Coaching" --> System
```

### Level 1 (Core Process Breakdown)

```mermaid
flowchart TD
    S(["Student"]) --> P1["1.0 Auth & Profile Manager"]
    P1 <--> D1[("D1: students")]

    S --> P2["2.0 Assignments, Exams & Tasks CRUD"]
    P2 <--> D2[("D2: assignments / exams / daily_tasks / events")]

    S --> P3["3.0 AI Study Planner"]
    D2 --> P3
    P3 <--> D3[("D3: study_plans & study_sessions")]

    S --> P4["4.0 AI Study Assistant"]
    P4 <-- "Live API or Fallback" --> ExtAI(["External LLM / Local NLP"])
    P4 -- "Revision Tasks" --> D2

    D2 --> P5["5.0 Notifications & Deadline Engine"]
    D3 --> P5
    P5 --> S

    D2 --> P6["6.0 Analytics & Progress Reports"]
    D3 --> P6
    P6 <--> D4[("D4: study_logs & progress_reports")]
    P6 --> S
```
