"""Authentication and student-scoped authorization helpers."""

import base64
import hashlib
import hmac
import json
import os
import time
from functools import wraps
from typing import Optional

from flask import g, jsonify, request
from werkzeug.security import check_password_hash, generate_password_hash


def _secret_key() -> bytes:
    return os.environ.get("SECRET_KEY", "dev-smart-student-planner-secret").encode("utf-8")


def hash_password(password: str) -> str:
    return generate_password_hash(password, method="pbkdf2:sha256")


def verify_password(password: str, password_hash: str) -> bool:
    return check_password_hash(password_hash, password)


def create_token(student_id: int, ttl_seconds: int = 60 * 60 * 24 * 7) -> str:
    payload = {
        "sub": int(student_id),
        "exp": int(time.time()) + ttl_seconds,
    }
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hmac.new(_secret_key(), b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def verify_token(token: str) -> Optional[int]:
    if not token or "." not in token:
        return None
    try:
        b64, sig = token.split(".", 1)
        expected = hmac.new(_secret_key(), b64.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        padded = b64 + "=" * (-len(b64) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        return int(payload["sub"])
    except Exception:
        return None


def require_auth(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        auth_header = request.headers.get("Authorization", "")
        token = ""
        if auth_header.startswith("Bearer "):
            token = auth_header[7:].strip()
        student_id = verify_token(token)
        if not student_id:
            return jsonify({"error": "Authentication required or session expired"}), 401
        g.student_id = student_id
        return fn(*args, **kwargs)

    return wrapper
