"""Loaded by Python itself when the GUI tests put this folder on PYTHONPATH.

Replaces every way the engine can reach a real application: agents, desktop
apps, the clipboard and the lists of open sessions. Everything else is real.
"""

import json
import os
import sys
from pathlib import Path

if os.environ.get("AI_BRIDGE_GUI_TEST"):
    import sqlite3
    import subprocess

    from ai_bridge import desktop, launch, remove

    root = Path(os.environ["AI_BRIDGE_GUI_TEST"])

    def record(kind, **values):
        with open(root / "outside.jsonl", "a", encoding="utf-8") as log:
            log.write(json.dumps({"kind": kind, **values}) + "\n")

    def open_sessions(_=None):
        path = root / "claude-open.json"
        return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else []

    def fake(build):
        def argv(executable, folder, workspace):
            agent = Path(__file__).with_name("fake_agent.py")
            return [sys.executable, str(agent), str(root / "outside.jsonl"), *build(executable, folder, workspace)]
        return argv

    def find_desktop(provider):
        return None if provider == "antigravity" else desktop.Installed("1.0-test", root / f"{provider}.exe")

    launch.COMMANDS.update({name: fake(build) for name, build in launch.COMMANDS.items()})
    launch.find_agent = lambda target: Path(sys.executable)
    launch._claude_sessions = open_sessions
    launch._open_antigravity_ids = set
    launch.antigravity_active_ids = lambda: set()
    launch.find_desktop = desktop.find_desktop = find_desktop
    launch.copy_text = lambda text: record("clipboard", text=text) is None
    launch.open_desktop = lambda provider, installed, workspace, prompt: record(
        "desktop", provider=provider, workspace=str(workspace), prompt=prompt)
    def delete(argv, folder):
        """What `codex delete` does, for the synthetic Codex store only."""
        record("delete", argv=argv[1:], cwd=str(folder))
        for path in (root / "codex" / "sessions").rglob(f"*{argv[-1]}.jsonl"):
            path.unlink()
        with sqlite3.connect(root / "codex" / "state_5.sqlite") as store:
            store.execute("DELETE FROM threads WHERE id = ?", (argv[-1],))
        return subprocess.CompletedProcess(argv, 0, "Deleted", "")

    remove._run = delete
    os.startfile = lambda *args: record("blocked", args=[str(a) for a in args])
