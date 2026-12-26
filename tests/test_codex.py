import contextlib
import io
import json
import sqlite3
import sys
from unittest import mock

from ai_bridge import codex
from ai_bridge.__main__ import main
from ai_bridge.handover import build_handover
from ai_bridge.launch import check_target
from ai_bridge.models import BridgeError
from ai_bridge.sources import list_sessions
from ai_bridge.workspace import snapshot
from tests.support import FAKE_KEY, BridgeCase, tree_bytes

ONE, TWO, THREE = (f"0000000{n}-aaaa-7bbb-8ccc-dddddddddddd" for n in (1, 2, 3))


def event(kind, **payload):
    return {"timestamp": "2026-01-01T00:00:00Z", "type": "event_msg", "payload": {"type": kind, **payload}}


def said(text):
    return event("user_message", message=text)


def replied(text):
    return event("agent_message", message=text)


def item(kind, **fields):
    return event("item_completed", item={"type": kind, **fields})


def call(call_id, name, value, kind="custom_tool_call"):
    field = "input" if kind == "custom_tool_call" else "arguments"
    return {"type": "response_item", "payload": {"type": kind, "name": name, "call_id": call_id, field: value}}


def output(call_id, text, kind="custom_tool_call_output"):
    parts = [{"type": "input_text", "text": part} for part in text] if isinstance(text, list) else text
    return {"type": "response_item", "payload": {"type": kind, "call_id": call_id, "output": parts}}


class CodexCase(BridgeCase):
    def setUp(self):
        super().setUp()
        self.codex = self.tmp / "codex"

    def rollout(self, session_id, records, folder="sessions/2026/01/01", tail="", **meta):
        meta = {"id": session_id, "cwd": str(self.project), "source": "cli", "originator": "codex_cli_rs",
                "base_instructions": {"text": "BASE-INSTRUCTIONS"}, **meta}
        path = self.codex / folder / f"rollout-2026-01-01T00-00-00-{session_id}.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        lines = [{"timestamp": "t", "type": "session_meta", "payload": meta}, *records]
        path.write_text("".join(json.dumps(line) + "\n" for line in lines) + tail, encoding="utf-8")
        return path

    def index(self, session_id, path, database="state_5.sqlite", drop=(), **values):
        row = {"id": session_id, "rollout_path": f"\\\\?\\{path}", "updated_at": 1767225600, "source": "cli",
               "cwd": f"\\\\?\\{self.project}", "title": "Indexed title", "thread_source": "user", **values}
        row = {k: v for k, v in row.items() if k not in drop}
        self.codex.mkdir(exist_ok=True)
        connection = sqlite3.connect(self.codex / database)
        with connection:
            connection.execute(f"CREATE TABLE IF NOT EXISTS threads ({', '.join(row)})")
            connection.execute(f"INSERT INTO threads VALUES ({', '.join('?' * len(row))})", list(row.values()))
        connection.close()

    def extract(self, *records, **options):
        self.rollout(ONE, records, **options)
        return codex.extract_session(codex.list_sessions()[0][0])


