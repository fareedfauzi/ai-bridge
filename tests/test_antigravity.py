import sqlite3
from pathlib import Path

from ai_bridge.antigravity import extract_session, list_sessions
from ai_bridge.models import BridgeError
from ai_bridge.sources import find_session
from tests.support import APP_COLUMNS, BridgeCase, planner, result, user

APP, CLI = "antigravity", "antigravity-cli"


class Listing(BridgeCase):
    def ids(self, subagents=False):
        return [s.session_id for s in list_sessions()[0] if subagents or not s.is_subagent]

    def test_app_and_cli_rows_are_not_duplicated(self):  # AT-02, AT-21
        self.add_row(APP, "app-1")
        self.add_transcript(APP, "app-1", full=[user(0, "x")])
        self.add_row(APP, "cli-1", source="CORTEX_TRAJECTORY_SOURCE_CLI", app_data_dir=CLI, title="copy")
        self.add_row(CLI, "cli-1", title="original")
        self.add_transcript(CLI, "cli-1", full=[user(0, "x")])
        self.add_row(CLI, "app-1", app_data_dir=APP, status="", title="copy")
        sessions, problems = list_sessions()
        self.assertEqual(problems, [])
        self.assertEqual(sorted((s.session_id, s.surface, s.transcript) for s in sessions),
                         [("app-1", "app", "full"), ("cli-1", "cli", "full")])
        self.assertEqual(find_session("cli-1", sessions).title, "original")
        self.assertEqual(find_session("app-1", sessions).title, "Title app-1")

    def test_cross_indexed_row_finds_its_transcript_when_the_owner_store_is_gone(self):
        self.add_row(APP, "cli-1", source="CORTEX_TRAJECTORY_SOURCE_CLI", app_data_dir=rf"C:\x\.gemini\{CLI}")
        self.add_transcript(CLI, "cli-1", full=[user(0, "x")])
        session = list_sessions()[0][0]
        self.assertEqual((session.surface, session.transcript), ("cli", "full"))

    def test_subagents_are_flagged_from_either_store(self):  # AT-21
        self.add_row(APP, "top")
        self.add_row(APP, "child", parent_conversation_id="top")
        self.add_row(APP, "deep", nesting_depth=1)
        self.add_row(CLI, "inner", non_top_level=1)
        self.add_row(APP, "inner", app_data_dir=CLI)
        self.assertEqual(self.ids(), ["top"])
        self.assertEqual(len(self.ids(subagents=True)), 4)

    def test_missing_required_column_skips_only_that_store(self):  # AT-11
        columns = {k: v for k, v in APP_COLUMNS.items() if k != "workspace_uris"}
        self.add_row(APP, "bad", columns=columns)
        self.add_row(CLI, "good")
        sessions, problems = list_sessions()
        self.assertEqual([s.session_id for s in sessions], ["good"])
        self.assertIn("unsupported_format", problems[0])
        self.assertIn("workspace_uris", problems[0])

    def test_corrupt_database(self):  # AT-16
        self.db(APP).parent.mkdir(parents=True)
        self.db(APP).write_bytes(b"not a database, just some text" * 200)
        self.add_row(CLI, "good")
        sessions, problems = list_sessions()
        self.assertEqual(len(sessions), 1)
        self.assertIn("corrupt_store", problems[0])

    def test_live_wal_is_read_without_changing_data(self):  # AT-04, AT-10
        self.add_row(APP, "one")
        writer = sqlite3.connect(self.db(APP))
        self.addCleanup(writer.close)
        writer.execute("PRAGMA journal_mode = WAL")
        with writer:
            writer.execute("UPDATE conversation_summaries SET title = 'from the WAL'")
        self.add_transcript(APP, "one", full=[user(0, "x")])

        def state():  # -shm is excluded: any WAL reader updates it
            return {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in self.home.rglob("*")
                    if p.is_file() and not p.name.endswith("-shm")}

        before = state()
        sessions, _ = list_sessions()
        extract_session(sessions[0])
        self.assertEqual(sessions[0].title, "from the WAL")
        self.assertEqual(state(), before)
        self.assertTrue(any(p.name.endswith("-wal") for p in before))

    def test_unsafe_ids_and_odd_values(self):
        self.add_row(APP, "../../escape")
        self.add_row(APP, "odd", status="", last_modified_time="garbage", workspace_uris=None, title=None)
        sessions, _ = list_sessions()
        self.assertEqual([s.session_id for s in sessions], ["odd"])
        self.assertEqual((sessions[0].status, sessions[0].updated_at, sessions[0].workspace), ("unknown", None, None))

    def test_find_session_prefix(self):
        self.add_row(APP, "abcd1111")
        self.add_row(APP, "abcd2222")
        sessions, _ = list_sessions()
        self.assertEqual(find_session("abcd1", sessions).session_id, "abcd1111")
        for bad in ("abcd", "abc", "zzzz"):
            with self.assertRaises(BridgeError):
                find_session(bad, sessions)


