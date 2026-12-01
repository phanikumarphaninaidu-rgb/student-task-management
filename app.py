"""Root WSGI / Flask entry point for Vercel and local root execution."""

import os
from pathlib import Path
import sys

_ROOT = Path(__file__).resolve().parent
_BACKEND = str(_ROOT / "backend")
if _BACKEND not in sys.path:
    sys.path.insert(0, _BACKEND)

from backend.app import app, create_app  # noqa: E402, F401

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    app.run(host="127.0.0.1", port=port, debug=True)
