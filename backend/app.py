"""Flask backend for Smart Student Task Manager - AI-Based Academic Planner."""

from datetime import date, datetime, timedelta
import json
import os
from pathlib import Path
import sys

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from dotenv import load_dotenv
from flask import Flask, g, jsonify, request, send_from_directory

from ai_engine import (
    analyze_notes,
    build_study_plan,
    explain_concept,
    generate_ai_weekly_coach,
    generate_recommendations,
    parse_topics_from_syllabus,
    predict_priority,
)
from auth import create_token, hash_password, require_auth, verify_password
from db import connect, get_db_type, get_sqlite_path, init_db
from seed_demo import seed_demo_data

FRONTEND_DIR = BASE_DIR.parent / "frontend"
if not (FRONTEND_DIR / "index.html").is_file() and (BASE_DIR.parent / "public" / "index.html").is_file():
    FRONTEND_DIR = BASE_DIR.parent / "public"

load_dotenv(BASE_DIR / ".env")


def _today() -> date:
    return date.today()


def _today_iso() -> str:
    return _today().isoformat()


def _days_between(target_iso: str) -> int:
    target = datetime.strptime(target_iso, "%Y-%m-%d").date()
    return (target - _today()).days


def _validate_date(value: str, field_name: str) -> str:
    try:
        datetime.strptime(value, "%Y-%m-%d")
        return value
    except (TypeError, ValueError):
        raise ValueError(f"Invalid date format for {field_name} (expected YYYY-MM-DD)")


def _require_fields(data: dict, *fields: str) -> None:
    missing = [f for f in fields if not str(data.get(f, "")).strip()]
    if missing:
        raise ValueError("Missing required field(s): " + ", ".join(missing))


def _normalize_exam_type(raw: str) -> str:
    val = (raw or "Internal").strip()
    mapping = {
        "Internal": "Internal",
        "Mid": "Internal",
        "Quiz": "Internal",
        "Semester": "Semester",
        "Practical": "Practical",
        "Lab": "Practical",
    }
    if val not in mapping:
        raise ValueError("exam_type must be Internal, Semester, or Practical")
    return mapping[val]


