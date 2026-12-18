"""Isolate the app database before test modules import model metadata."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory

_test_directory = TemporaryDirectory(prefix="ecm-tests-")
os.environ["DATABASE_URL"] = f"sqlite:///{Path(_test_directory.name) / 'app.db'}"
