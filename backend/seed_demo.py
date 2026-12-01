"""Seeds isolated sample demo data for the demo student account."""

from datetime import date, timedelta
import json
from pathlib import Path
import sys

_BACKEND_DIR = str(Path(__file__).resolve().parent)
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from auth import hash_password
from db import connect


def _d0(offset_days: int) -> str:
    return (date.today() + timedelta(days=offset_days)).isoformat()


def seed_demo_data() -> None:
    """Create demo user phani@demo.edu / demo123 and [DEMO] sample records if absent."""
    db = connect()
    try:
        existing = db.fetchone("SELECT id FROM students WHERE email = ?", ("phani@demo.edu",))
        if existing:
            return

        uid = db.insert(
            """
            INSERT INTO students (name, email, reg_no, branch, section, college, password_hash, is_demo)
            VALUES (?, ?, ?, ?, ?, ?, ?, 1)
            """,
            (
                "Phani Kumar",
                "phani@demo.edu",
                "DEMO-231FA04001",
                "CSE - Data Science",
                "A",
                "Vignan Foundation of Science and Technology",
                hash_password("demo123"),
            ),
        )

        assignments = [
            ("Linear Algebra", "Linear Algebra Assignment [DEMO]", "Solve eigenvalue & diagonalization problem set", _d0(2), "High", "In Progress"),
            ("Engineering Chemistry", "Chemistry Lab Record [DEMO]", "Complete titration & polymer experiment observations", _d0(5), "Medium", "Pending"),
            ("Programming for Problem Solving", "C Programming Lab Record [DEMO]", "Write and test pointer & file handling programs", _d0(-1), "High", "Pending"),
            ("Technical English", "Technical Report Draft [DEMO]", "Prepare IEEE-style mini project abstract", _d0(9), "Low", "Completed"),
        ]
        for subject, title, desc, due, pri, status in assignments:
            submitted_at = _d0(0) if status in ("Completed", "Submitted") else None
            db.insert(
                """
                INSERT INTO assignments (student_id, subject, title, description, due_date, priority, status, submitted_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (uid, subject, title, desc, due, pri, status, submitted_at),
            )

        exams = [
            ("Mid-Term I [DEMO]", "Linear Algebra", _d0(10), "Internal", "Eigenvalues, Diagonalization, Cayley-Hamilton Theorem, Vector Spaces"),
            ("Mid-Term I [DEMO]", "Engineering Chemistry", _d0(14), "Internal", "Water Technology, Polymers, Electrochemistry, Corrosion"),
            ("End Semester [DEMO]", "Programming for Problem Solving", _d0(24), "Semester", "Arrays, Pointers, Dynamic Memory, Structures, File Handling"),
            ("Lab Practical [DEMO]", "C Programming Lab", _d0(7), "Practical", "Recursion, Sorting Algorithms, Linked List Basics"),
        ]
        for name, subject, ex_date, ex_type, syllabus in exams:
            topics = [t.strip() for t in syllabus.split(",") if t.strip()]
            progress = {t: (i == 0) for i, t in enumerate(topics)}
            db.insert(
                """
                INSERT INTO examinations (student_id, name, subject, exam_date, exam_type, syllabus, topic_progress_json)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (uid, name, subject, ex_date, ex_type, syllabus, json.dumps(progress)),
            )

        tasks = [
            ("Submit C lab observation book [DEMO]", _d0(0), "High", 0),
            ("Revise Eigenvalue properties [DEMO]", _d0(1), "Medium", 0),
            ("Morning code practice (45 mins) [DEMO]", _d0(0), "Low", 1),
            ("Prepare formula sheet for Chemistry [DEMO]", _d0(3), "Medium", 0),
            ("Return library reference book [DEMO]", _d0(-1), "High", 0),
        ]
        for title, due, pri, done in tasks:
            db.insert(
                """
                INSERT INTO daily_tasks (student_id, title, due_date, priority, done)
                VALUES (?, ?, ?, ?, ?)
                """,
                (uid, title, due, pri, done),
            )

        events = [
            ("Technical Seminar: AI in Healthcare [DEMO]", _d0(4), "Academic", "Main Auditorium, 10:00 AM"),
            ("Internal Marks Verification [DEMO]", _d0(11), "Department", "Verify Mid-1 attendance & marks"),
        ]
        for title, ev_date, cat, notes in events:
            db.insert(
                """
                INSERT INTO academic_events (student_id, title, event_date, category, notes)
                VALUES (?, ?, ?, ?, ?)
                """,
                (uid, title, ev_date, cat, notes),
            )

        # Seed 6 days of prior study logs so weekly charts & streak are immediately meaningful
        past_hours = [2.0, 3.0, 1.5, 3.5, 2.5, 2.0]
        past_tasks = [1, 2, 1, 3, 2, 1]
        for i, offset in enumerate([-6, -5, -4, -3, -2, -1]):
            db.insert(
                """
                INSERT INTO study_logs (student_id, log_date, hours, tasks_completed, subject, notes)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (uid, _d0(offset), past_hours[i], past_tasks[i], "General Study", "Demo study session"),
            )

        db.commit()
    finally:
        db.close()
