"""Synthetic Antigravity stores and projects. Nothing here comes from a real session."""

import json
import os
import sqlite3
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

APP_COLUMNS = {
    "conversation_id": "TEXT", "title": "TEXT", "preview": "TEXT", "step_count": "INTEGER",
    "last_modified_time": "datetime", "workspace_uris": "TEXT", "status": "TEXT", "source": "TEXT",
    "parent_conversation_id": "TEXT", "nesting_depth": "INTEGER", "app_data_dir": "TEXT",
}
CLI_COLUMNS = {**APP_COLUMNS, "non_top_level": "NUMERIC", "pinned": "NUMERIC"}
IDLE = "CASCADE_RUN_STATUS_IDLE"
FAKE_KEY = "sk-ant-api03-" + "FAKEfake0123456789" * 2


def file_uri(path):
    """The percent-encoded form Antigravity uses, e.g. file:///c%3A/My%20Work"""
    text = Path(path).as_posix().replace("%", "%25").replace(" ", "%20").replace("#", "%23")
    if text.startswith("/"):  # Linux
        return "file://" + text
    return "file:///" + text[0].lower() + text[1:].replace(":", "%3A", 1)


def user(step, text, **extra):
    content = (f"<USER_REQUEST>\n{text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\n"
               "The current local time is: INJECTED-CLOCK.\n</ADDITIONAL_METADATA>")
    return {"step_index": step, "type": "USER_INPUT", "source": "USER_EXPLICIT", "status": "DONE",
            "created_at": "2026-01-01T00:00:00Z", "content": content, **extra}


def planner(step, text="", calls=(), **extra):
    record = {"step_index": step, "type": "PLANNER_RESPONSE", "source": "MODEL", "status": "DONE",
              "created_at": "2026-01-01T00:00:00Z", "thinking": "HIDDEN-REASONING", **extra}
    if text:
        record["content"] = text
    if calls:
        record["tool_calls"] = [{"name": name, "args": args} for name, args in calls]
    return record


def result(step, text="", status="DONE", **extra):
    return {"step_index": step, "type": "GENERIC", "source": "MODEL", "status": status,
            "created_at": "2026-01-01T00:00:00Z",
            "content": f"Created At: now\nCompleted At: now\n{text}", **extra}


def tree_bytes(root):
    return {p.relative_to(root): p.read_bytes() for p in Path(root).rglob("*") if p.is_file()}


class BridgeCase(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name).resolve()
        self.home = self.tmp / "gemini"
        self.project = self.tmp / "My Project & Co"
        self.project.mkdir()
        env = {"ANTIGRAVITY_HOME": str(self.home), "AI_BRIDGE_HOME": str(self.tmp / "bridge"),
               "CODEX_HOME": str(self.tmp / "codex"),
               "CLAUDE_CONFIG_DIR": str(self.tmp / "claude"), "XDG_DATA_HOME": str(self.tmp / "data"),
               "OPENCODE_DB": ""}
        # No test may find, let alone open, a desktop application that is really installed.
        for patcher in (mock.patch.dict(os.environ, env), mock.patch("ai_bridge.launch.find_desktop", return_value=None),
                        mock.patch("os.startfile", side_effect=AssertionError("a test tried to open something"), create=True)):
            patcher.start()
            self.addCleanup(patcher.stop)

    def db(self, store):
        return self.home / store / "conversation_summaries.db"

    def add_row(self, store, session_id, columns=None, **values):
        columns = columns or (CLI_COLUMNS if store == "antigravity-cli" else APP_COLUMNS)
        self.db(store).parent.mkdir(parents=True, exist_ok=True)
        row = {"conversation_id": session_id, "title": f"Title {session_id}", "status": IDLE, "source": "",
               "last_modified_time": "2026-01-02 03:04:05.1234567+08:00", "app_data_dir": store,
               "workspace_uris": json.dumps([file_uri(self.project)]), "parent_conversation_id": "",
               "nesting_depth": 0, "non_top_level": 0, **values}
        row = {k: v for k, v in row.items() if k in columns}
        connection = sqlite3.connect(self.db(store))
        with connection:
            spec = ", ".join(f"{k} {v}" for k, v in columns.items())
            connection.execute(f"CREATE TABLE IF NOT EXISTS conversation_summaries ({spec})")
            connection.execute(f"INSERT INTO conversation_summaries ({', '.join(row)}) "
                               f"VALUES ({', '.join('?' * len(row))})", list(row.values()))
        connection.close()

    def add_transcript(self, store, session_id, full=None, compact=None, tail=""):
        logs = self.home / store / "brain" / session_id / ".system_generated" / "logs"
        logs.mkdir(parents=True, exist_ok=True)
        for name, records in (("transcript_full.jsonl", full), ("transcript.jsonl", compact)):
            if records is not None:
                text = "".join(json.dumps(r) + "\n" for r in records) + tail
                (logs / name).write_text(text, encoding="utf-8")

    def git(self, *args):
        done = subprocess.run(["git", "-c", "user.name=T", "-c", "user.email=t@example.invalid",
                               "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", *args],
                              cwd=self.project, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout
