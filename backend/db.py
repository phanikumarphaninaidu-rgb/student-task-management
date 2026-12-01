"""Database abstraction layer supporting SQLite (default) and MySQL."""

import os
import sqlite3
from pathlib import Path
from typing import Any, Iterable, Optional

BASE_DIR = Path(__file__).resolve().parent


def get_db_type() -> str:
    return os.environ.get("DB_TYPE", "sqlite").strip().lower()


def get_sqlite_path() -> str:
    raw = os.environ.get("SQLITE_PATH", "").strip()
    if raw:
        p = Path(raw)
        if not p.is_absolute():
            p = BASE_DIR / p
        return str(p)
    if os.environ.get("VERCEL"):
        return "/tmp/smart_planner.db"
    return str(BASE_DIR / "smart_planner.db")


class DBConnection:
    """Thin uniform wrapper over sqlite3 and mysql.connector connections."""

    def __init__(self, conn: Any, db_type: str):
        self.conn = conn
        self.db_type = db_type

    def _adapt(self, sql: str) -> str:
        if self.db_type == "mysql":
            return sql.replace("?", "%s")
        return sql

    def execute(self, sql: str, params: Iterable[Any] = ()) -> Any:
        cur = self.conn.cursor(dictionary=True) if self.db_type == "mysql" else self.conn.cursor()
        cur.execute(self._adapt(sql), tuple(params))
        return cur

    def fetchone(self, sql: str, params: Iterable[Any] = ()) -> Optional[dict]:
        cur = self.execute(sql, params)
        row = cur.fetchone()
        cur.close()
        if row is None:
            return None
        return dict(row)

    def fetchall(self, sql: str, params: Iterable[Any] = ()) -> list[dict]:
        cur = self.execute(sql, params)
        rows = cur.fetchall()
        cur.close()
        return [dict(r) for r in rows]

    def insert(self, sql: str, params: Iterable[Any] = ()) -> int:
        cur = self.execute(sql, params)
        last_id = cur.lastrowid
        cur.close()
        return int(last_id)

    def commit(self) -> None:
        self.conn.commit()

    def close(self) -> None:
        self.conn.close()


def connect() -> DBConnection:
    db_type = get_db_type()
    if db_type == "mysql":
        import mysql.connector

        conn = mysql.connector.connect(
            host=os.environ.get("MYSQL_HOST", "127.0.0.1"),
            port=int(os.environ.get("MYSQL_PORT", "3306")),
            user=os.environ.get("MYSQL_USER", "root"),
            password=os.environ.get("MYSQL_PASSWORD", ""),
            database=os.environ.get("MYSQL_DATABASE", "smart_student_planner"),
        )
        return DBConnection(conn, "mysql")

    sqlite_path = get_sqlite_path()
    os.makedirs(os.path.dirname(sqlite_path), exist_ok=True)
    conn = sqlite3.connect(sqlite_path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return DBConnection(conn, "sqlite")


def init_db() -> None:
    """Initialize tables if they do not exist."""
    db_type = get_db_type()
    if db_type == "mysql":
        schema_file = BASE_DIR / "schema.sql"
        sql_text = schema_file.read_text(encoding="utf-8")
        conn = connect()
        try:
            cur = conn.conn.cursor()
            for stmt in [s.strip() for s in sql_text.split(";") if s.strip()]:
                if stmt.upper().startswith(("CREATE DATABASE", "USE ")):
                    continue
                cur.execute(stmt)
            conn.commit()
            cur.close()
        finally:
            conn.close()
        return

    schema_file = BASE_DIR / "schema_sqlite.sql"
    sql_text = schema_file.read_text(encoding="utf-8")
    conn = connect()
    try:
        conn.conn.executescript(sql_text)
        conn.commit()
    finally:
        conn.close()
