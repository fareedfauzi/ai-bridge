import contextlib
import io
import json
import os
import sqlite3
from pathlib import Path
from unittest import mock

from ai_bridge import launch as launcher
from ai_bridge import opencode
from ai_bridge.__main__ import main
from ai_bridge.handover import build_handover
from ai_bridge.launch import COMMANDS, check_target
from ai_bridge.models import BridgeError
from ai_bridge.sources import SOURCES, list_sessions
from ai_bridge.workspace import snapshot
from tests.support import FAKE_KEY, BridgeCase, planner, tree_bytes, user

ONE, TWO = "ses_aaaa1111ffeAbCdEfGhIjKlMn", "ses_bbbb2222ffeAbCdEfGhIjKlMn"
NOW = 1_790_000_000_000


def text(value, **extra):
    return {"type": "text", "text": value, **extra}


def tool(name, status="completed", output="", error=None, metadata=None, **args):
    state = {"status": status, "input": args, "content": [text(output)], "metadata": metadata or {}}
    if error:
        state["error"] = {"type": "tool.execution", "message": error}
    return {"type": "tool", "id": "call", "name": name, "state": state}


def says(*content, finish="stop", **extra):
    return "assistant", {"content": list(content), "finish": finish, "time": {"created": NOW, "completed": NOW}, **extra}


def asks(value):
    return "user", {"text": value, "time": {"created": NOW}}


class Terminal(io.StringIO):
    """Typed answers, from something that looks like an interactive terminal."""

    def isatty(self):
        return True


class OpenCodeCase(BridgeCase):
    def setUp(self):
        super().setUp()
        self.db_path = self.tmp / "data" / "opencode" / "opencode.db"
        self.db_path.parent.mkdir(parents=True)

    def write(self, *statements):
        connection = sqlite3.connect(self.db_path)
        with connection:
            for sql, values in statements:
                connection.execute(sql, values)
        connection.close()

    def create(self, version):
        session = ("id TEXT, directory TEXT, title TEXT, time_updated INTEGER, parent_id TEXT, revert TEXT, "
                   "fork_session_id TEXT, time_suspended INTEGER, new_column TEXT")
        if version == 2:
            tables = (f"session_v2 ({session})", "session_message (id TEXT, session_id TEXT, type TEXT, seq INTEGER, data TEXT)",
                      "session_part (message_id TEXT, session_id TEXT, ordinal INTEGER, data TEXT)")
        else:
            tables = (f"session ({session})", "message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT)",
                      "part (id TEXT, message_id TEXT, session_id TEXT, data TEXT)")
        self.write(*((f"CREATE TABLE IF NOT EXISTS {t}", ()) for t in tables))

    def row(self, table, session_id, values):
        values = {"id": session_id, "directory": self.project.as_posix(), "title": "Work", "time_updated": NOW, **values}
        return f"INSERT INTO {table} ({', '.join(values)}) VALUES ({', '.join('?' * len(values))})", list(values.values())

    def v2(self, *messages, session_id=ONE, split=False, **values):
        """split stores content blocks in their own table, as newer versions do."""
        self.create(2)
        rows = [self.row("session_v2", session_id, values)]
        for seq, (kind, data) in enumerate(messages):
            identifier = f"{session_id}-{seq}"
            if split and "content" in data:
                rows += [("INSERT INTO session_part VALUES (?, ?, ?, ?)", (identifier, session_id, n, json.dumps(b)))
                         for n, b in enumerate(data["content"])]
                data = {**data, "content": []}
            data = data if isinstance(data, str) else json.dumps(data)
            rows.append(("INSERT INTO session_message VALUES (?, ?, ?, ?, ?)", (identifier, session_id, kind, seq, data)))
        self.write(*rows)

    def v1(self, *messages, session_id=ONE, **values):
        self.create(1)
        rows = [self.row("session", session_id, values)]
        for n, (data, parts) in enumerate(messages):
            identifier = f"{session_id}-{n}"
            rows.append(("INSERT INTO message VALUES (?, ?, ?, ?)", (identifier, session_id, n, json.dumps(data))))
            rows += [("INSERT INTO part VALUES (?, ?, ?, ?)", (f"p{k}", identifier, session_id, json.dumps(p)))
                     for k, p in enumerate(parts)]
        self.write(*rows)

    def extract(self, *messages, **options):
        self.v2(*messages, **options)
        return opencode.extract_session(opencode.list_sessions()[0][0])

    def texts(self, out):
        return [(e.kind, e.text) for e in out.events]


