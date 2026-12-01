"""Vercel Serverless Function entry point."""

from pathlib import Path
import sys

_ROOT = Path(__file__).resolve().parents[1]
_BACKEND = str(_ROOT / "backend")
if _BACKEND not in sys.path:
    sys.path.insert(0, _BACKEND)

from backend.app import app  # noqa: E402, F401