class Extraction(BridgeCase):
    def extract(self, **transcripts):
        self.add_row(APP, "s")
        self.add_transcript(APP, "s", **transcripts)
        return extract_session(list_sessions()[0][0])

    def test_full_transcript_recovers_truncated_fields(self):  # AT-22
        long_text = "start " + "x" * 5000 + " END-MARKER"
        call = [("edit_file", {"Path": r"C:\p\deep.py"})]
        full = [user(0, long_text), planner(1, "ok", call)]
        compact = [user(0, "start", truncated_fields=["content"]), planner(1, "ok", truncated_fields=["tool_calls"])]
        out = self.extract(full=full, compact=compact)
        self.assertEqual(out.events[0].text, long_text)
        self.assertFalse(out.events[0].truncated)
        self.assertEqual(out.tools[0].path, r"C:\p\deep.py")
        self.assertEqual(out.notes, [])

    def test_compact_only_is_reported(self):
        out = self.extract(compact=[user(0, "cut", truncated_fields=["content"])])
        self.assertTrue(out.events[0].truncated)
        self.assertIn("compact", out.notes[0])

    def test_compact_fills_records_missing_from_full(self):
        out = self.extract(full=[user(0, "a"), user(2, "c")], compact=[user(0, "short"), user(1, "b"), user(2, "c")])
        self.assertEqual([e.text for e in out.events], ["a", "b", "c"])

    def test_partial_tail(self):  # AT-03
        out = self.extract(full=[user(0, "a"), planner(1, "b")], tail='{"type": "PLANNER_RESPONSE", "content": "cut o')
        self.assertEqual([e.text for e in out.events], ["a", "b"])
        self.assertIn("partial_tail", out.notes[0])

    def test_corrupt_middle_line_and_wrong_types(self):
        out = self.extract(full=[user(0, "a")], tail='{broken}\n[1]\n{"type":"PLANNER_RESPONSE","tool_calls":"x","content":5}\n')
        self.assertEqual(len(out.events), 1)
        self.assertIn("2 unreadable", out.notes[0])

    def test_no_transcript(self):  # AT-12
        self.add_row(APP, "s")
        out = extract_session(list_sessions()[0][0])
        self.assertEqual((out.events, out.tools), ([], []))
        self.assertIn("No transcript", out.notes[0])

    def test_injected_metadata_is_stripped_but_quoted_tags_survive(self):  # AT-22
        bare = user(1, "")
        bare["content"] = "plain request\n<ADDITIONAL_METADATA>INJECTED-CLOCK"
        out = self.extract(full=[user(0, "Explain <ADDITIONAL_METADATA> please, all of it"), bare])
        self.assertEqual([e.text for e in out.events],
                         ["Explain <ADDITIONAL_METADATA> please, all of it", "plain request"])

    def test_tool_calls_become_provider_neutral(self):
        steps = lambda *titles: ("update_steps", {"steps": [{"title": t, "status": "pending"} for t in titles]})
        out = self.extract(full=[
            planner(0, calls=[steps("old")]), result(1),
            planner(2, calls=[steps("a", "b"), ("update_focus", {"focus": "F"})]), result(3), result(4),
            planner(5, calls=[steps("rejected")]), result(6, status="ERROR"),
            planner(7, calls=[("write_file", {"Path": "x"}), ("view_file", {"AbsolutePath": "y"}),
                              ("run_command", {"CommandLine": "z"}), ("search_web", {"query": "q"})]),
        ])
        self.assertEqual((out.tasks.items, out.tasks.step, out.tasks.focus), ([("pending", "a"), ("pending", "b")], 2, "F"))
        self.assertEqual([(t.kind, t.path, t.command) for t in out.tools[-4:]],
                         [("edit", "x", ""), ("read", "y", ""), ("command", "", "z"), ("other", "", "")])

    def test_tool_outcomes(self):
        run = lambda c: ("run_command", {"CommandLine": c})
        out = self.extract(full=[
            planner(0, calls=[run("a"), run("b")]), result(1, "Command exited with code 0."),
            result(2, "boom\nThe command exited with code 3."),
            planner(3, calls=[run("c")]), result(4, "text", exit_code=1),
            planner(5, calls=[run("d")]), result(6, "", status="RUNNING"),
            planner(7, calls=[("edit_file", {"Path": "x"})]), result(8, "", status="ERROR", error="no match"),
            planner(9, calls=[("read_file", {"Path": "x"})]), result(10, "log: Command exited with code 9"),
            planner(11, calls=[run("e")]),
            {"step_index": 12, "type": "ERROR_MESSAGE", "error": "quota reached"},
        ])
        self.assertEqual([(t.outcome, t.exit_code) for t in out.tools], [
            ("ok", 0), ("failed", 3), ("failed", 1), ("running", None), ("failed", None), ("ok", None), ("unknown", None),
            ("failed", None)])
        self.assertEqual(out.tools[-1].output, "quota reached")
        self.assertNotIn("Created At", out.tools[1].output)
        self.assertIn("no match", out.tools[4].output)
