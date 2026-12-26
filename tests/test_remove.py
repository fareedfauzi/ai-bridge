"""Deleting a session: only through its application's own command, one at a time, and never without checks."""

import contextlib
import io
import json
import subprocess
from datetime import datetime, timedelta, timezone
from unittest import mock

from ai_bridge import launch as launcher
from ai_bridge import remove
from ai_bridge.__main__ import main
from tests.support import tree_bytes, user
from tests.test_claude import ClaudeCase, typed
from tests.test_codex import CodexCase, said
from tests.test_opencode import OpenCodeCase, asks

CODEX = "20000001-aaaa-7bbb-8ccc-dddddddddddd"
OPEN = "ses_aaaa1111ffeAbCdEfGhIjKlMn"
CHILD = "ses_aaaa1112ffeAbCdEfGhIjKlMn"
AGY = "10000001-1111-4111-8111-111111111111"


class Deletion(ClaudeCase, CodexCase, OpenCodeCase):
    def setUp(self):
        super().setUp()
        self.calls, self.outcome, self.effect = [], (0, "Deleted", ""), lambda: None
        self.open = set()

        def run(argv, folder):
            self.calls.append((argv[1:], folder))
            self.effect()
            return subprocess.CompletedProcess(argv, *self.outcome)
        for target, name, value in ((remove, "_run", run), (launcher, "find_agent", lambda provider: self.tmp / f"{provider}.exe"),
                                    (launcher, "_open_antigravity_ids", lambda: self.open),
                                    (remove, "antigravity_home", lambda: remove.Path.home() / ".gemini")):
            patcher = mock.patch.object(target, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def run_json(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = main(["delete", *args])
        return json.loads(out.getvalue()) if code == 0 else err.getvalue()

    def codex_session(self, **values):
        path = self.rollout(CODEX, [said("x")])
        self.index(CODEX, path, **values)
        return path

    def antigravity_session(self, store="antigravity-cli", age=timedelta(days=1), **values):
        self.add_row(store, AGY, last_modified_time=(datetime.now(timezone.utc) - age).isoformat(sep=" "), **values)
        self.add_transcript(store, AGY, full=[user(0, "x")])

    def test_exact_commands(self):
        self.codex_session()
        self.v2(asks("x"), session_id=OPEN)
        self.antigravity_session()
        for provider, session, argv in (("codex", CODEX, ["delete", "--force", CODEX]),
                                        ("opencode", OPEN, ["session", "delete", "--standalone", OPEN]),
                                        ("antigravity", AGY, ["conversations", "clean", "--yes", AGY])):
            self.assertTrue(self.run_json(session, "--provider", provider, "--confirmed")["deleted"])
            self.assertEqual(self.calls[-1][0], argv)
            self.assertNotEqual(self.calls[-1][1], self.project)  # a project can carry plugins and settings

    def test_check_changes_nothing(self):
        self.codex_session()
        before = tree_bytes(self.codex)
        self.assertEqual(self.run_json(CODEX, "--check")["problem"], "")
        self.assertEqual((self.calls, tree_bytes(self.codex)), ([], before))

    def test_incomplete_or_odd_ids_never_reach_a_command(self):
        self.codex_session()
        self.assertIn("complete session ID", self.run_json(CODEX[:12], "--confirmed"))
        self.v2(asks("x"), session_id="--older-than")
        session = next(s for s in remove.list_sessions("opencode")[0])
        with self.assertRaisesRegex(remove.BridgeError, "unexpected form"):
            remove.delete_session(session)
        self.assertEqual(self.calls, [])

    def test_unsupported_applications_and_subagents(self):
        self.session("30000001-aaaa-4bbb-8ccc-dddddddddddd", [typed("a", "x")])
        self.antigravity_session("antigravity")
        self.v2(asks("x"), session_id=OPEN)
        self.v2(asks("x"), session_id=CHILD, parent_id=OPEN)
        for session, reason in (("30000001-aaaa-4bbb-8ccc-dddddddddddd", "no command that deletes a single session"),
                                (AGY, "only for conversations of its CLI"), (CHILD, "belongs to another session")):
            review = self.run_json(session, "--check")
            self.assertFalse(review["supported"])
            self.assertIn(reason, review["problem"])
            self.assertIn(reason, self.run_json(session, "--confirmed"))
        self.assertEqual(self.calls, [])

    def test_recent_or_open_sessions_are_refused(self):
        self.codex_session(updated_at=int(datetime.now(timezone.utc).timestamp()) - 60)
        self.assertIn("last ten minutes", self.run_json(CODEX, "--confirmed"))
        self.antigravity_session()
        self.open = {AGY}
        self.assertIn("is open", self.run_json(AGY, "--confirmed"))
        self.assertEqual(self.calls, [])

    def test_opencode_children_older_copy_and_interrupted_sessions(self):
        self.v2(asks("x"), session_id=OPEN)
        self.v2(asks("x"), session_id=CHILD, parent_id=OPEN)
        self.v1(({"role": "user"}, [{"type": "text", "text": "x"}]), session_id=OPEN)
        self.effect = lambda: self.write(("DELETE FROM session_v2 WHERE id = ?", (OPEN,)))
        notes = " ".join(self.run_json(OPEN, "--check")["notes"])
        self.assertIn("1 session(s) started from this one", notes)
        self.assertIn("older copy", notes)
        self.assertTrue(self.run_json(OPEN, "--confirmed")["still_listed"])
        self.assertIn("only in its older format", self.run_json(OPEN, "--check")["problem"])
        self.v2(asks("x"), session_id=OPEN, time_suspended=5)
        self.calls.clear()
        self.assertIn("interrupted", self.run_json(OPEN, "--confirmed"))
        self.assertEqual(self.calls, [])

    def test_failures_are_reported(self):
        self.codex_session()
        self.outcome = (1, "", "WARNING: could not create PATH aliases\nError: failed to delete session")
        error = self.run_json(CODEX, "--confirmed")
        self.assertIn("did not delete the session: Error: failed", error)
        self.assertNotIn("aliases", error)

    def test_terminal_needs_the_exact_word(self):
        self.codex_session()
        for answer, calls in (("yes", 0), ("DELETE", 0), ("delete", 1)):
            with mock.patch("sys.stdin.isatty", return_value=True, create=True), mock.patch("builtins.input", return_value=answer), \
                    contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(main(["delete", CODEX]), 0 if calls else 1)
            self.assertEqual(len(self.calls), calls)
        with mock.patch("sys.stdin.isatty", return_value=False, create=True):
            self.assertIn("interactive terminal", self.run_json(CODEX))
