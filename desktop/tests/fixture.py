"""Build a synthetic home with sessions of all four providers. Usage: python fixture.py <empty folder>

Prints the environment for the application as JSON. No real session is read.
"""

import json
import os
import sqlite3
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
from tests.isolation import isolated_env  # noqa: E402
from tests.support import FAKE_KEY, file_uri, planner, result, user  # noqa: E402
from tests.test_antigravity import BridgeCase  # noqa: E402
from tests.test_claude import ClaudeCase, reply, typed, use  # noqa: E402
from tests.test_codex import CodexCase, replied, said  # noqa: E402
from tests.test_opencode import OpenCodeCase, asks, says, text, tool  # noqa: E402

NOW = datetime.now(timezone.utc)
HOSTILE = "<img src=x onerror=\"document.title='INJECTED'\"><script>document.title='INJECTED'</script> [link](javascript:alert(1))"


def ago(**values):
    return NOW - timedelta(**values)


def stamp(when):
    return when.isoformat().replace("+00:00", "Z")


def project(root, name, git=True):
    folder = root / "projects" / name
    folder.mkdir(parents=True)
    (folder / "app.py").write_text("print('hello')\n", encoding="utf-8")
    if git:
        run = lambda *a: subprocess.run(["git", "-c", "user.name=T", "-c", "user.email=t@example.invalid", "-c", "core.autocrlf=false",  # noqa: E731
                                         *a], cwd=folder, check=True, capture_output=True)
        run("init", "-b", "main")
        run("add", ".")
        run("commit", "-m", "start")
        (folder / "app.py").write_text("print('changed')\n", encoding="utf-8")
        (folder / "notes.md").write_text("draft\n", encoding="utf-8")
    return folder


def main(root):
    root = Path(root).resolve()
    env = isolated_env(root)
    tracker, parcel = project(root, "expense-tracker"), project(root, "parcel & co's (ü) 100%")
    notes, gone = project(root, "notes-site", git=False), root / "projects" / "deleted-project"

    class Data(ClaudeCase, CodexCase, OpenCodeCase):
        def runTest(self):
            pass

    data = Data()
    data.tmp, data.home, data.codex, data.claude = root, root / "gemini", root / "codex", root / "claude"
    data.db_path = root / "data" / "opencode" / "opencode.db"
    data.db_path.parent.mkdir(parents=True, exist_ok=True)

    def antigravity(number, title, where, when, store="antigravity", request="Build it", extra=()):
        identifier = f"{number:08d}-1111-4111-8111-111111111111"
        data.project = where
        data.add_row(store, identifier, title=title, workspace_uris=json.dumps([file_uri(where)]),
                     last_modified_time=when.isoformat(sep=" "))
        data.add_transcript(store, identifier, full=[
            user(0, request), planner(1, "I will start.", [("run_command", {"CommandLine": "python -m unittest"})]),
            result(2, "OK"), planner(3, "Requirements 1 to 4 are done."), *extra])

    antigravity(10000001, "Build the expense tracker", tracker, ago(hours=3),
                request="Build an expense tracker.\n\n1. Add expenses\n2. Store them as JSON\n3. List them\n4. Totals\n5. Export to CSV")
    antigravity(10000002, HOSTILE, notes, ago(days=1), "antigravity-cli", request=HOSTILE)
    antigravity(10000003, "Work in a folder that no longer exists", gone, ago(days=9))

    data.project = parcel
    for number, title, source, origin, when in (
            (1, "Add parcel validation", "vscode", "Codex Desktop", ago(hours=5)),
            (2, "Fix the label printer queue", "cli", "codex_cli_rs", ago(days=2))):
        identifier = f"2000000{number}-aaaa-7bbb-8ccc-dddddddddddd"
        path = data.rollout(identifier, [said(f"{title}. Errors must read 'Weight missing'."), replied("Validation is half done.")],
                            source=source, originator=origin)
        data.index(identifier, path, source=source, title=title, updated_at=int(when.timestamp()))

    data.project = tracker
    for number, title, entry, when in ((1, "Review the CSV export", "claude-desktop", ago(hours=1)),
                                       (2, "Rotate the test key", "cli", ago(days=3))):
        at = {"timestamp": stamp(when)}
        secret = f" The old key was {FAKE_KEY}." if number == 2 else ""
        data.session(f"3000000{number}-aaaa-4bbb-8ccc-dddddddddddd", [
            typed("a", f"{title}.{secret}", **at),
            reply("b", "Looking.", use("t1", "Edit", file_path=str(tracker / "app.py"), old_string="a", new_string="b"), parent="a", **at),
            {"type": "ai-title", "aiTitle": title}], entrypoint=entry)

    data.project = notes
    data.v2(asks("Write the about page"), says(text("Drafted."), tool("write", path=str(notes / "about.md"))),
            session_id="ses_aaaa1111ffeAbCdEfGhIjKlMn", title="Write the about page", time_updated=int(ago(minutes=30).timestamp() * 1000))
    for index in range(150):  # enough rows to test scrolling and "show more"
        antigravity(50000000 + index, f"Archived task {index + 1:03d}", notes, ago(days=20, hours=index))

    env.update(AI_BRIDGE_GUI_TEST=str(root), PYTHONDONTWRITEBYTECODE="1",
               PYTHONPATH=f"{Path(__file__).with_name('engine_stub')}{os.pathsep}{REPO}")
    print(json.dumps({"env": env, "tracker": str(tracker), "parcel": str(parcel), "notes": str(notes)}))


if __name__ == "__main__":
    main(sys.argv[1])