class Listing(CodexCase):
    def test_desktop_cli_and_ide_sessions(self):
        desktop = self.rollout(ONE, [], source="vscode", originator="Codex Desktop")
        self.index(ONE, desktop, source="vscode")
        self.index(TWO, self.rollout(TWO, [], source="exec", originator="codex_exec"), source="exec")
        self.index(THREE, self.rollout(THREE, [], source="vscode", originator="codex_vscode"), source="vscode")
        sessions, problems = codex.list_sessions()
        self.assertEqual(problems, [])
        self.assertEqual({s.session_id: s.surface for s in sessions}, {ONE: "app", TWO: "cli", THREE: "ide"})
        for session in sessions:
            self.assertEqual((session.provider, session.workspace, session.transcript), ("codex", self.project, "full"))

    def test_index_and_files_are_merged_without_duplicates(self):
        self.index(ONE, self.rollout(ONE, []))
        self.rollout(TWO, [], folder="archived_sessions")
        (self.codex / "session_index.jsonl").write_text(json.dumps({"id": TWO, "thread_name": "Named"}) + "\n")
        sessions, _ = codex.list_sessions()
        self.assertEqual(sorted((s.session_id, s.title) for s in sessions), [(ONE, "Indexed title"), (TWO, "Named")])

    def test_moved_or_missing_rollout(self):
        self.index(ONE, self.codex / "sessions" / f"rollout-x-{ONE}.jsonl")
        self.index(TWO, self.codex / "sessions" / f"rollout-x-{TWO}.jsonl")
        self.rollout(ONE, [], folder="archived_sessions")
        found = {s.session_id: s for s in codex.list_sessions()[0]}
        self.assertEqual((found[ONE].transcript, found[TWO].transcript), ("full", "none"))
        self.assertIn("No transcript", codex.extract_session(found[TWO]).notes[0])

    def test_index_cannot_point_at_other_files(self):
        outside = self.tmp / f"rollout-x-{ONE}.jsonl"
        outside.write_text("{}\n")
        self.rollout(THREE, [])
        self.index(ONE, outside)
        self.index(TWO, self.codex / "auth.json")
        self.assertEqual([s.transcript for s in codex.list_sessions()[0] if s.session_id != THREE], ["none", "none"])

    def test_subagents_are_flagged(self):
        spawned = {"subagent": {"thread_spawn": {"parent_thread_id": THREE}}}
        self.index(ONE, self.rollout(ONE, []), source=json.dumps(spawned), thread_source=None)
        self.rollout(TWO, [], source=spawned)
        self.assertEqual([s.is_subagent for s in codex.list_sessions()[0]], [True, True])

    def test_unusable_index_falls_back_to_files(self):
        path = self.rollout(ONE, [])
        self.index(ONE, path, database="state_9.sqlite", drop=("cwd",))
        self.index(ONE, path, database="state_10.sqlite", drop=("cwd",))
        sessions, problems = codex.list_sessions()
        self.assertEqual([s.session_id for s in sessions], [ONE])
        self.assertIn("unsupported_format", problems[0])
        (self.codex / "state_10.sqlite").write_bytes(b"not a database at all " * 100)
        sessions, problems = codex.list_sessions()
        self.assertEqual(len(sessions), 1)
        self.assertIn("corrupt_store", problems[0])

    def test_unified_list_and_filters(self):
        self.add_row("antigravity", "ag-session")
        self.rollout(ONE, [])
        self.assertEqual({s.provider for s in list_sessions()[0]}, {"antigravity", "codex"})
        self.assertEqual([s.provider for s in list_sessions("codex")[0]], ["codex"])

        def run(*args):
            out = io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(main(["list", *args]), 0)
            return out.getvalue()

        self.assertIn("2 of 2", run())
        self.assertIn("codex cli", run("--provider", "codex"))
        self.assertIn("1 of 1", run("--provider", "codex"))
        self.assertIn("antigravity app", run("--session", "ag-s"))
        self.assertIn("1 of 1", run("--session", "ag-s"))
        self.assertIn("0 of 0", run("--provider", "codex", "--session", "ag-s"))
        self.assertIn("2 of 2", run("--project", "my project"))

    def test_reading_changes_nothing(self):
        path = self.rollout(ONE, [said("x")])
        self.index(ONE, path)
        (self.codex / "auth.json").write_text("SECRET")
        before = tree_bytes(self.codex)
        real_open, opened = io.open, []
        with mock.patch("io.open", side_effect=lambda f, *a, **k: opened.append(str(f)) or real_open(f, *a, **k)):
            codex.extract_session(codex.list_sessions()[0][0])
        self.assertEqual(tree_bytes(self.codex), before)
        self.assertTrue(opened)
        self.assertFalse([name for name in opened if "auth" in name])