class Listing(OpenCodeCase):
    def test_fields_subagents_and_unused_sessions(self):
        self.v2(asks("x"), title="Main\nwork")
        self.v2(asks("x"), session_id=TWO, parent_id=ONE)
        self.v2(session_id="ses_unused")
        sessions = {s.session_id: s for s in opencode.list_sessions()[0]}
        self.assertEqual({k: s.is_subagent for k, s in sessions.items()}, {ONE: False, TWO: True})
        main_session = sessions[ONE]
        self.assertEqual((main_session.title, main_session.workspace), ("Main work", self.project))
        self.assertEqual((main_session.source_name, main_session.transcript), ("OpenCode Desktop or CLI", "full"))
        self.assertEqual(int(main_session.updated_at.timestamp() * 1000), NOW)

    def test_session_in_both_layouts_is_listed_once_and_newest_copy_wins(self):
        old = ({"role": "user", "time": {"created": NOW}}, [text("FROM V1")])
        self.v1(old, title="one")
        self.v2(asks("FROM V2"), title="two")
        self.assertEqual([s.title for s in opencode.list_sessions()[0]], ["two"])
        self.write(("UPDATE session SET time_updated = ?", (NOW + 5,)))  # Desktop kept using the old layout
        (session,), _ = opencode.list_sessions()
        self.assertEqual((session.title, self.texts(opencode.extract_session(session))), ("one", [("user", "FROM V1")]))

    def test_missing_and_unsupported_stores(self):
        self.assertEqual(opencode.list_sessions(), ([], ["OpenCode session store not found"]))
        self.v2(asks("x"))
        self.write(("CREATE TABLE session (id TEXT)", ()), ("CREATE TABLE message (session_id TEXT)", ()))
        sessions, problems = opencode.list_sessions()
        self.assertEqual(len(sessions), 1)
        self.assertIn("version 1 sessions skipped", problems[0])

    def test_location_settings(self):
        other = self.tmp / "other.db"
        with mock.patch.dict(os.environ, {"OPENCODE_DB": str(other)}):
            self.assertEqual(opencode.database(), other)
        self.assertEqual(opencode.database(), self.db_path)

    def test_filters_accept_mixed_case_ids(self):
        self.v2(asks("x"))
        self.add_row("antigravity", "ag-session")
        self.assertEqual({s.provider for s in list_sessions()[0]}, {"antigravity", "opencode"})
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            main(["list", "--provider", "opencode", "--session", ONE[:20], "--project", "my project"])
        self.assertIn("1 of 1", out.getvalue())

    def test_reading_changes_nothing_and_skips_credentials(self):
        self.v2(asks("x"))
        self.write(("CREATE TABLE credential (secret TEXT)", ()), ("INSERT INTO credential VALUES ('SECRET')", ()))
        (self.db_path.parent / "auth.json").write_text("SECRET")
        before, queries = tree_bytes(self.db_path.parent), []
        real = sqlite3.connect

        def connect(*args, **kwargs):
            connection = real(*args, **kwargs)
            connection.set_trace_callback(queries.append)
            return connection

        with mock.patch("ai_bridge.readers.sqlite3.connect", connect):
            opencode.extract_session(opencode.list_sessions()[0][0])
        self.assertEqual(tree_bytes(self.db_path.parent), before)
        self.assertTrue(queries)
        self.assertFalse([q for q in queries if "credential" in q])


