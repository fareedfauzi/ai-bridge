"""One version everywhere: engine, desktop application, lock file and changelog."""

import json
import re
import unittest
from pathlib import Path

from ai_bridge import __version__

ROOT = Path(__file__).resolve().parents[1]


class Version(unittest.TestCase):
    def test_every_file_names_the_same_version(self):
        package = json.loads((ROOT / "desktop" / "package.json").read_text(encoding="utf-8"))
        lock = json.loads((ROOT / "desktop" / "package-lock.json").read_text(encoding="utf-8"))
        changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
        latest = re.search(r"^## \[(\d+\.\d+\.\d+)\]", changelog, re.M).group(1)
        self.assertEqual({__version__}, {package["version"], lock["version"], lock["packages"][""]["version"], latest})