class Extraction(CodexCase):
    def test_legacy_conversation_excludes_injected_and_hidden_text(self):
        out = self.extract(
            {"type": "response_item", "payload": {"type": "message", "role": "user", "content": [
                {"type": "input_text", "text": "# AGENTS.md instructions INJECTED"}]}},
            said("GOAL"), {"type": "response_item", "payload": {"type": "reasoning", "summary": ["HIDDEN"]}},
            event("agent_reasoning", text="HIDDEN"), replied("ANSWER"), event("task_complete", last_agent_message="ANSWER"))
        self.assertEqual([(e.kind, e.text) for e in out.events], [("user", "GOAL"), ("assistant", "ANSWER")])
        self.assertEqual(out.notes, [])

    def test_legacy_function_calls(self):
        out = self.extract(
            call("a", "shell_command", json.dumps({"command": "make", "workdir": "x"}), "function_call"),
            output("a", "Exit code: 2\nWall time: 1 seconds\nOutput:\nboom", "function_call_output"),
            call("b", "shell", json.dumps({"command": ["bash", "-lc", "ls -a"]}), "function_call"),
            output("b", "Exit code: 0\nOutput:\n", "function_call_output"),
            call("c", "update_plan", json.dumps({"plan": [{"step": "S1", "status": "completed"},
                                                         {"step": "S2", "status": "pending"}]}), "function_call"),
            call("d", "shell_command", "{broken", "function_call"),
            call("e", "shell_command", json.dumps({"command": "never answered"}), "function_call"))
        self.assertEqual([(t.command, t.outcome, t.exit_code) for t in out.tools],
                         [("make", "failed", 2), ("ls -a", "ok", 0), ("never answered", "unknown", None)])
        self.assertIn("boom", out.tools[0].output)
        self.assertEqual(out.tasks.items, [("done", "S1"), ("pending", "S2")])

    def test_legacy_script_calls(self):
        quoted = r'const r = await tools.shell_command({command:"echo \"hi\" C:\\x", workdir:"y"}); text(r);'
        two = "await Promise.all([tools.shell_command({command:'one'}), tools.exec_command({\n cmd: `two`})])"
        plan = 'await tools.update_plan({explanation:"e", plan:[{step:"A, \\"b\\"",status:"completed"},{"step":"C","status":"in_progress"}]})'
        done = "Script completed\nWall time 1 seconds\nOutput:\n"
        out = self.extract(
            call("a", "exec", quoted), output("a", [done, "Exit code: 1\nOutput:\nbad"]),
            call("b", "exec", two), output("b", [done, "Exit code: 0\nx", "Exit code: 3\ny"]),
            call("c", "exec", two), output("c", [done, "Exit code: 0\nonly one"]),
            call("d", "exec", plan), output("d", [done]),
            call("e", "exec", "const c = make(); await tools.shell_command({command:c})"), output("e", ["Script failed\nx"]),
            call("f", "exec", "await tools.apply_patch(p)"), output("f", [done]))
        self.assertEqual([(t.command, t.outcome) for t in out.tools[:5]], [
            ('echo "hi" C:\\x', "failed"), ("one", "ok"), ("two", "failed"), ("one", "unknown"), ("two", "unknown")])
        self.assertIn("command built by a script", out.tools[5].command)
        self.assertEqual((out.tools[5].outcome, len(out.tools)), ("failed", 6))
        self.assertEqual(out.tasks.items, [("done", 'A, "b"'), ("in_progress", "C")])

    def test_background_script_result_arrives_through_wait(self):
        start = [call("a", "exec", 'tools.shell_command({command:"slow"})'), output("a", ["Script running with cell ID 7\nOutput:\n"])]
        self.assertEqual(self.extract(*start).tools[0].outcome, "running")
        out = self.extract(*start, call("w", "wait", '{"cell_id":"7"}', "function_call"),
                           output("w", ["Script completed\n", "Exit code: 0\n"], "function_call_output"))
        self.assertEqual([(t.command, t.outcome) for t in out.tools], [("slow", "ok")])

    def test_file_changes(self):
        out = self.extract(
            event("patch_apply_end", success=True, changes={"a.py": {"type": "add"}, "b.py": {"type": "update", "move_path": "c.py"}}),
            event("patch_apply_end", success=False, stderr="no match", changes={"d.py": {"type": "update"}}))
        self.assertEqual([(t.kind, t.path, t.outcome) for t in out.tools], [
            ("edit", "a.py", "ok"), ("edit", "b.py", "ok"), ("edit", "c.py", "ok"), ("edit", "d.py", "failed")])

    def test_paginated_items_are_not_counted_twice(self):
        script = call("a", "exec", 'tools.exec_command({cmd:"pytest"})')
        out = self.extract(
            event("task_started"), item("UserMessage", content=[{"type": "text", "text": "GOAL"}]),
            item("Reasoning", summary_text=["HIDDEN"]), item("AgentMessage", content=[{"type": "Text", "text": "ANSWER"}]),
            script, item("CommandExecution", command=["powershell.exe", "-Command", "pytest"], status="completed",
                         exit_code=1, aggregated_output="1 failed"), output("a", ["Script completed\n", '{"exit_code":1}']),
            item("FileChange", changes={"a.py": {"type": "add"}}, status="completed"),
            item("CommandExecution", command="rm x", status="declined"), event("task_complete"),
            event("task_started"), said("OLD STYLE"), script, output("a", ["Exit code: 0\n"]), event("task_complete"))
        self.assertEqual([e.text for e in out.events], ["GOAL", "ANSWER", "OLD STYLE"])
        self.assertEqual([(t.command or t.path, t.outcome, t.exit_code) for t in out.tools], [
            ("pytest", "failed", 1), ("a.py", "ok", None), ("rm x", "failed", None), ("pytest", "ok", 0)])
        self.assertEqual(out.tools[0].output, "1 failed")

    def test_undone_turns_are_left_out_but_their_edits_remain(self):
        out = self.extract(
            said("KEEP"), replied("kept"), said("UNDO"), replied("undone"),
            call("p", "update_plan", json.dumps({"plan": [{"step": "undone", "status": "pending"}]}), "function_call"),
            event("patch_apply_end", success=True, changes={"a.py": {}}), event("thread_rolled_back", num_turns=1), said("NEW"))
        self.assertEqual([e.text for e in out.events], ["KEEP", "kept", "NEW"])
        self.assertEqual((len(out.tools), out.tasks), (1, None))
        self.assertIn("undid some turns", out.notes[0])

    def test_interrupted_and_damaged_sessions(self):
        cut = self.extract(event("task_started"), said("x"), event("error", message="usage limit reached"),
                           tail='{"type":"event_msg","payload":{"type":"agent_mess')
        self.assertEqual(cut.tools[0].output, "usage limit reached")
        self.assertIn("partial_tail", cut.notes[0])
        self.assertIn("no recorded end", cut.notes[1])
        aborted = self.extract(event("task_started"), said("x"), event("turn_aborted", reason="interrupted"))
        self.assertIn("interrupted", aborted.notes[0])
        odd = self.extract({"type": "event_msg", "payload": None}, event("user_message", message=None),
                           event("item_completed", item=None), event("thread_rolled_back", num_turns="x"), {"type": "future"})
        self.assertIn("unsupported_format", odd.notes[0])

    def test_handover_document(self):
        session_file = [said("Build ALPHA"), call("a", "shell_command", json.dumps({"command": "make"}), "function_call"),
                        output("a", f"Exit code: 1\nTOKEN={FAKE_KEY}\nboom", "function_call_output"), replied("ALPHA half done")]
        out = self.extract(*session_file, originator="Codex Desktop", source="vscode")
        session = codex.list_sessions()[0][0]
        text = build_handover(session, out, snapshot(self.project))
        for expected in ("local Codex session", "(Codex App)", "Build ALPHA", "exit 1: `make`", "boom", "ALPHA half done"):
            self.assertIn(expected, text)
        for hidden in (FAKE_KEY, "BASE-INSTRUCTIONS", "Antigravity", "Claude"):
            self.assertNotIn(hidden, text)
        strict = build_handover(session, out, snapshot(self.project), include_tools=False)
        self.assertNotIn("make", strict)


class Destination(CodexCase):
    def test_codex_sessions_go_to_claude_not_back_to_codex(self):
        check_target("claude", "cli", "codex")
        with self.assertRaisesRegex(BridgeError, "Resume it there"):
            check_target("codex", "cli", "codex")

        self.rollout(ONE, [said("x")])
        err = io.StringIO()
        with mock.patch.object(sys, "stdin", mock.Mock(isatty=lambda: True)), contextlib.redirect_stderr(err), \
                mock.patch("builtins.input", side_effect=AssertionError("asked")):
            self.assertEqual(main(["launch", ONE, "--target", "codex"]), 1)
        self.assertIn("Resume it there", err.getvalue())

    def test_prepare_records_the_provider(self):
        self.rollout(ONE, [said("x")])
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(main(["prepare", ONE[:8]]), 0)
        self.assertTrue(out.getvalue().rstrip().endswith("--target claude|antigravity|opencode"))
        meta = next((self.tmp / "bridge" / "handovers").glob("*/meta.json"))
        self.assertEqual(json.loads(meta.read_text())["source_provider"], "codex")