class Extraction(OpenCodeCase):
    def test_conversation_in_both_block_locations(self):
        messages = [("system", {"text": "INJECTED"}), ("synthetic", {"text": "INJECTED"}), asks("GOAL"),
                    says({"type": "reasoning", "text": "INJECTED"}, text("ANSWER")),
                    ("compaction", {"summary": "SUMMARY", "status": "completed"}), ("idle", {"outcome": "succeeded"})]
        expected = [("user", "GOAL"), ("assistant", "ANSWER"), ("checkpoint", "SUMMARY")]
        for session_id, split in ((ONE, False), (TWO, True)):
            self.v2(*messages, session_id=session_id, split=split)
        for session in opencode.list_sessions()[0]:
            out = opencode.extract_session(session)
            self.assertEqual((self.texts(out), out.notes), (expected, []))

    def test_tool_outcomes(self):
        out = self.extract(asks("x"), says(
            tool("shell", command="good", metadata={"exit": 0}), tool("bash", command="bad", output="boom", metadata={"exit": 2}),
            tool("shell", "error", command="refused", error="Permission denied: shell"), tool("shell", "running", command="cut off"),
            tool("shell", command="server", metadata={"status": "running"}), tool("edit", path="a.py"), tool("write", filePath="b.py"),
            tool("apply_patch", metadata={"files": [{"file": "c.py"}, {"file": "d.py"}]}), tool("read", path="e.py"),
            tool("grep", "error", error="bad pattern")))
        self.assertEqual([(t.kind, t.command or t.path, t.outcome, t.exit_code) for t in out.tools], [
            ("command", "good", "ok", 0), ("command", "bad", "failed", 2), ("command", "refused", "failed", None),
            ("command", "cut off", "unknown", None), ("command", "server", "running", None), ("edit", "a.py", "ok", None),
            ("edit", "b.py", "ok", None), ("edit", "c.py", "ok", None), ("edit", "d.py", "ok", None),
            ("read", "e.py", "ok", None), ("other", "", "failed", None)])
        self.assertEqual((out.tools[1].output, out.tools[2].output), ("boom", "Permission denied: shell"))

    def test_calls_made_inside_a_script(self):
        nested = [{"tool": "opencode.shell", "status": "completed", "input": {"command": "make"}}, {"tool": "search", "status": "completed"}]
        out = self.extract(asks("x"), says(tool("execute", metadata={"toolCalls": nested}, code="..."), tool("execute", code="1+1")))
        self.assertEqual([(t.name, t.command) for t in out.tools], [("shell", "make"), ("search", ""), ("execute", "")])

    def test_task_list(self):
        todos = [{"content": "A", "status": "completed"}, {"content": "B", "status": "pending"}]
        out = self.extract(asks("x"), says(tool("todowrite", todos=todos), tool("todowrite", "error", todos=[])))
        self.assertEqual(out.tasks.items, [("done", "A"), ("pending", "B")])

    def test_endings(self):
        cases = {
            "no final reply": [says(tool("read", path="x"), finish="tool-calls")],
            "interrupted": [says(text("x"), error={"type": "aborted", "message": "m"})],
            "": [says(text("done"))],
        }
        for number, (expected, messages) in enumerate(cases.items()):
            self.v2(asks("x"), *messages, session_id=f"ses_{number}")
        notes = {s.session_id: " ".join(opencode.extract_session(s).notes) for s in opencode.list_sessions()[0]}
        for number, expected in enumerate(cases):
            self.assertIn(expected, notes[f"ses_{number}"])
        self.assertEqual(notes["ses_2"], "")

    def test_unfinished_session_may_resume_by_itself(self):
        out = self.extract(asks("x"), says(finish="tool-calls"), time_suspended=NOW)
        self.assertIn("may resume this unfinished session by itself", out.notes[1])
        self.v2(asks("x"), says(text("done")), session_id=TWO, time_suspended=NOW, time_updated=NOW + 1)
        finished = next(s for s in opencode.list_sessions()[0] if s.session_id == TWO)
        self.assertEqual(opencode.extract_session(finished).notes, [])

    def test_provider_error_fork_and_undo(self):
        out = self.extract(asks("KEPT"), says(error={"type": "api", "message": "Quota reached"}), asks("UNDONE"),
                           says(text("UNDONE"), tool("edit", path="a.py")),
                           revert=json.dumps({"messageID": f"{ONE}-2"}), fork_session_id=TWO)
        self.assertEqual(self.texts(out), [("user", "KEPT")])
        self.assertEqual([(t.name, t.output or t.path) for t in out.tools], [("provider error", "Quota reached"), ("edit", "a.py")])
        self.assertIn("undid the latest turns", " ".join(out.notes))
        self.assertIn(f"forked from {TWO}", " ".join(out.notes))

    def test_version_1_layout(self):
        call = {"type": "tool", "tool": "bash", "callID": "c", "state": {
            "status": "completed", "input": {"command": "make"}, "output": "out", "metadata": {"exit": 1}}}
        self.v1(({"role": "user", "summary": {"diffs": []}}, [text("GOAL"), text("INJECTED", synthetic=True)]),
                ({"role": "assistant", "summary": True, "finish": "stop"}, [text("SUMMARY")]),
                ({"role": "assistant", "error": {"name": "MessageAbortedError", "data": {"message": "m"}}}, [text("half"), call]))
        out = opencode.extract_session(opencode.list_sessions()[0][0])
        self.assertEqual(self.texts(out), [("user", "GOAL"), ("checkpoint", "SUMMARY"), ("assistant", "half")])
        self.assertEqual([(t.command, t.outcome, t.exit_code, t.output) for t in out.tools], [("make", "failed", 1, "out")])
        self.assertIn("interrupted", out.notes[0])

    def test_malformed_records_and_vanished_session(self):
        out = self.extract(asks("GOAL"), ("assistant", '{"cut off'), ("assistant", {"content": [5, {"type": "tool", "state": 1}]}),
                           ("user", {"text": None}))
        self.assertEqual(self.texts(out), [("user", "GOAL")])
        self.assertIn("1 unreadable", out.notes[0])
        session = opencode.list_sessions()[0][0]
        self.write(("DELETE FROM session_v2", ()))
        self.assertIn("No transcript", opencode.extract_session(session).notes[0])


