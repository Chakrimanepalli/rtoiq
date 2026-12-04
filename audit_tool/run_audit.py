"""Launcher: python audit_tool/run_audit.py <command> ...  (no install needed)."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "src"))

from rtoiq_audit.cli import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
