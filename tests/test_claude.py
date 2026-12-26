import contextlib
import io
import json
import subprocess
from pathlib import Path
from unittest import mock

from ai_bridge import claude
from ai_bridge import launch as launcher
from ai_bridge.__main__ import main
from ai_bridge.handover import build_handover
from ai_bridge.launch import check_target
from ai_bridge.models import BridgeError
from ai_bridge.sources import list_sessions
from ai_bridge.workspace import snapshot
from tests.support import FAKE_KEY, BridgeCase, tree_bytes

ONE, TWO = (f"0000000{n}-aaaa-4bbb-8ccc-dddddddddddd" for n in (1, 2))


def typed(uuid, text, parent=None, **extra):
    return {"type": "user", "uuid": uuid, "parentUuid": parent, "timestamp": "2026-01-01T00:00:00Z",
            "message": {"role": "user", "content": text}, **extra}


def reply(uuid, *blocks, parent=None, stop="end_turn", **extra):
    content = [{"type": "text", "text": b} if isinstance(b, str) else b for b in blocks]
    return {"type": "assistant", "uuid": uuid, "parentUuid": parent, "timestamp": "2026-01-01T00:00:00Z",
            "message": {"role": "assistant", "content": content, "stop_reason": stop}, **extra}


def use(identifier, name, **args):
    return {"type": "tool_use", "id": identifier, "name": name, "input": args}


def done(uuid, identifier, text="", error=False, details=None, parent=None):
    block = {"type": "tool_result", "tool_use_id": identifier, "content": text, "is_error": error}
    return typed(uuid, [block], parent, toolUseResult=details)


class ClaudeCase(BridgeCase):
    def setUp(self):
        super().setUp()
        self.claude = self.tmp / "claude"

    def session(self, session_id, records, folder="C--proj", tail="", **common):
        path = self.claude / "projects" / folder / f"{session_id}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        common = {"sessionId": session_id, "cwd": str(self.project), "entrypoint": "cli", **common}
        path.write_text("".join(json.dumps({**common, **r}) + "\n" for r in records) + tail, encoding="utf-8")
        return path

    def extract(self, *records, **options):
        self.session(ONE, records, **options)
        return claude.extract_session(claude.list_sessions()[0][0])

    def texts(self, out):
        return [e.text for e in out.events]


