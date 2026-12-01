"""Unit and integration tests for Smart Student Task Manager Flask API."""

from datetime import date, timedelta
import os
from pathlib import Path
import sys
import tempfile
import unittest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def _d0(offset: int) -> str:
    return (date.today() + timedelta(days=offset)).isoformat()


class SmartPlannerApiTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self.tmp_dir.name, "test_planner.db")
        os.environ["DB_TYPE"] = "sqlite"
        os.environ["SQLITE_PATH"] = self.db_path
        os.environ["AI_API_KEY"] = ""  # Force deterministic rule-based mode in offline tests

        from app import create_app

        self.app = create_app()
        self.client = self.app.test_client()

    def tearDown(self):
        self.tmp_dir.cleanup()

    def _auth_headers(self, token: str) -> dict:
        return {"Authorization": f"Bearer {token}"}

    def _register_and_login(self, email="student1@college.edu", password="password123", name="Ananya Rao"):
        reg = self.client.post(
            "/api/register",
            json={
                "name": name,
                "email": email,
                "password": password,
                "reg_no": "231FA04111",
                "branch": "CSE",
                "section": "B",
                "college": "Test Engineering College",
            },
        )
        self.assertEqual(reg.status_code, 201)
        login = self.client.post("/api/login", json={"email": email, "password": password})
        self.assertEqual(login.status_code, 200)
        return login.get_json()["token"]

    def test_health_and_demo_account_isolation(self):
        health = self.client.get("/api/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.get_json()["status"], "ok")

        # Demo account exists and has seeded data
        demo_login = self.client.post("/api/login", json={"email": "phani@demo.edu", "password": "demo123"})
        self.assertEqual(demo_login.status_code, 200)
        demo_tok = demo_login.get_json()["token"]
        demo_assigns = self.client.get("/api/assignments", headers=self._auth_headers(demo_tok)).get_json()
        self.assertGreaterEqual(len(demo_assigns), 4)

        # Real registered student starts completely clean (isolated from demo data)
        real_tok = self._register_and_login()
        real_assigns = self.client.get("/api/assignments", headers=self._auth_headers(real_tok)).get_json()
        self.assertEqual(real_assigns, [])

    def test_registration_validation(self):
        bad_pw = self.client.post(
            "/api/register",
            json={"name": "Test", "email": "t@test.edu", "password": "123"},
        )
        self.assertEqual(bad_pw.status_code, 400)

        self._register_and_login(email="dup@test.edu")
        dup = self.client.post(
            "/api/register",
            json={"name": "Test2", "email": "dup@test.edu", "password": "password123"},
        )
        self.assertEqual(dup.status_code, 409)

    def test_assignments_crud_overdue_and_priority(self):
        tok = self._register_and_login()
        hdr = self._auth_headers(tok)

        # Smart priority check
        pri = self.client.get(f"/api/suggest-priority?due_date={_d0(2)}", headers=hdr).get_json()
        self.assertEqual(pri["priority"], "High")

        # Create overdue assignment
        res = self.client.post(
            "/api/assignments",
            headers=hdr,
            json={
                "subject": "DBMS",
                "title": "ER Diagram Lab",
                "description": "Normalize to 3NF",
                "due_date": _d0(-2),
                "priority": "High",
                "status": "Pending",
            },
        )
        self.assertEqual(res.status_code, 201)
        aid = res.get_json()["id"]

        items = self.client.get("/api/assignments", headers=hdr).get_json()
        self.assertEqual(len(items), 1)
        self.assertTrue(items[0]["is_overdue"])

        # Mark completed -> no longer overdue
        upd = self.client.put(f"/api/assignments/{aid}", headers=hdr, json={"status": "Completed"})
        self.assertEqual(upd.status_code, 200)
        items_after = self.client.get("/api/assignments", headers=hdr).get_json()
        self.assertFalse(items_after[0]["is_overdue"])

        # Delete
        dele = self.client.delete(f"/api/assignments/{aid}", headers=hdr)
        self.assertEqual(dele.status_code, 200)

    def test_exams_and_syllabus_progress(self):
        tok = self._register_and_login()
        hdr = self._auth_headers(tok)

        res = self.client.post(
            "/api/exams",
            headers=hdr,
            json={
                "name": "Mid-Term 1",
                "subject": "Operating Systems",
                "exam_date": _d0(5),
                "exam_type": "Internal",
                "syllabus": "Processes, Threads, Deadlocks, CPU Scheduling",
            },
        )
        self.assertEqual(res.status_code, 201)
        eid = res.get_json()["id"]

        self.client.put(
            f"/api/exams/{eid}",
            headers=hdr,
            json={"topic_progress": {"Processes": True, "Threads": True}},
        )
        exams = self.client.get("/api/exams", headers=hdr).get_json()
        self.assertEqual(exams[0]["syllabus_pct"], 50)
        self.assertEqual(exams[0]["days_left"], 5)

    def test_ai_planner_sessions_notifications_and_stats(self):
        tok = self._register_and_login()
        hdr = self._auth_headers(tok)

        plan_res = self.client.post(
            "/api/planner/generate",
            headers=hdr,
            json={
                "subject": "Data Structures",
                "exam_date": _d0(8),
                "hours": 2.5,
                "prep": 25,
                "topics": [
                    {"name": "Arrays & Linked Lists", "difficulty": "Easy"},
                    {"name": "Trees & Traversals", "difficulty": "Medium"},
                    {"name": "Graph Algorithms", "difficulty": "Hard"},
                ],
            },
        )
        self.assertEqual(plan_res.status_code, 201)
        sessions = plan_res.get_json()["sessions"]
        self.assertGreaterEqual(len(sessions), 4)
        self.assertEqual(sessions[-1]["kind"], "revision")

        # Complete first session -> logs study hours
        sid = sessions[0]["id"]
        self.client.put(f"/api/sessions/{sid}", headers=hdr, json={"done": 1})

        stats = self.client.get("/api/stats", headers=hdr).get_json()
        self.assertGreaterEqual(stats["total_study_hours"], 2.5)
        self.assertGreaterEqual(stats["streak_days"], 1)
        self.assertGreater(stats["productivity_score"], 0)

        # Snapshot report
        snap = self.client.post("/api/reports/snapshot", headers=hdr, json={})
        self.assertEqual(snap.status_code, 201)

    def test_ai_notes_and_concept_fallback(self):
        tok = self._register_and_login()
        hdr = self._auth_headers(tok)

        notes_res = self.client.post(
            "/api/ai/analyze-notes",
            headers=hdr,
            json={
                "notes": (
                    "Normalization is the process of organizing columns and tables in a relational database to reduce redundancy. "
                    "First normal form requires atomic column values. Second normal form removes partial functional dependencies. "
                    "Third normal form removes transitive dependencies between non-key attributes."
                )
            },
        )
        self.assertEqual(notes_res.status_code, 200)
        payload = notes_res.get_json()
        self.assertEqual(payload["mode"], "rule_based")
        self.assertTrue(len(payload["summary"]) > 0)
        self.assertTrue(len(payload["keywords"]) > 0)
        self.assertTrue(len(payload["exam_questions"]) > 0)

        exp_res = self.client.post(
            "/api/ai/explain",
            headers=hdr,
            json={"concept": "Third Normal Form"},
        )
        self.assertEqual(exp_res.status_code, 200)
        self.assertEqual(exp_res.get_json()["mode"], "rule_based")


if __name__ == "__main__":
    unittest.main()
