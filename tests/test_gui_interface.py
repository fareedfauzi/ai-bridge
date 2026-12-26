"""The JSON that the desktop interface relies on beyond Amendment 5's commands."""

import contextlib
import io
import json
import shutil
from datetime import datetime, timezone
from unittest import mock

from ai_bridge import launch as launcher
from ai_bridge.__main__ import main
from ai_bridge.handover import load_handover
from tests.support import BridgeCase, user


class GuiInterface(BridgeCase):
    def setUp(self):
        super().setUp()
        self.add_row("antigravity", "one")
        self.add_transcript("antigravity", "one", full=[user(0, "Do it")])
        self.claude = []
        for name, value in (("find_agent", self.tmp / "agent.exe"), ("_open_antigravity_ids", set())):
            patcher = mock.patch.object(launcher, name, return_value=value)
            patcher.start()
            self.addCleanup(patcher.stop)
        patcher = mock.patch.object(launcher, "_claude_sessions", side_effect=lambda _: self.claude)
        patcher.start()
        self.addCleanup(patcher.stop)

    def json(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(main(list(args)), 0)
        return json.loads(out.getvalue())

    def check(self, target="codex", surface="cli"):
        self.handover = getattr(self, "handover", None) or self.json("prepare", "one", "--json")["handover_id"]
        return self.json("check", self.handover, "--target", target, "--surface", surface)

    def test_ready_destination(self):
        self.git("init", "-b", "main")
        (self.project / "new.txt").write_text("x")
        report = self.check()
        self.assertEqual((report["problem"], report["busy"], report["delivery"]), ("", False, "automated"))
        self.assertEqual(report["workspace"], {"path": str(self.project), "exists": True, "is_git": True,
                                               "branch": report["workspace"]["branch"], "changed_files": 1})
        self.assertIn("may add its own context", report["added_context"])
        self.assertEqual({n["level"] for n in report["notices"]}, {"note"})
        self.assertEqual(load_handover(self.handover)[1]["launches"], [])

    def test_busy_session_is_reported_and_does_not_raise(self):
        self.claude = [{"cwd": str(self.project), "status": "busy", "pid": 7}]
        report = self.check()
        self.assertTrue(report["busy"])
        self.assertIn("pid 7", [n["text"] for n in report["notices"] if n["level"] == "warning"][0])
        self.claude[0]["status"] = "idle"
        self.assertFalse(self.check()["busy"])

    def test_problems_are_data(self):
        self.assertIn("already belongs", self.check("antigravity")["problem"])
        self.assertIn("not found on this computer", self.check("codex", "desktop")["problem"])
        shutil.rmtree(self.project)
        report = self.check()
        self.assertIn("Workspace does not exist", report["problem"])
        self.assertFalse(report["workspace"]["exists"])

    def test_assisted_desktop_explains_itself(self):
        with mock.patch.object(launcher, "find_desktop", return_value=mock.Mock()):
            report = self.check("opencode", "desktop")
        self.assertEqual((report["problem"], report["delivery"]), ("", "assisted"))
        self.assertIn("paste the prompt", report["steps"])
        self.assertIn("HANDOVER.md", report["prompt"])
        self.assertTrue(report["limitation"])

    def test_permission_warning_matches_the_terminal(self):
        self.assertIn("without asking", self.check("opencode")["permissions"])
        self.assertIn("own settings decide", self.check("codex")["permissions"])

    def test_remapped_workspace_keeps_the_original_on_record(self):
        moved = self.tmp / "moved"
        moved.mkdir()
        prepared = self.json("prepare", "one", "--workspace", str(moved), "--json")
        folder, meta = load_handover(prepared["handover_id"])
        self.assertEqual((meta["workspace"], meta["source_workspace"]), (str(moved), str(self.project)))
        document = (folder / "HANDOVER.md").read_text(encoding="utf-8")
        self.assertIn(f"`{moved}` (selected by the user; the session recorded `{self.project}`)", document)

    def test_the_same_id_in_two_applications(self):
        shared = "0000000a-aaaa-4bbb-8ccc-dddddddddddd"
        self.add_row("antigravity", shared)
        self.add_transcript("antigravity", shared, full=[user(0, "Do it")])
        path = self.tmp / "claude" / "projects" / "p" / f"{shared}.jsonl"
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps({"type": "user", "uuid": "a", "sessionId": shared, "cwd": str(self.project), "entrypoint": "cli",
                                    "timestamp": "2026-01-01T00:00:00Z", "message": {"role": "user", "content": "Other"}}) + "\n", encoding="utf-8")
        with contextlib.redirect_stderr(io.StringIO()) as error:
            self.assertEqual(main(["prepare", shared, "--json"]), 1)
        self.assertIn("ambiguous", error.getvalue())
        for provider in ("antigravity", "claude"):
            self.assertEqual(self.json("prepare", shared, "--provider", provider, "--json")["source_provider"], provider)

    def test_list_reports_whether_the_workspace_exists(self):
        self.add_row("antigravity", "two", workspace_uris="[]", last_modified_time=datetime.now(timezone.utc).isoformat())
        found = {s["session_id"]: s["workspace_exists"] for s in self.json("list", "--json")["sessions"]}
        self.assertEqual(found, {"one": True, "two": False})
        self.assertIn("handovers", self.json("history")["directory"])