class Listing(ClaudeCase):
    def test_fields_and_title_preference(self):
        title = {"type": "ai-title", "aiTitle": "Automatic"}
        self.session(ONE, [typed("a", "First\nprompt", cwd=str(self.project)), reply("b", "x", cwd="C:\\elsewhere"), title,
                           {"type": "ai-title", "aiTitle": "Newer"}], entrypoint="claude-desktop")
        self.session(TWO, [typed("a", "First\nprompt")])
        found = {s.session_id: s for s in claude.list_sessions()[0]}
        self.assertEqual((found[ONE].title, found[ONE].surface), ("Newer", "app"))
        self.assertEqual((found[TWO].title, found[TWO].surface), ("First prompt", "cli"))
        self.assertEqual((found[ONE].workspace, found[ONE].transcript), (self.project, "full"))
        self.assertEqual(found[ONE].updated_at.isoformat(), "2026-01-01T00:00:00+00:00")
        self.session(ONE, [typed("a", "x"), {"type": "custom-title", "customTitle": "Mine"}, title])
        self.assertIn("Mine", [s.title for s in claude.list_sessions()[0]])

    def test_same_session_in_two_folders_is_listed_once(self):
        self.session(ONE, [typed("a", "old")], folder="C--old")
        self.session(ONE, [typed("a", "new", timestamp="2026-02-02T00:00:00Z")], folder="C--new")
        self.assertEqual([s.title for s in claude.list_sessions()[0]], ["new"])

    def test_subagents_and_other_files(self):
        self.session(ONE, [typed("a", "main")])
        self.session("agent-abc123", [typed("s", "sub", isSidechain=True)], folder=f"C--proj/{ONE}/subagents")
        self.session("journal", [typed("a", "not a session")])
        self.session(TWO, [{"type": "mode", "mode": "x"}])  # opened but never used
        sessions = {s.session_id: s for s in claude.list_sessions()[0]}
        self.assertEqual({k: s.is_subagent for k, s in sessions.items()}, {ONE: False, "agent-abc123": True})
        self.assertEqual(self.texts(claude.extract_session(sessions["agent-abc123"])), ["sub"])

    def test_missing_store_and_deleted_transcript(self):
        self.assertIn("not found", claude.list_sessions()[1][0])
        path = self.session(ONE, [typed("a", "x")])
        session = claude.list_sessions()[0][0]
        path.unlink()
        self.assertIn("No transcript", claude.extract_session(session).notes[0])

    def test_unified_list_filters_and_moved_workspace(self):
        self.add_row("antigravity", "ag-session")
        self.session(ONE, [typed("a", "x")], cwd=str(self.tmp / "gone"))
        self.assertEqual({s.provider for s in list_sessions()[0]}, {"antigravity", "claude"})
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err), \
                mock.patch("ai_bridge.__main__.claude_session_status", return_value="busy"):
            self.assertEqual(main(["list", "--provider", "claude", "--project", "gone", "--session", ONE[:8]]), 0)
            self.assertEqual(main(["prepare", ONE]), 1)
            self.assertEqual(main(["prepare", ONE, "--workspace", str(self.project)]), 0)
        self.assertIn("claude cli", out.getvalue())
        self.assertIn("1 of 1", out.getvalue())
        self.assertIn("Workspace not available", err.getvalue())
        self.assertIn("open in Claude Code now (status busy)", out.getvalue())
        self.assertTrue(out.getvalue().rstrip().endswith("--target codex|antigravity|opencode"))

    def test_reading_changes_nothing_and_skips_credentials(self):
        self.session(ONE, [typed("a", "x")])
        (self.claude / ".credentials.json").write_text("SECRET")
        before = tree_bytes(self.claude)
        real_open, opened = io.open, []
        with mock.patch("io.open", side_effect=lambda f, *a, **k: opened.append(str(f)) or real_open(f, *a, **k)):
            claude.extract_session(claude.list_sessions()[0][0])
        self.assertEqual(tree_bytes(self.claude), before)
        self.assertTrue(opened)
        self.assertFalse([name for name in opened if "credentials" in name])


