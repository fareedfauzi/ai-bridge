import contextlib
import io
import json
import os
import subprocess
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

from ai_bridge import launch as launcher
from ai_bridge.__main__ import main
from ai_bridge.handover import load_handover
from ai_bridge.models import BridgeError
from tests.support import FAKE_KEY, BridgeCase, tree_bytes, user

APP = "antigravity"


class LaunchCase(BridgeCase):
    def setUp(self):
        super().setUp()
        self.add_row(APP, "session-1")
        self.add_transcript(APP, "session-1", full=[user(0, "REQUEST-TEXT")])
        self.claude, self.codex = self.tmp / "claude.exe", self.tmp / "codex.exe"
        self.claude.write_bytes(b"")
        self.codex.write_bytes(b"")
        self.agents = []
        env = mock.patch.dict(os.environ, {"AI_BRIDGE_CLAUDE_EXE": str(self.claude),
                                              "AI_BRIDGE_CODEX_EXE": str(self.codex)})
        env.start()
        self.addCleanup(env.stop)
        self.assertEqual(self.cli("prepare", "session-1")[0], 0)
        self.folder = next((self.tmp / "bridge" / "handovers").iterdir())
        self.document = self.folder / "HANDOVER.md"

    def cli(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = main(list(argv))
        return code, out.getvalue() + err.getvalue()

    def launch(self, *answers, force=False, exits=None, target="claude", surface="cli"):
        """Run launch with scripted answers and no real processes."""
        replies = iter(answers)
        self.output = []

        def ask(_prompt):
            reply = next(replies)
            return reply() if callable(reply) else reply

        process = mock.Mock(pid=4242)
        process.wait.side_effect = subprocess.TimeoutExpired("claude", 2) if exits is None else [exits]
        listing = subprocess.CompletedProcess([], 0, json.dumps(self.agents), "")
        folder, meta = load_handover(self.folder.name)
        with mock.patch.object(launcher.subprocess, "Popen", return_value=process) as self.popen, \
                mock.patch.object(launcher, "_in_terminal", side_effect=lambda command, _: command), \
                mock.patch.object(launcher, "_in_mac_terminal", side_effect=lambda command, *_: command), \
                mock.patch.object(launcher.subprocess, "run", return_value=listing):
            return launcher.launch(folder, meta, target, force, surface, ask, self.output.append)


class Launching(LaunchCase):
    def test_approved_launch(self):  # AT-24
        before = tree_bytes(self.project), tree_bytes(self.home)
        self.assertEqual(self.launch("v", "yes"), 0)
        self.assertIn("REQUEST-TEXT", "\n".join(self.output))
        (argv,), options = self.popen.call_args
        self.assertEqual(argv[:4], [str(self.claude), "--add-dir", str(self.folder), "--"])
        self.assertEqual(len(argv), 5)
        self.assertIn(str(self.document), argv[4])
        self.assertNotIn("REQUEST-TEXT", argv[4])
        self.assertEqual(options["cwd"], self.project)
        self.assertFalse(options.get("shell"))
        self.assertFalse([a for a in argv if "dangerously" in a or "permission" in a])
        self.assertEqual(load_handover(self.folder.name)[1]["launches"][0]["pid"], 4242)
        self.assertEqual((tree_bytes(self.project), tree_bytes(self.home)), before)

    def test_never_launches_without_review_and_approval(self):  # AT-07
        for answers in (["no"], [""], ["yes", "no"], ["v", "y"], ["v", "no"]):
            with self.subTest(answers=answers), self.assertRaises(BridgeError):
                self.launch(*answers)
            self.popen.assert_not_called()

    def test_change_after_viewing_needs_another_review(self):
        def edit():
            self.document.write_text("changed", encoding="utf-8")
            return "yes"

        with self.assertRaises(BridgeError):
            self.launch("v", edit, "yes", "no")
        self.popen.assert_not_called()

    def test_secret_restored_by_an_edit_needs_confirmation(self):
        self.document.write_text(f"key {FAKE_KEY}", encoding="utf-8")
        with self.assertRaises(BridgeError):
            self.launch("v", "yes", "no")
        self.assertEqual(self.launch("v", "yes", "yes"), 0)

    def test_busy_session_blocks_unless_forced(self):  # AT-15
        for cwd in (self.project, self.project / "sub", self.tmp):
            self.agents = [{"cwd": str(cwd).upper() if os.name == "nt" else str(cwd), "status": "busy", "pid": 7}]
            with self.subTest(cwd=cwd), self.assertRaisesRegex(BridgeError, "force-busy"):
                self.launch("v", "yes")
        self.assertEqual(self.launch("v", "yes", force=True), 0)

    def test_idle_finished_and_unrelated_sessions_do_not_block(self):
        self.agents = [{"cwd": str(self.project), "status": "idle"}, {"cwd": str(self.project), "status": "done"},
                       {"cwd": str(self.tmp / "My Project"), "status": "busy"}, "junk", {"status": "busy"}]
        self.assertEqual(self.launch("v", "yes"), 0)
        self.assertEqual(sum("a Claude session" in line for line in self.output), 2)  # checked twice

    def test_failed_concurrency_check_is_reported(self):
        self.agents = {"unexpected": True}
        self.assertEqual(self.launch("v", "yes"), 0)
        self.assertTrue(any("could not check" in line for line in self.output))

    def test_missing_workspace(self):  # AT-13
        self.project.rmdir()
        with self.assertRaisesRegex(BridgeError, "does not exist"):
            self.launch("v", "yes")
        self.assertEqual(self.cli("prepare", "session-1")[0], 1)
        other = self.tmp / "elsewhere"
        other.mkdir()
        code, text = self.cli("prepare", "session-1", "--workspace", str(other))
        self.assertEqual(code, 0, text)
        newest = max((self.tmp / "bridge" / "handovers").iterdir(), key=lambda p: p.stat().st_mtime_ns)
        self.assertIn("selected by the user", (newest / "HANDOVER.md").read_text(encoding="utf-8"))

    def test_immediate_exit_is_a_failure(self):
        with self.assertRaisesRegex(BridgeError, "exited immediately"):
            self.launch("v", "yes", exits=1)

    def test_launch_needs_a_terminal(self):
        with mock.patch.object(sys, "stdin", io.StringIO("v\nyes\n")):
            code, text = self.cli("launch", self.folder.name, "--target", "claude")
        self.assertEqual(code, 1)
        self.assertIn("interactive terminal", text)

    @unittest.skipUnless(os.name == "nt", "Windows wrappers")
    def test_batch_wrappers_are_refused(self):
        wrapper = self.tmp / "claude.cmd"
        wrapper.write_text("")
        with mock.patch.dict(os.environ, {"AI_BRIDGE_CLAUDE_EXE": str(wrapper)}), self.assertRaises(BridgeError):
            launcher.find_agent("claude")

    @unittest.skipIf(os.name == "nt", "Linux terminals")
    def test_a_linux_terminal_gets_every_argument_unchanged(self):
        folder = self.tmp / "a $HOME `id` 'b' ü"
        tools = self.tmp / "tools"
        folder.mkdir()
        tools.mkdir()
        terminal = tools / "xterm"  # stands in for a window: runs what follows -e
        terminal.write_text('#!/bin/sh\nshift\nexec "$@"\n')
        terminal.chmod(0o755)
        echo = "import os, sys, json; print(json.dumps([os.getcwd(), *sys.argv[1:]]))"
        with mock.patch.dict(os.environ, {"PATH": str(tools)}):
            command = launcher._in_terminal([sys.executable, "-c", echo, "$(id)", "x; y", str(folder)], folder)
        done = subprocess.run(command, capture_output=True, text=True, check=True)
        self.assertEqual(json.loads(done.stdout), [str(folder.resolve()), "$(id)", "x; y", str(folder)])
        with mock.patch.dict(os.environ, {"PATH": str(folder)}), self.assertRaisesRegex(BridgeError, "No terminal"):
            launcher._in_terminal(["x"], folder)

    @unittest.skipIf(os.name == "nt", "macOS Terminal script")
    def test_a_macos_terminal_script_keeps_every_argument_and_removes_itself(self):
        folder = self.tmp / "a $HOME `id` 'b' ü"
        folder.mkdir()
        echo = "import os, sys, json; print(json.dumps([os.getcwd(), *sys.argv[1:]]))"
        command = launcher._in_mac_terminal([sys.executable, "-c", echo, "$(id)", "x; y", str(folder)], folder, folder)
        self.assertEqual(command[:-1], ["/usr/bin/open", "-a", "Terminal"])
        done = subprocess.run([command[-1]], capture_output=True, text=True, check=True)
        self.assertEqual(json.loads(done.stdout), [str(folder.resolve()), "$(id)", "x; y", str(folder)])
        self.assertFalse(Path(command[-1]).exists())

    def test_special_characters_survive_a_real_process(self):  # AT-17
        folder = self.tmp / "a & b 'c' %PATH% ^(d)"
        folder.mkdir()
        echo = "import sys, json; print(json.dumps(sys.argv[1:]))"
        for target, build in launcher.COMMANDS.items():
            argv = build(Path(sys.executable), folder, folder)
            done = subprocess.run([argv[0], "-c", echo, *argv[1:]], capture_output=True, text=True, cwd=folder)
            with self.subTest(target=target):
                self.assertEqual(json.loads(done.stdout), argv[1:])

    def test_codex_launch(self):
        before = tree_bytes(self.project), tree_bytes(self.home)
        self.assertEqual(self.launch("v", "yes", target="codex"), 0)
        (argv,), options = self.popen.call_args
        self.assertEqual(argv[:4], [str(self.codex), "-C", str(self.project), "--"])
        self.assertEqual(len(argv), 5)
        self.assertIn(str(self.document), argv[4])
        self.assertNotIn("REQUEST-TEXT", argv[4])
        self.assertEqual(options["cwd"], self.project)
        shown = "\n".join(self.output)
        self.assertIn("sent to OpenAI", shown)
        self.assertIn("cannot see running Codex or OpenCode sessions", shown)
        self.assertEqual((tree_bytes(self.project), tree_bytes(self.home)), before)

    def test_codex_has_the_same_safeguards(self):
        with self.assertRaises(BridgeError):
            self.launch("yes", "no", target="codex")
        self.agents = [{"cwd": str(self.project), "status": "busy"}]  # Claude is working here
        with self.assertRaisesRegex(BridgeError, "force-busy"):
            self.launch("v", "yes", target="codex")
        self.popen.assert_not_called()

    def test_one_handover_can_go_to_both_targets(self):
        self.launch("v", "yes", target="claude")
        self.launch("v", "yes", target="codex")
        self.assertEqual([x["target"] for x in load_handover(self.folder.name)[1]["launches"]], ["claude", "codex"])

    def test_unsupported_destinations_start_nothing(self):
        for target, surface, message in (("codex", "desktop", "Nothing was sent.*--surface cli"),
                                         ("claude", "desktop", "not found on this computer"), ("antigravity", "cli", "Resume it there")):
            with self.subTest(target=target), self.assertRaisesRegex(BridgeError, message):
                self.launch("v", "yes", target=target, surface=surface)
            self.popen.assert_not_called()

    def test_target_is_mandatory(self):
        with self.assertRaises(SystemExit):
            self.cli("launch", self.folder.name)

    def test_metadata_from_the_first_version_still_loads(self):
        path = self.folder / "meta.json"
        meta = json.loads(path.read_text(encoding="utf-8"))
        del meta["launches"], meta["source_provider"]
        path.write_text(json.dumps({**meta, "launch": {"pid": 1}}), encoding="utf-8")
        meta = load_handover(self.folder.name)[1]
        self.assertEqual((meta["launches"], meta["source_provider"]), ([{"target": "claude", "pid": 1}], "antigravity"))

    def choose(self, text, *answers):
        """Run the launch command up to the point where a handover has been chosen."""
        with mock.patch("ai_bridge.__main__.launch", return_value=0) as chosen, \
                mock.patch.object(sys, "stdin", mock.Mock(isatty=lambda: True)), \
                mock.patch("builtins.input", side_effect=answers):
            code, text = self.cli("launch", text, "--target", "codex")
        return code, text, chosen.call_args and chosen.call_args.args[0].name

    def test_choosing_by_handover_or_session_id(self):
        for text in (self.folder.name, self.folder.name[:12], "session-1", "sess"):
            code, output, chosen = self.choose(text)
            self.assertEqual((code, chosen), (0, self.folder.name), text)
            self.assertNotIn("has changed", output)
        self.assertEqual(self.choose("nothing")[0], 1)
        self.assertEqual(self.choose("ses")[0], 1)

    def test_unsupported_choices_are_refused_before_any_question(self):
        for extra in (("--target", "antigravity", "--surface", "desktop"), ("--target", "codex", "--surface", "desktop")):
            with mock.patch.object(sys, "stdin", mock.Mock(isatty=lambda: True)), \
                    mock.patch("builtins.input", side_effect=AssertionError("asked")):
                code, text = self.cli("launch", "anything", *extra)
            self.assertEqual(code, 1)
            self.assertIn("Nothing was sent", text)

    def test_several_handovers_need_a_choice(self):
        self.cli("prepare", "session-1")
        names = sorted((p.name for p in self.folder.parent.iterdir()), reverse=True)
        self.assertEqual(self.choose("session-1", "2")[2], names[1])
        for answer in ("", "0", "3", "x"):
            self.assertEqual(self.choose("session-1", answer)[::2], (1, None))
        self.assertEqual(self.choose(names[1])[2], names[1])  # exact ID: no question

    def test_session_without_a_handover_is_prepared_only_on_request(self):
        self.add_row(APP, "other-session")
        count = lambda: len(list(self.folder.parent.iterdir()))
        self.assertEqual(self.choose("other-session", "no")[0], 1)
        self.assertEqual(count(), 1)
        code, _, chosen = self.choose("other-session", "yes")
        self.assertEqual((code, count()), (0, 2))
        self.assertIn("other-se", chosen)

    def test_stale_handover_is_flagged(self):
        self.db(APP).unlink()
        self.add_row(APP, "session-1", last_modified_time="2026-02-02 00:00:00+00:00")
        self.assertIn("has changed since the handover", self.choose("session-1")[1])

    def test_list_command(self):
        self.add_row(APP, "child-agent", parent_conversation_id="session-1")
        code, text = self.cli("list")
        self.assertEqual(code, 0)
        self.assertIn("transcript: full", text)
        self.assertNotIn("child-agent"[:8], text)
        self.assertIn("child-ag", self.cli("list", "--include-subagents")[1])
        self.assertIn("0 of 0", self.cli("list", "--project", "nomatch")[1])


class AntigravityDestination(LaunchCase):
    OPEN = "11111111-2222-3333-4444-555555555555"

    def setUp(self):
        super().setUp()
        self.agy = self.tmp / "agy.exe"
        self.agy.write_bytes(b"")
        env = mock.patch.dict(os.environ, {"AI_BRIDGE_ANTIGRAVITY_EXE": str(self.agy)})
        env.start()
        self.addCleanup(env.stop)

    def launch_to_antigravity(self, *answers, provider="codex", listing="", **options):
        path = self.folder / "meta.json"
        meta = json.loads(path.read_text(encoding="utf-8"))
        path.write_text(json.dumps({**meta, "source_provider": provider}), encoding="utf-8")
        ids = {i for i in [self.OPEN] if i in listing}
        with mock.patch.object(launcher, "_open_antigravity_ids", return_value=ids):
            return self.launch(*answers, target="antigravity", **options)

    def ago(self, minutes):
        return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).isoformat(sep=" ")

    def test_launch_from_codex_and_claude(self):
        before = tree_bytes(self.project), tree_bytes(self.home)
        for provider in ("codex", "claude"):
            self.assertEqual(self.launch_to_antigravity("v", "yes", provider=provider), 0)
            (argv,), options = self.popen.call_args
            self.assertEqual(argv[:4], [str(self.agy), "--add-dir", str(self.folder), "-i"])
            self.assertEqual(len(argv), 5)
            self.assertIn(str(self.document), argv[4])
            self.assertNotIn("REQUEST-TEXT", argv[4])
            self.assertEqual(options["cwd"], self.project)
            self.assertFalse([a for a in argv if a.startswith(("--dangerously", "--mode", "--settings"))])
        self.assertEqual((tree_bytes(self.project), tree_bytes(self.home)), before)

    def test_permissions_are_explained_before_approval_and_success_is_not_overstated(self):
        self.launch_to_antigravity("v", "yes")
        shown = "\n".join(self.output)
        self.assertLess(shown.index("without asking"), shown.index("REQUEST-TEXT"))
        self.assertIn("sent to Google", shown)
        self.assertIn("does not confirm that it read the handover", shown)

    def test_review_is_still_required_and_failures_are_reported(self):
        with self.assertRaises(BridgeError):
            self.launch_to_antigravity("yes", "no")
        self.popen.assert_not_called()
        with self.assertRaisesRegex(BridgeError, "Antigravity CLI exited immediately with code 1"):
            self.launch_to_antigravity("v", "yes", exits=1)
        self.agy.unlink()
        with self.assertRaisesRegex(BridgeError, "AI_BRIDGE_ANTIGRAVITY_EXE"):
            self.launch_to_antigravity("v", "yes")

    def test_antigravity_session_is_not_sent_back(self):
        with self.assertRaisesRegex(BridgeError, "Resume it there"):
            self.launch_to_antigravity("v", "yes", provider="antigravity")

    def test_open_conversations_are_read_from_the_official_list(self):
        rows = ("Saved conversations: 3 (total 1 MB)\n\nID  SIZE  MODIFIED  STATUS  TITLE\n"
                f"{self.OPEN}  1.0 MB  2 minutes ago  active  Fix idle timer\n"
                f"{self.OPEN.replace('1', '9')}  1.0 MB  2 days ago  idle  The active one\n")
        done = subprocess.CompletedProcess([], 0, rows, "")
        with mock.patch.object(launcher.subprocess, "run", return_value=done):
            self.assertEqual(launcher._open_antigravity_ids(), {self.OPEN})
        with mock.patch.object(launcher.subprocess, "run", side_effect=OSError):
            self.assertEqual(launcher._open_antigravity_ids(), set())

    def test_open_and_working_conversation_blocks(self):
        self.add_row("antigravity-cli", self.OPEN, last_modified_time=self.ago(1))
        with self.assertRaisesRegex(BridgeError, "force-busy"):
            self.launch_to_antigravity("v", "yes", listing=self.OPEN)
        self.assertTrue(any("WARNING: Antigravity CLI session" in line for line in self.output))
        self.assertEqual(self.launch_to_antigravity("v", "yes", listing=self.OPEN, force=True), 0)

    def test_open_but_quiet_conversation_only_warns(self):
        self.add_row("antigravity-cli", self.OPEN)
        self.assertEqual(self.launch_to_antigravity("v", "yes", listing=self.OPEN), 0)
        self.assertTrue(any("WARNING: Antigravity CLI session" in line for line in self.output))

    def test_recent_activity_is_only_a_possibility(self):
        self.add_row("antigravity-cli", self.OPEN, last_modified_time=self.ago(3))
        self.add_row("antigravity-cli", "elsewhere", last_modified_time=self.ago(3), workspace_uris="[]")
        rollout = self.tmp / "codex" / "sessions" / f"rollout-x-{self.OPEN}.jsonl"
        rollout.parent.mkdir(parents=True)
        rollout.write_text(json.dumps({"type": "session_meta", "payload": {"cwd": str(self.project), "source": "cli"}}) + "\n")
        self.assertEqual(self.launch_to_antigravity("v", "yes"), 0)
        possible = {line.split(" session")[0] for line in self.output if line.startswith("POSSIBLE")}
        self.assertEqual(possible, {"POSSIBLE: Antigravity CLI", "POSSIBLE: Codex CLI"})
        self.assertFalse([line for line in self.output if line.startswith("WARNING")])
