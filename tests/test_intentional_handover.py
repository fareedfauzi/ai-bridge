import contextlib
import hashlib
import io
import json
from pathlib import Path
from unittest import mock

from ai_bridge import launch as launcher
from ai_bridge.__main__ import main
from ai_bridge.handover import CONTEXT_SECTIONS, build_handover, load_handover, save_handover
from ai_bridge.models import BridgeError, Event, ExtractedSession, SessionSummary, TaskList, ToolCall
from ai_bridge.workspace import snapshot
from tests.support import BridgeCase, user


class IntentionalHandovers(BridgeCase):
    def setUp(self):
        super().setUp()
        self.session = SessionSummary(
            "codex", "completed-session", "Finished phase", "app", "COMPLETED", None,
            self.project, [], False,
        )
        self.extracted = ExtractedSession(
            events=[Event("user", "Implement the old phase", 0, ""), Event("assistant", "Done", 1, "")],
            tasks=TaskList([("done", "Old phase")], 1),
            tools=[ToolCall("shell", 1, "", "command", command="python -m unittest", outcome="ok")],
        )
        self.snap = snapshot(self.project)

    def build(self, purpose="continue", instructions="", sections=None):
        return build_handover(
            self.session, self.extracted, self.snap, purpose=purpose,
            instructions=instructions, sections=sections,
        )

    def test_completed_session_supports_every_purpose(self):
        cases = {
            "continue": "Continue unfinished work",
            "next-task": "Start the next task",
            "review": "Independently review completed work",
            "custom": "Follow the new user instructions",
        }
        for purpose, label in cases.items():
            with self.subTest(purpose=purpose):
                instructions = "Build phase two" if purpose in {"next-task", "custom"} else ""
                text = self.build(purpose, instructions)
                self.assertIn("Recorded status: COMPLETED", text)
                self.assertIn(label, text)

    def test_new_instructions_are_current_and_history_is_evidence(self):
        text = self.build("next-task", "Add endpoint A.\nThen add endpoint B.")
        current = text.index("## Current task")
        historical = text.index("## Original user request")
        self.assertLess(current, historical)
        self.assertIn("### New user instructions (current task)", text)
        self.assertIn("> Add endpoint A.\n> Then add endpoint B.", text)
        self.assertIn("historical sections are supporting evidence only", launcher.initial_prompt(Path("C:/handover")))

    def test_review_defaults_to_reporting_without_changes(self):
        text = self.build("review")
        self.assertIn("Do not modify project files unless", text)
        self.assertIn("explicitly request changes", text)

    def test_context_sections_are_independently_selectable(self):
        text = self.build("custom", "Summarize this", {"workspace", "requests"})
        self.assertIn("## Workspace state", text)
        self.assertIn("Implement the old phase", text)
        for absent in ("Recorded task list", "Files in recorded tool calls", "Recorded errors and commands", "Recent conversation"):
            self.assertNotIn(absent, text)
        self.assertIn("activity, checkpoint, conversation, files, summary, tasks", text)

    def test_next_task_and_custom_require_instructions(self):
        for purpose in ("next-task", "custom"):
            with self.subTest(purpose=purpose), self.assertRaises(BridgeError):
                self.build(purpose)

    def test_saved_metadata_describes_combined_content(self):
        instructions = "Implement the next phase"
        text = self.build("next-task", instructions, {"requests"})
        folder, meta = save_handover(text, self.session, self.project, True, "next-task", {"requests"}, instructions)
        self.assertEqual(meta["purpose"], "next-task")
        self.assertEqual(meta["context_sections"], ["requests"])
        self.assertEqual(meta["estimated_tokens"], (len(text) + 3) // 4)
        self.assertTrue(meta["additional_instructions"])
        self.assertEqual(load_handover(folder.name)[1]["purpose"], "next-task")


class IntentionalCli(BridgeCase):
    def setUp(self):
        super().setUp()
        self.add_row("antigravity", "completed", status="COMPLETED")
        self.add_transcript("antigravity", "completed", full=[user(0, "Old request")])

    def run_cli(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = main(list(args))
        return code, out.getvalue(), err.getvalue()

    def test_instruction_file_and_json_prepare(self):
        source = self.tmp / "next.md"
        source.write_text("First line\n\nSecond line", encoding="utf-8")
        code, output, error = self.run_cli(
            "prepare", "completed", "--purpose", "next-task", "--instructions-file", str(source),
            "--sections", "requests,workspace", "--json",
        )
        self.assertEqual(code, 0, error)
        result = json.loads(output)
        self.assertEqual(result["purpose"], "next-task")
        self.assertEqual(result["context_sections"], ["requests", "workspace"])
        self.assertGreater(result["estimated_tokens"], 0)
        document = Path(result["document"]).read_text(encoding="utf-8")
        self.assertIn("> First line\n>\n> Second line", document)

    def test_list_json_is_structured_for_the_gui(self):
        code, output, _ = self.run_cli("list", "--json")
        self.assertEqual(code, 0)
        result = json.loads(output)
        self.assertEqual(result["sessions"][0]["status"], "COMPLETED")

    def test_approved_digest_is_invalidated_by_any_edit(self):
        code, output, _ = self.run_cli("prepare", "completed", "--json")
        self.assertEqual(code, 0)
        result = json.loads(output)
        folder, meta = load_handover(result["handover_id"])
        document = folder / "HANDOVER.md"
        approved = hashlib.sha256(document.read_bytes()).hexdigest()
        document.write_text(document.read_text(encoding="utf-8") + "\nchanged", encoding="utf-8")
        with mock.patch.object(launcher, "find_agent", return_value=self.tmp / "agent.exe"), \
                self.assertRaisesRegex(BridgeError, "changed after approval"):
            launcher.launch(folder, meta, "codex", out=lambda _: None, approved_digest=approved)