class Extraction(ClaudeCase):
    def test_only_real_conversation_is_kept(self):
        out = self.extract(
            typed("a", "GOAL <system-reminder>INJECTED</system-reminder>"),
            typed("b", "INJECTED", isMeta=True), typed("c", "INJECTED", origin={"kind": "task-notification"}),
            typed("d", "<local-command-stdout>INJECTED</local-command-stdout>"),
            typed("e", "<command-name>/review</command-name>\n<command-args>file.py</command-args>"),
            typed("f", "embedded INJECTED", isSidechain=True),
            {"type": "attachment", "uuid": "g", "attachment": {"type": "queued_command", "prompt": "ALSO THIS", "commandMode": "prompt"}},
            {"type": "attachment", "uuid": "h", "attachment": {"type": "queued_command", "prompt": "INJECTED", "commandMode": "task-notification"}},
            {"type": "attachment", "uuid": "i", "attachment": {"type": "instructions", "content": "INJECTED"}},
            {"type": "api-request-blob", "message": {"role": "user", "content": [{"type": "text", "text": "INJECTED"}]}},
            reply("j", {"type": "thinking", "thinking": "INJECTED"}, "ANSWER"), reply("j", "ANSWER"))
        self.assertEqual(self.texts(out), ["GOAL", "/review file.py", "ALSO THIS", "ANSWER"])
        self.assertEqual(out.notes, [])

    def test_tool_outcomes(self):
        out = self.extract(
            typed("a", "x"),
            reply("b", use("1", "Bash", command="make"), use("2", "PowerShell", command="ls"), use("3", "Edit", file_path="a.py"),
                  use("4", "Write", file_path="b.py"), use("5", "Read", file_path="c.py"), use("6", "Bash", command="serve"),
                  use("7", "Bash", command="slow"), use("8", "Bash", command="unanswered"), stop="tool_use"),
            done("c", "1", "Exit code 2\nboom", error=True), done("d", "2", "Exit code 5 is only text"),
            done("e", "3", "File has not been read yet", error=True), done("f", "4", [{"type": "text", "text": "ok"}]),
            done("g", "5", "body"), done("h", "6", "started", details={"backgroundTaskId": "x"}),
            done("i", "7", "part", details={"interrupted": True}))
        self.assertEqual([(t.kind, t.command or t.path, t.outcome, t.exit_code) for t in out.tools], [
            ("command", "make", "failed", 2), ("command", "ls", "ok", None), ("edit", "a.py", "failed", None),
            ("edit", "b.py", "ok", None), ("read", "c.py", "ok", None), ("command", "serve", "running", None),
            ("command", "slow", "failed", None), ("command", "unanswered", "unknown", None)])
        self.assertIn("no final reply", out.notes[0])

    def test_task_lists(self):
        todos = [{"content": "A", "status": "completed"}, {"content": "B", "status": "in_progress"}]
        out = self.extract(typed("a", "x"), reply("b", use("1", "TodoWrite", todos=todos)), done("c", "1"),
                           reply("d", use("2", "TodoWrite", todos=[])), done("e", "2", "refused", error=True))
        self.assertEqual(out.tasks.items, [("done", "A"), ("in_progress", "B")])
        out = self.extract(
            typed("a", "x"), reply("b", use("1", "TaskCreate", subject="A"), use("2", "TaskCreate", subject="B"), use("3", "TaskCreate", subject="C")),
            done("c", "1", details={"task": {"id": "1"}}), done("d", "2", "Task #2 created"), done("e", "3", "Task #3 created"),
            reply("f", use("4", "TaskUpdate", taskId="1", status="completed"), use("5", "TaskUpdate", taskId="3", status="deleted")),
            done("g", "4"), done("h", "5"))
        self.assertEqual(out.tasks.items, [("done", "A"), ("pending", "B")])

    def test_compaction_becomes_a_checkpoint(self):
        out = self.extract(
            typed("a", "GOAL"), reply("b", "x", parent="a"),
            {"type": "system", "subtype": "compact_boundary", "uuid": "c", "parentUuid": None, "logicalParentUuid": "b"},
            typed("d", "SUMMARY", parent="c", isCompactSummary=True), typed("e", "NEXT", parent="d"), reply("f", "y", parent="e"))
        self.assertEqual([(e.kind, e.text) for e in out.events], [
            ("user", "GOAL"), ("assistant", "x"), ("checkpoint", "SUMMARY"), ("user", "NEXT"), ("assistant", "y")])

    def test_rewound_branch_is_left_out_but_its_edits_remain(self):
        out = self.extract(
            typed("a", "GOAL"), reply("b", "ok", parent="a"),
            typed("c", "WRONG WAY", parent="b"), reply("d", "going wrong", use("1", "Write", file_path="w.py"), parent="c"),
            done("e", "1", parent="d"),
            typed("f", "RIGHT WAY", parent="b"), reply("g", "good", parent="f"))
        self.assertEqual(self.texts(out), ["GOAL", "ok", "RIGHT WAY", "good"])
        self.assertEqual([t.path for t in out.tools], ["w.py"])
        self.assertIn("1 request(s) on branches the user rewound", out.notes[0])

    def test_unclear_trees_lose_nothing(self):
        parallel = self.extract(
            typed("a", "GOAL"), reply("b", "first", use("1", "Read", file_path="x"), parent="a"),
            reply("c", "second", use("2", "Read", file_path="y"), parent="b"),
            done("d", "1", parent="b"), done("e", "2", parent="c"), reply("f", "end", parent="d"))
        self.assertEqual(self.texts(parallel), ["GOAL", "first", "second", "end"])
        separate_roots = self.extract(typed("a", "ONE"), reply("b", "x", parent="a"), typed("c", "TWO", parent="missing"),
                                      reply("d", "y", parent="c"))
        self.assertEqual(self.texts(separate_roots), ["ONE", "x", "TWO", "y"])
        loop = self.extract(typed("a", "ONE", parent="b"), reply("b", "x", parent="a"))
        self.assertEqual(self.texts(loop), ["ONE", "x"])

    def test_interruptions_and_provider_errors(self):
        out = self.extract(typed("a", "GOAL"), reply("b", "Usage limit reached", isApiErrorMessage=True))
        self.assertEqual((self.texts(out), out.tools[0].output), (["GOAL"], "Usage limit reached"))
        self.assertIn("no final reply", out.notes[0])
        out = self.extract(typed("a", "GOAL"), reply("b", "x"), typed("c", [{"type": "text", "text": "[Request interrupted by user]"}]))
        self.assertEqual(self.texts(out), ["GOAL", "x"])
        self.assertIn("interrupted the last turn", out.notes[0])

    def test_call_saved_only_as_started(self):
        started = {"type": "call-started", "toolUseId": "9", "name": "Edit", "input": {"file_path": "late.py"}}
        out = self.extract(typed("a", "GOAL"), started)
        self.assertEqual([(t.path, t.outcome) for t in out.tools], [("late.py", "unknown")])
        self.assertIn("never saved in full", out.notes[0])

    def test_malformed_records(self):
        out = self.extract(typed("a", "GOAL"), {"type": "user", "message": None}, {"type": "assistant", "message": "x"},
                           {"type": "attachment", "attachment": 5}, {"type": "call-started", "toolUseId": "1", "input": "x"},
                           tail='{broken}\n{"type":"assistant","message":{"content":[{"type":"te')
        self.assertEqual(self.texts(out), ["GOAL"])
        self.assertIn("1 unreadable", out.notes[0])
        self.assertIn("partial_tail", out.notes[1])

    def test_handover_document(self):
        out = self.extract(typed("a", "Build ALPHA"), reply("b", "half done", use("1", "Bash", command="make")),
                           done("c", "1", f"Exit code 1\nTOKEN={FAKE_KEY}\nboom", error=True))
        text = build_handover(claude.list_sessions()[0][0], out, snapshot(self.project))
        for expected in ("local Claude Code session", "(Claude Code CLI)", "Build ALPHA", "exit 1: `make`", "boom", "half done"):
            self.assertIn(expected, text)
        for hidden in (FAKE_KEY, "Antigravity", "Codex"):
            self.assertNotIn(hidden, text)


class Destination(ClaudeCase):
    def test_claude_sessions_go_to_codex_not_back_to_claude(self):
        check_target("codex", "cli", "claude")
        with self.assertRaisesRegex(BridgeError, "Resume it there"):
            check_target("claude", "cli", "claude")

    def test_open_session_detection(self):
        agents = [{"sessionId": ONE, "status": "busy"}, {"sessionId": TWO, "status": "done"}]
        listing = subprocess.CompletedProcess([], 0, json.dumps(agents), "")
        with mock.patch.object(launcher, "find_agent", return_value=Path("claude.exe")), \
                mock.patch.object(launcher.subprocess, "run", return_value=listing):
            self.assertEqual([launcher.claude_session_status(i) for i in (ONE, TWO, "other")], ["busy", None, None])
        with mock.patch.object(launcher, "find_agent", side_effect=BridgeError("not installed")):
            self.assertIsNone(launcher.claude_session_status(ONE))