def create_app() -> Flask:
    app = Flask(__name__, static_folder=str(FRONTEND_DIR), static_url_path="")

    init_db()
    seed_demo_data()

    @app.before_request
    def ensure_sqlite_ready():
        if get_db_type() == "sqlite" and not os.path.exists(get_sqlite_path()):
            init_db()
            seed_demo_data()

    @app.after_request
    def add_cors_headers(resp):
        resp.headers["Access-Control-Allow-Origin"] = "*"
        resp.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, X-AI-Key, X-AI-Provider"
        resp.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS"
        return resp

    @app.route("/api/<path:_any>", methods=["OPTIONS"])
    def options_handler(_any):
        return ("", 204)

    @app.errorhandler(ValueError)
    def handle_value_error(err):
        return jsonify({"error": str(err)}), 400

    # ---------- Static Frontend ----------
    @app.get("/")
    def index():
        return send_from_directory(FRONTEND_DIR, "index.html")

    @app.get("/<path:filename>")
    def static_files(filename):
        if filename.startswith("api/"):
            return jsonify({"error": "Endpoint not found"}), 404
        target = (FRONTEND_DIR / filename).resolve()
        try:
            target.relative_to(FRONTEND_DIR.resolve())
        except ValueError:
            return jsonify({"error": "Invalid path"}), 400
        if target.is_file():
            return send_from_directory(FRONTEND_DIR, filename)
        return send_from_directory(FRONTEND_DIR, "index.html")

    # ---------- Health ----------
    @app.get("/api/health")
    def health():
        return jsonify({
            "status": "ok",
            "db_type": get_db_type(),
            "ai_configured": bool(os.environ.get("AI_API_KEY", "").strip()),
        })

    # ---------- Auth ----------
    @app.post("/api/register")
    def register():
        data = request.get_json(silent=True) or {}
        _require_fields(data, "name", "email", "password")
        email = data["email"].strip().lower()
        password = data["password"]
        if len(password) < 6:
            raise ValueError("Password must be at least 6 characters")
        if "@" not in email or "." not in email:
            raise ValueError("Enter a valid email address")

        db = connect()
        try:
            if db.fetchone("SELECT id FROM students WHERE email = ?", (email,)):
                return jsonify({"error": "Email is already registered"}), 409
            student_id = db.insert(
                """
                INSERT INTO students (name, email, reg_no, branch, section, college, password_hash, is_demo)
                VALUES (?, ?, ?, ?, ?, ?, ?, 0)
                """,
                (
                    data["name"].strip(),
                    email,
                    str(data.get("reg_no", "")).strip(),
                    str(data.get("branch", "CSE - Data Science")).strip(),
                    str(data.get("section", "")).strip(),
                    str(data.get("college", "")).strip(),
                    hash_password(password),
                ),
            )
            db.commit()
            return jsonify({"ok": True, "id": student_id}), 201
        finally:
            db.close()

    @app.post("/api/login")
    def login():
        data = request.get_json(silent=True) or {}
        _require_fields(data, "email", "password")
        email = data["email"].strip().lower()
        db = connect()
        try:
            user = db.fetchone("SELECT * FROM students WHERE email = ?", (email,))
            if not user or not verify_password(data["password"], user["password_hash"]):
                return jsonify({"error": "Invalid email or password"}), 401
            token = create_token(user["id"])
            pub = {k: v for k, v in user.items() if k != "password_hash"}
            return jsonify({"token": token, "name": user["name"], "student": pub})
        finally:
            db.close()

    # ---------- Profile ----------
    @app.get("/api/profile")
    @require_auth
    def get_profile():
        db = connect()
        try:
            user = db.fetchone(
                "SELECT id, name, email, reg_no, branch, section, college, is_demo, created_at FROM students WHERE id = ?",
                (g.student_id,),
            )
            if not user:
                return jsonify({"error": "Student not found"}), 404
            return jsonify(user)
        finally:
            db.close()

    @app.put("/api/profile")
    @require_auth
    def update_profile():
        data = request.get_json(silent=True) or {}
        _require_fields(data, "name", "email")
        email = data["email"].strip().lower()
        db = connect()
        try:
            conflict = db.fetchone(
                "SELECT id FROM students WHERE email = ? AND id != ?",
                (email, g.student_id),
            )
            if conflict:
                return jsonify({"error": "Email already in use by another account"}), 409
            db.execute(
                """
                UPDATE students
                SET name = ?, email = ?, reg_no = ?, branch = ?, section = ?, college = ?
                WHERE id = ?
                """,
                (
                    data["name"].strip(),
                    email,
                    str(data.get("reg_no", "")).strip(),
                    str(data.get("branch", "")).strip(),
                    str(data.get("section", "")).strip(),
                    str(data.get("college", "")).strip(),
                    g.student_id,
                ),
            )
            db.commit()
            return jsonify({"ok": True})
        finally:
            db.close()

    @app.put("/api/profile/password")
    @require_auth
    def change_password():
        data = request.get_json(silent=True) or {}
        _require_fields(data, "current_password", "new_password")
        if len(data["new_password"]) < 6:
            raise ValueError("New password must be at least 6 characters")
        db = connect()
        try:
            user = db.fetchone("SELECT id, password_hash FROM students WHERE id = ?", (g.student_id,))
            if not user or not verify_password(data["current_password"], user["password_hash"]):
                return jsonify({"error": "Current password is incorrect"}), 400
            db.execute(
                "UPDATE students SET password_hash = ? WHERE id = ?",
                (hash_password(data["new_password"]), g.student_id),
            )
            db.commit()
            return jsonify({"ok": True})
        finally:
            db.close()

    # ---------- Assignments ----------
    @app.get("/api/assignments")
    @require_auth
    def list_assignments():
        db = connect()
        try:
            rows = db.fetchall(
                "SELECT * FROM assignments WHERE student_id = ? ORDER BY due_date ASC, id DESC",
                (g.student_id,),
            )
            for row in rows:
                d_left = _days_between(str(row["due_date"]))
                row["days_left"] = d_left
                row["is_overdue"] = row["status"] not in ("Completed", "Submitted") and d_left < 0
            return jsonify(rows)
        finally:
            db.close()

    @app.post("/api/assignments")
    @require_auth
    def create_assignment():
        data = request.get_json(silent=True) or {}
        _require_fields(data, "subject", "title", "due_date")
        due_date = _validate_date(data["due_date"], "due_date")
        priority = data.get("priority", "Medium")
        if priority not in ("High", "Medium", "Low"):
            raise ValueError("Invalid priority")
        status = data.get("status", "Pending")
        if status not in ("Pending", "In Progress", "Submitted", "Completed"):
            raise ValueError("Invalid status")
        submitted_at = _today_iso() if status in ("Submitted", "Completed") else None

        db = connect()
        try:
            new_id = db.insert(
                """
                INSERT INTO assignments (student_id, subject, title, description, due_date, priority, status, submitted_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    g.student_id,
                    data["subject"].strip(),
                    data["title"].strip(),
                    str(data.get("description", "")).strip(),
                    due_date,
                    priority,
                    status,
                    submitted_at,
                ),
            )
            db.commit()
            return jsonify({"id": new_id}), 201
        finally:
            db.close()

    @app.put("/api/assignments/<int:item_id>")
    @require_auth
    def update_assignment(item_id):
        data = request.get_json(silent=True) or {}
        db = connect()
        try:
            row = db.fetchone(
                "SELECT * FROM assignments WHERE id = ? AND student_id = ?",
                (item_id, g.student_id),
            )
            if not row:
                return jsonify({"error": "Assignment not found"}), 404

            subject = str(data.get("subject", row["subject"])).strip()
            title = str(data.get("title", row["title"])).strip()
            description = str(data.get("description", row["description"] or "")).strip()
            due_date = _validate_date(str(data.get("due_date", row["due_date"])), "due_date")
            priority = data.get("priority", row["priority"])
            status = data.get("status", row["status"])
            if not subject or not title:
                raise ValueError("Subject and title cannot be empty")
            if priority not in ("High", "Medium", "Low"):
                raise ValueError("Invalid priority")
            if status not in ("Pending", "In Progress", "Submitted", "Completed"):
                raise ValueError("Invalid status")

            submitted_at = row["submitted_at"]
            if status in ("Submitted", "Completed") and not submitted_at:
                submitted_at = _today_iso()
            elif status in ("Pending", "In Progress"):
                submitted_at = None

            db.execute(
                """
                UPDATE assignments
                SET subject = ?, title = ?, description = ?, due_date = ?, priority = ?, status = ?, submitted_at = ?
                WHERE id = ? AND student_id = ?
                """,
                (subject, title, description, due_date, priority, status, submitted_at, item_id, g.student_id),
            )
            db.commit()
            return jsonify({"ok": True})
        finally:
            db.close()

    @app.delete("/api/assignments/<int:item_id>")
    @require_auth
    def delete_assignment(item_id):
        db = connect()
        try:
            row = db.fetchone("SELECT id FROM assignments WHERE id = ? AND student_id = ?", (item_id, g.student_id))
            if not row:
                return jsonify({"error": "Assignment not found"}), 404
            db.execute("DELETE FROM assignments WHERE id = ? AND student_id = ?", (item_id, g.student_id))
            db.commit()
            return jsonify({"ok": True})
        finally:
            db.close()

    # ---------- Examinations ----------
    @app.get("/api/exams")
    @require_auth
    def list_exams():
        db = connect()
        try:
            rows = db.fetchall(
                "SELECT * FROM examinations WHERE student_id = ? ORDER BY exam_date ASC, id DESC",
                (g.student_id,),
            )
            for row in rows:
                row["days_left"] = _days_between(str(row["exam_date"]))
                try:
                    prog = json.loads(row.get("topic_progress_json") or "{}")
                except json.JSONDecodeError:
                    prog = {}
                topics = [t.strip() for t in (row.get("syllabus") or "").split(",") if t.strip()]
                row["topic_progress"] = {t: bool(prog.get(t, False)) for t in topics}
                row["syllabus_pct"] = round(100 * sum(1 for v in row["topic_progress"].values() if v) / len(topics)) if topics else 0
            return jsonify(rows)
        finally:
            db.close()

    @app.post("/api/exams")
    @require_auth
    def create_exam():
        data = request.get_json(silent=True) or {}
        _require_fields(data, "name", "subject", "exam_date")
        exam_date = _validate_date(data["exam_date"], "exam_date")
        exam_type = _normalize_exam_type(data.get("exam_type", "Internal"))
        syllabus = str(data.get("syllabus", "")).strip()
        topic_progress = data.get("topic_progress") or {}

        db = connect()
        try:
            new_id = db.insert(
                """
                INSERT INTO examinations (student_id, name, subject, exam_date, exam_type, syllabus, topic_progress_json)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    g.student_id,
                    data["name"].strip(),
                    data["subject"].strip(),
                    exam_date,
                    exam_type,
                    syllabus,
                    json.dumps(topic_progress),
                ),
            )
            db.commit()
            return jsonify({"id": new_id}), 201
        finally:
            db.close()

    @app.put("/api/exams/<int:item_id>")
    @require_auth
    def update_exam(item_id):
        data = request.get_json(silent=True) or {}
        db = connect()
        try:
            row = db.fetchone("SELECT * FROM examinations WHERE id = ? AND student_id = ?", (item_id, g.student_id))
            if not row:
                return jsonify({"error": "Examination not found"}), 404

            name = str(data.get("name", row["name"])).strip()
            subject = str(data.get("subject", row["subject"])).strip()
            exam_date = _validate_date(str(data.get("exam_date", row["exam_date"])), "exam_date")
            exam_type = _normalize_exam_type(data.get("exam_type", row["exam_type"]))
            syllabus = str(data.get("syllabus", row["syllabus"] or "")).strip()
            if not name or not subject:
                raise ValueError("Exam name and subject cannot be empty")

            if "topic_progress" in data and isinstance(data["topic_progress"], dict):
                prog_json = json.dumps(data["topic_progress"])
            else:
                prog_json = row.get("topic_progress_json") or "{}"

            db.execute(
                """
                UPDATE examinations
                SET name = ?, subject = ?, exam_date = ?, exam_type = ?, syllabus = ?, topic_progress_json = ?
                WHERE id = ? AND student_id = ?
                """,
                (name, subject, exam_date, exam_type, syllabus, prog_json, item_id, g.student_id),
            )
            db.commit()
            return jsonify({"ok": True})
        finally:
            db.close()

    @app.delete("/api/exams/<int:item_id>")
    @require_auth
    def delete_exam(item_id):
        db = connect()
        try:
            row = db.fetchone("SELECT id FROM examinations WHERE id = ? AND student_id = ?", (item_id, g.student_id))
            if not row:
                return jsonify({"error": "Examination not found"}), 404
            db.execute("DELETE FROM examinations WHERE id = ? AND student_id = ?", (item_id, g.student_id))
            db.commit()
            return jsonify({"ok": True})
        finally:
            db.close()

    # ---------- Daily Tasks ----------
    @app.get("/api/tasks")
    @require_auth
    def list_tasks():
        db = connect()
        try:
            rows = db.fetchall(
                "SELECT * FROM daily_tasks WHERE student_id = ? ORDER BY due_date ASC, id DESC",
                (g.student_id,),
            )
            for row in rows:
                row["days_left"] = _days_between(str(row["due_date"]))
            return jsonify(rows)
        finally:
            db.close()

    @app.post("/api/tasks")
    @require_auth
    def create_task():
        data = request.get_json(silent=True) or {}
        _require_fields(data, "title", "due_date")
        due_date = _validate_date(data["due_date"], "due_date")
        priority = data.get("priority", "Medium")
        if priority not in ("High", "Medium", "Low"):
            raise ValueError("Invalid priority")
        done = 1 if data.get("done") else 0

        db = connect()
        try:
            new_id = db.insert(
                "INSERT INTO daily_tasks (student_id, title, due_date, priority, done) VALUES (?, ?, ?, ?, ?)",
                (g.student_id, data["title"].strip(), due_date, priority, done),
            )
            db.commit()
            return jsonify({"id": new_id}), 201
        finally:
            db.close()

    @app.put("/api/tasks/<int:item_id>")
    @require_auth
    def update_task(item_id):
        data = request.get_json(silent=True) or {}
        db = connect()
        try:
            row = db.fetchone("SELECT * FROM daily_tasks WHERE id = ? AND student_id = ?", (item_id, g.student_id))
            if not row:
                return jsonify({"error": "Task not found"}), 404
            title = str(data.get("title", row["title"])).strip()
            due_date = _validate_date(str(data.get("due_date", row["due_date"])), "due_date")
            priority = data.get("priority", row["priority"])
            done = 1 if data.get("done", row["done"]) else 0
            if not title:
                raise ValueError("Title cannot be empty")
            if priority not in ("High", "Medium", "Low"):
                raise ValueError("Invalid priority")

            was_done = bool(row["done"])
            db.execute(
                "UPDATE daily_tasks SET title = ?, due_date = ?, priority = ?, done = ? WHERE id = ? AND student_id = ?",
                (title, due_date, priority, done, item_id, g.student_id),
            )
            if done and not was_done:
                db.insert(
                    "INSERT INTO study_logs (student_id, log_date, hours, tasks_completed, subject, notes) VALUES (?, ?, 0, 1, '', ?)",
                    (g.student_id, _today_iso(), f"Task completed: {title}"),
                )
            db.commit()
            return jsonify({"ok": True})
        finally:
            db.close()

    @app.delete("/api/tasks/<int:item_id>")
    @require_auth
    def delete_task(item_id):
        db = connect()
        try:
            row = db.fetchone("SELECT id FROM daily_tasks WHERE id = ? AND student_id = ?", (item_id, g.student_id))
            if not row:
                return jsonify({"error": "Task not found"}), 404
            db.execute("DELETE FROM daily_tasks WHERE id = ? AND student_id = ?", (item_id, g.student_id))
            db.commit()
            return jsonify({"ok": True})
        finally:
            db.close()

    # ---------- Academic Events ----------
    @app.get("/api/events")
    @require_auth
    def list_events():
        db = connect()
        try:
            return jsonify(
                db.fetchall(
                    "SELECT * FROM academic_events WHERE student_id = ? ORDER BY event_date ASC",
                    (g.student_id,),
                )
            )
        finally:
            db.close()

    @app.post("/api/events")
    @require_auth
    def create_event():
        data = request.get_json(silent=True) or {}
        _require_fields(data, "title", "event_date")
        ev_date = _validate_date(data["event_date"], "event_date")
        db = connect()
        try:
            new_id = db.insert(
                "INSERT INTO academic_events (student_id, title, event_date, category, notes) VALUES (?, ?, ?, ?, ?)",
                (
                    g.student_id,
                    data["title"].strip(),
                    ev_date,
                    str(data.get("category", "Academic")).strip(),
                    str(data.get("notes", "")).strip(),
                ),
            )
            db.commit()
            return jsonify({"id": new_id}), 201
        finally:
            db.close()

    @app.delete("/api/events/<int:item_id>")
    @require_auth
    def delete_event(item_id):
        db = connect()
        try:
            row = db.fetchone("SELECT id FROM academic_events WHERE id = ? AND student_id = ?", (item_id, g.student_id))
            if not row:
                return jsonify({"error": "Event not found"}), 404
            db.execute("DELETE FROM academic_events WHERE id = ? AND student_id = ?", (item_id, g.student_id))
            db.commit()
            return jsonify({"ok": True})
        finally:
            db.close()

    # ---------- Study Planner & Sessions ----------
    @app.get("/api/planner")
    @require_auth
    def list_plans():
        db = connect()
        try:
            plans = db.fetchall(
                "SELECT * FROM study_plans WHERE student_id = ? ORDER BY exam_date ASC",
                (g.student_id,),
            )
            for plan in plans:
                plan["sessions"] = db.fetchall(
                    "SELECT * FROM study_sessions WHERE plan_id = ? AND student_id = ? ORDER BY day_date ASC, id ASC",
                    (plan["id"], g.student_id),
                )
            return jsonify(plans)
        finally:
            db.close()

    @app.post("/api/planner/generate")
    @require_auth
    def generate_plan():
        data = request.get_json(silent=True) or {}
        _require_fields(data, "subject", "exam_date")
        exam_date = _validate_date(data["exam_date"], "exam_date")
        topics = data.get("topics") or []
        if not topics:
            raise ValueError("Add at least one topic")

        try:
            hours = float(data.get("hours", 2))
            prep = int(data.get("prep", 30))
        except (TypeError, ValueError):
            raise ValueError("Hours and preparation percentage must be numeric")
        if not (0.5 <= hours <= 16 and 0 <= prep <= 100):
            raise ValueError("Hours must be 0.5-16 and preparation 0-100")

        sessions = build_study_plan(exam_date, hours, prep, topics)
        db = connect()
        try:
            if data.get("plan_id"):
                db.execute(
                    "DELETE FROM study_plans WHERE id = ? AND student_id = ?",
                    (int(data["plan_id"]), g.student_id),
                )
            plan_id = db.insert(
                "INSERT INTO study_plans (student_id, subject, exam_date, hours_per_day, preparation) VALUES (?, ?, ?, ?, ?)",
                (g.student_id, data["subject"].strip(), exam_date, hours, prep),
            )
            for sess in sessions:
                sess["id"] = db.insert(
                    """
                    INSERT INTO study_sessions (plan_id, student_id, day_date, topic, difficulty, hours, kind, done)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        plan_id,
                        g.student_id,
                        sess["day_date"],
                        sess["topic"],
                        sess["difficulty"],
                        sess["hours"],
                        sess["kind"],
                        sess["done"],
                    ),
                )
            db.commit()
            return jsonify({"plan_id": plan_id, "sessions": sessions, "mode": "rule_based"}), 201
        finally:
            db.close()

    @app.delete("/api/planner/<int:plan_id>")
    @require_auth
    def delete_plan(plan_id):
        db = connect()
        try:
            row = db.fetchone("SELECT id FROM study_plans WHERE id = ? AND student_id = ?", (plan_id, g.student_id))
            if not row:
                return jsonify({"error": "Study plan not found"}), 404
            db.execute("DELETE FROM study_plans WHERE id = ? AND student_id = ?", (plan_id, g.student_id))
            db.commit()
            return jsonify({"ok": True})
        finally:
            db.close()

    @app.put("/api/sessions/<int:session_id>")
    @require_auth
    def update_session(session_id):
        data = request.get_json(silent=True) or {}
        db = connect()
        try:
            sess = db.fetchone(
                """
                SELECT s.*, p.subject
                FROM study_sessions s
                JOIN study_plans p ON p.id = s.plan_id
                WHERE s.id = ? AND s.student_id = ?
                """,
                (session_id, g.student_id),
            )
            if not sess:
                return jsonify({"error": "Study session not found"}), 404

            topic = str(data.get("topic", sess["topic"])).strip()
            day_date = _validate_date(str(data.get("day_date", sess["day_date"])), "day_date")
            hours = float(data.get("hours", sess["hours"]))
            done = 1 if data.get("done", sess["done"]) else 0
            if not topic:
                raise ValueError("Topic cannot be empty")

            was_done = bool(sess["done"])
            db.execute(
                "UPDATE study_sessions SET topic = ?, day_date = ?, hours = ?, done = ? WHERE id = ? AND student_id = ?",
                (topic, day_date, hours, done, session_id, g.student_id),
            )
            if done and not was_done:
                db.insert(
                    "INSERT INTO study_logs (student_id, log_date, hours, tasks_completed, subject, notes) VALUES (?, ?, ?, 1, ?, ?)",
                    (g.student_id, _today_iso(), hours, sess["subject"], f"Completed: {topic}"),
                )
            db.commit()
            return jsonify({"ok": True})
        finally:
            db.close()

    @app.post("/api/study-logs")
    @require_auth
    def add_study_log():
        data = request.get_json(silent=True) or {}
        hours = float(data.get("hours", 0))
        if not (0.25 <= hours <= 16):
            raise ValueError("Logged hours must be between 0.25 and 16")
        log_date = _validate_date(data.get("log_date") or _today_iso(), "log_date")
        db = connect()
        try:
            log_id = db.insert(
                "INSERT INTO study_logs (student_id, log_date, hours, tasks_completed, subject, notes) VALUES (?, ?, ?, ?, ?, ?)",
                (
                    g.student_id,
                    log_date,
                    hours,
                    int(data.get("tasks_completed", 0)),
                    str(data.get("subject", "Self Study")).strip(),
                    str(data.get("notes", "")).strip(),
                ),
            )
            db.commit()
            return jsonify({"id": log_id}), 201
        finally:
            db.close()

    # ---------- Notifications & Smart Priority ----------
    @app.get("/api/notifications")
    @require_auth
    def get_notifications():
        db = connect()
        try:
            alerts = []
            assignments = db.fetchall(
                "SELECT id, title, subject, due_date, status FROM assignments WHERE student_id = ?",
                (g.student_id,),
            )
            for a in assignments:
                if a["status"] in ("Completed", "Submitted"):
                    continue
                d = _days_between(str(a["due_date"]))
                if d < 0:
                    alerts.append({"message": f"Overdue assignment: {a['title']} ({a['subject']}) was due {-d} day(s) ago", "level": "danger", "source_type": "assignment", "source_id": a["id"]})
                elif d <= 3:
                    alerts.append({"message": f"Assignment deadline in {d} day(s): {a['title']} ({a['subject']})", "level": "warning", "source_type": "assignment", "source_id": a["id"]})

            exams = db.fetchall(
                "SELECT id, name, subject, exam_date, exam_type FROM examinations WHERE student_id = ?",
                (g.student_id,),
            )
            for x in exams:
                d = _days_between(str(x["exam_date"]))
                if 0 <= d <= 7:
                    alerts.append({"message": f"Exam in {d} day(s): {x['subject']} – {x['name']} ({x['exam_type']})", "level": "danger" if d <= 2 else "warning", "source_type": "exam", "source_id": x["id"]})

            tasks = db.fetchall(
                "SELECT id, title, due_date, done FROM daily_tasks WHERE student_id = ? AND done = 0",
                (g.student_id,),
            )
            for t in tasks:
                d = _days_between(str(t["due_date"]))
                if d < 0:
                    alerts.append({"message": f"Overdue daily task: {t['title']}", "level": "danger", "source_type": "task", "source_id": t["id"]})
                elif d == 0:
                    alerts.append({"message": f"Task due today: {t['title']}", "level": "info", "source_type": "task", "source_id": t["id"]})

            sessions = db.fetchall(
                """
                SELECT s.id, p.subject, s.topic, s.hours
                FROM study_sessions s
                JOIN study_plans p ON p.id = s.plan_id
                WHERE s.student_id = ? AND s.day_date = ? AND s.done = 0
                """,
                (g.student_id, _today_iso()),
            )
            for s in sessions:
                alerts.append({"message": f"Study session today: {s['subject']} – {s['topic']} ({s['hours']}h)", "level": "info", "source_type": "session", "source_id": s["id"]})

            order = {"danger": 0, "warning": 1, "info": 2}
            alerts.sort(key=lambda item: order[item["level"]])
            return jsonify(alerts)
        finally:
            db.close()

    @app.get("/api/suggest-priority")
    @require_auth
    def suggest_priority():
        due_date = request.args.get("due_date", "")
        return jsonify(predict_priority(due_date, _today()))

    # ---------- Stats & Progress Reports ----------
    def _compute_stats(db, student_id: int) -> dict:
        today_d = _today()
        today_s = today_d.isoformat()

        assignments = db.fetchall("SELECT * FROM assignments WHERE student_id = ?", (student_id,))
        tasks = db.fetchall("SELECT * FROM daily_tasks WHERE student_id = ?", (student_id,))
        exams = db.fetchall("SELECT * FROM examinations WHERE student_id = ? ORDER BY exam_date ASC", (student_id,))
        plans = db.fetchall("SELECT * FROM study_plans WHERE student_id = ? ORDER BY exam_date ASC", (student_id,))
        sessions = db.fetchall(
            """
            SELECT s.*, p.subject
            FROM study_sessions s
            JOIN study_plans p ON p.id = s.plan_id
            WHERE s.student_id = ?
            """,
            (student_id,),
        )
        logs = db.fetchall("SELECT * FROM study_logs WHERE student_id = ?", (student_id,))

        done_a = [a for a in assignments if a["status"] in ("Completed", "Submitted")]
        overdue_a = [a for a in assignments if a["status"] not in ("Completed", "Submitted") and _days_between(str(a["due_date"])) < 0]
        done_t = [t for t in tasks if t["done"]]
        overdue_t = [t for t in tasks if not t["done"] and _days_between(str(t["due_date"])) < 0]

        upcoming_exams = []
        for x in exams:
            d_left = _days_between(str(x["exam_date"]))
            if d_left >= 0:
                x["days_left"] = d_left
                upcoming_exams.append(x)

        total_items = len(assignments) + len(tasks)
        completion = round(100 * (len(done_a) + len(done_t)) / total_items) if total_items else 0
        assign_pct = round(100 * len(done_a) / len(assignments)) if assignments else 0

        today_sessions = [s for s in sessions if str(s["day_date"]) == today_s]
        logged_today = sum(float(l["hours"]) for l in logs if str(l["log_date"]) == today_s)
        planned_today = sum(float(s["hours"]) for s in today_sessions)
        study_hours_today = round(max(logged_today, planned_today), 2)
        total_study_hours = round(sum(float(l["hours"]) for l in logs), 2)

        # Subject-wise progress combining study plan sessions and exam syllabus checklists
        subject_progress = []
        for pl in plans:
            pl_sess = [s for s in sessions if s["plan_id"] == pl["id"]]
            pct = round(100 * sum(1 for s in pl_sess if s["done"]) / len(pl_sess)) if pl_sess else 0
            subject_progress.append({"subject": pl["subject"], "pct": pct})

        weekly = []
        active_dates = {str(l["log_date"]) for l in logs if float(l["hours"]) > 0 or int(l["tasks_completed"]) > 0}
        for offset in range(6, -1, -1):
            d_iso = (today_d - timedelta(days=offset)).isoformat()
            day_logs = [l for l in logs if str(l["log_date"]) == d_iso]
            weekly.append({
                "day": d_iso,
                "hours": round(sum(float(l["hours"]) for l in day_logs), 2),
                "tasks": sum(int(l["tasks_completed"]) for l in day_logs),
            })

        # Study consistency streak (consecutive days up to today/yesterday)
        streak = 0
        cursor_day = today_d if today_s in active_dates else (today_d - timedelta(days=1))
        while cursor_day.isoformat() in active_dates:
            streak += 1
            cursor_day -= timedelta(days=1)

        # Academic Productivity Score (0-100)
        session_pct = round(100 * sum(1 for s in sessions if s["done"]) / len(sessions)) if sessions else completion
        on_time_ratio = 100 if not assignments else round(100 * max(0, len(assignments) - len(overdue_a)) / len(assignments))
        streak_score = min(100, streak * 20)
        productivity_score = round(0.35 * completion + 0.25 * session_pct + 0.25 * on_time_ratio + 0.15 * streak_score)

        deadlines = [a for a in sorted(assignments, key=lambda item: str(item["due_date"])) if a["status"] not in ("Completed", "Submitted")][:5]
        for a in deadlines:
            a["days_left"] = _days_between(str(a["due_date"]))

        payload = {
            "total_assignments": len(assignments),
            "pending": len(assignments) - len(done_a),
            "completed": len(done_a),
            "overdue_assignments": len(overdue_a),
            "assignment_completion_pct": assign_pct,
            "completed_tasks": len(done_t),
            "pending_tasks": len(tasks) - len(done_t),
            "overdue_tasks": len(overdue_t),
            "upcoming_exams": len(upcoming_exams),
            "next_exam": upcoming_exams[0] if upcoming_exams else None,
            "completion": completion,
            "study_hours_today": study_hours_today,
            "total_study_hours": total_study_hours,
            "streak_days": streak,
            "productivity_score": productivity_score,
            "today_sessions": today_sessions,
            "subject_progress": subject_progress,
            "weekly": weekly,
            "deadlines": deadlines,
        }
        payload["recommendations"] = generate_recommendations(payload)
        return payload

    @app.get("/api/stats")
    @require_auth
    def stats():
        db = connect()
        try:
            return jsonify(_compute_stats(db, g.student_id))
        finally:
            db.close()

    @app.post("/api/reports/snapshot")
    @require_auth
    def save_report_snapshot():
        db = connect()
        try:
            st = _compute_stats(db, g.student_id)
            rid = db.insert(
                """
                INSERT INTO progress_reports (student_id, report_date, assignment_completion_pct, productivity_score, total_study_hours, streak_days, summary_json)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    g.student_id,
                    _today_iso(),
                    st["assignment_completion_pct"],
                    st["productivity_score"],
                    st["total_study_hours"],
                    st["streak_days"],
                    json.dumps({"subject_progress": st["subject_progress"], "completion": st["completion"]}),
                ),
            )
            db.commit()
            return jsonify({"id": rid, "report_date": _today_iso(), **st}), 201
        finally:
            db.close()

    @app.get("/api/reports/history")
    @require_auth
    def list_report_history():
        db = connect()
        try:
            return jsonify(
                db.fetchall(
                    "SELECT id, report_date, assignment_completion_pct, productivity_score, total_study_hours, streak_days, created_at FROM progress_reports WHERE student_id = ? ORDER BY id DESC LIMIT 10",
                    (g.student_id,),
                )
            )
        finally:
            db.close()

    # ---------- AI Assistant Endpoints ----------
    @app.post("/api/ai/detect-topics")
    @require_auth
    def ai_detect_topics():
        data = request.get_json(silent=True) or {}
        topics = parse_topics_from_syllabus(data.get("syllabus", ""))
        return jsonify({"topics": topics, "mode": "rule_based"})

    @app.post("/api/ai/analyze-notes")
    @require_auth
    def ai_analyze_notes():
        data = request.get_json(silent=True) or {}
        notes = str(data.get("notes", "")).strip()
        if len(notes) < 40:
            raise ValueError("Please paste at least a few sentences of study notes (40+ characters)")
        api_key = request.headers.get("X-AI-Key")
        provider = request.headers.get("X-AI-Provider")
        res = analyze_notes(notes, subject=str(data.get("subject", "")), api_key=api_key, provider=provider)
        return jsonify(res)

    @app.post("/api/ai/explain")
    @require_auth
    def ai_explain_concept():
        data = request.get_json(silent=True) or {}
        _require_fields(data, "concept")
        api_key = request.headers.get("X-AI-Key")
        provider = request.headers.get("X-AI-Provider")
        res = explain_concept(
            data["concept"].strip(),
            context=str(data.get("context", "")).strip(),
            api_key=api_key,
            provider=provider,
        )
        return jsonify(res)

    @app.post("/api/ai/weekly-coach")
    @require_auth
    def ai_weekly_coach():
        db = connect()
        try:
            st = _compute_stats(db, g.student_id)
        finally:
            db.close()
        api_key = request.headers.get("X-AI-Key")
        provider = request.headers.get("X-AI-Provider")
        return jsonify(generate_ai_weekly_coach(st, api_key=api_key, provider=provider))

    return app


app = create_app()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    app.run(host="127.0.0.1", port=port, debug=True)