class Directions(OpenCodeCase):
    """Every direction that involves OpenCode, from a recorded session to the launched command."""

    def setUp(self):
        super().setUp()
        self.agent = self.tmp / "agent.exe"
        self.agent.write_bytes(b"")
        env = {f"AI_BRIDGE_{name.upper()}_EXE": str(self.agent) for name in COMMANDS}
        for patcher in (mock.patch.dict(os.environ, env),
                        mock.patch.object(launcher, "_claude_sessions", return_value=[]),
                        mock.patch.object(launcher, "_open_antigravity_ids", return_value=set())):
            patcher.start()
            self.addCleanup(patcher.stop)

    def source(self, provider):
        """Record a session with a request and return its ID."""
        if provider == "opencode":
            self.v2(asks("GOAL-TEXT"), says(text("half done")))
            return ONE
        if provider == "antigravity":
            self.add_row("antigravity", "ag-session")
            self.add_transcript("antigravity", "ag-session", full=[user(0, "GOAL-TEXT"), planner(1, "half done")])
            return "ag-session"
        identifier = "0000000a-aaaa-4bbb-8ccc-dddddddddddd"
        if provider == "codex":
            path = self.tmp / "codex" / "sessions" / f"rollout-x-{identifier}.jsonl"
            records = [{"type": "session_meta", "payload": {"cwd": str(self.project), "source": "cli"}},
                       {"type": "event_msg", "payload": {"type": "user_message", "message": "GOAL-TEXT"}}]
        else:
            path = self.tmp / "claude" / "projects" / "p" / f"{identifier}.jsonl"
            records = [{"type": "user", "uuid": "a", "cwd": str(self.project), "message": {"content": "GOAL-TEXT"}}]
        path.parent.mkdir(parents=True)
        path.write_text("".join(json.dumps(r) + "\n" for r in records), encoding="utf-8")
        return identifier

    def hand_over(self, provider, target):
        identifier = self.source(provider)
        before = tree_bytes(self.project)
        out = io.StringIO()
        started = mock.Mock(pid=1)
        started.wait.side_effect = launcher.subprocess.TimeoutExpired("agent", 2)
        real = launcher.subprocess.Popen
        with contextlib.redirect_stdout(out), mock.patch("sys.stdin", Terminal("yes\nv\nyes\n")), \
                mock.patch.object(launcher, "_in_terminal", side_effect=lambda command, _: command), \
                mock.patch.object(launcher, "_in_mac_terminal", side_effect=lambda command, *_: command), \
                mock.patch.object(launcher.subprocess, "Popen",
                                  side_effect=lambda argv, **k: started if argv[0] == str(self.agent) else real(argv, **k)) as popen:
            self.assertEqual(main(["launch", identifier, "--target", target]), 0)
        self.assertEqual(tree_bytes(self.project), before)
        (document,) = (self.tmp / "bridge").rglob("HANDOVER.md")
        self.assertIn("GOAL-TEXT", document.read_text(encoding="utf-8"))
        argv, options = next((c.args[0], c.kwargs) for c in popen.call_args_list if c.args[0][0] == str(self.agent))
        self.assertEqual(argv, COMMANDS[target](self.agent, document.parent, self.project))
        self.assertEqual(options["cwd"], self.project)
        self.assertIn("does not confirm that it read the handover", out.getvalue())
        return argv, out.getvalue()

    def test_antigravity_to_opencode(self):
        argv, shown = self.hand_over("antigravity", "opencode")
        self.assertEqual(argv[1:3], [str(self.project), "--prompt"])
        self.assertEqual(len(argv), 4)
        self.assertNotIn("--auto", argv)
        self.assertLess(shown.index("without asking"), shown.index("GOAL-TEXT"))
        self.assertIn("whichever model provider", shown)

    def test_codex_to_opencode(self):
        self.hand_over("codex", "opencode")

    def test_claude_to_opencode(self):
        self.hand_over("claude", "opencode")

    def test_opencode_to_antigravity(self):
        self.hand_over("opencode", "antigravity")

    def test_opencode_to_codex(self):
        self.hand_over("opencode", "codex")

    def test_opencode_to_claude(self):
        self.hand_over("opencode", "claude")

    def test_refusals(self):
        self.assertEqual(set(SOURCES), set(COMMANDS))
        with self.assertRaisesRegex(BridgeError, "Resume it there"):
            check_target("opencode", "cli", "opencode")
        with self.assertRaisesRegex(BridgeError, "Nothing was sent"):
            check_target("opencode", "desktop", "claude")

    def test_document_is_neutral_and_masked(self):
        self.v2(asks("GOAL"), says(tool("shell", command="make", output=f"TOKEN={FAKE_KEY}\nboom", metadata={"exit": 1})))
        session = opencode.list_sessions()[0][0]
        document = build_handover(session, opencode.extract_session(session), snapshot(self.project))
        for expected in ("local OpenCode session", "exit 1: `make`", "boom"):
            self.assertIn(expected, document)
        for hidden in (FAKE_KEY, "Antigravity", "Codex", "Claude"):
            self.assertNotIn(hidden, document)
