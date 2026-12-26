from datetime import datetime, timedelta, timezone
import unittest
from pathlib import Path
from unittest import mock

from ai_bridge.activity import session_activity
from ai_bridge.models import SessionSummary


NOW = datetime(2026, 1, 10, 12, 0, tzinfo=timezone.utc)


def session(provider, identifier, age=None):
    return SessionSummary(
        provider, identifier, identifier, "cli", "unknown",
        None if age is None else NOW - age, Path("C:/work"), [], False,
    )


class ActivityTest(unittest.TestCase):
    @mock.patch("ai_bridge.activity.antigravity_active_ids", return_value={"agy-working"})
    @mock.patch("ai_bridge.activity.claude_open_sessions")
    def test_confirmed_and_estimated_states_are_kept_distinct(self, claude, _antigravity):
        claude.return_value = [
            {"sessionId": "claude-working", "status": "busy"},
            {"sessionId": "claude-idle", "status": "idle"},
        ]
        sessions = [
            session("claude", "claude-working", timedelta(days=1)),
            session("claude", "claude-idle", timedelta(days=1)),
            session("antigravity", "agy-working", timedelta(days=1)),
            session("codex", "recent", timedelta(minutes=2)),
            session("opencode", "old", timedelta(hours=2)),
            session("codex", "unknown"),
        ]
        states = {key: item["state"] for key, item in session_activity(sessions, NOW)["sessions"].items()}
        self.assertEqual(states, {
            "claude:claude-working": "working", "claude:claude-idle": "open_idle",
            "antigravity:agy-working": "working", "codex:recent": "possibly_active",
            "opencode:old": "inactive", "codex:unknown": "unavailable",
        })

    @mock.patch("ai_bridge.activity.antigravity_active_ids", return_value=None)
    @mock.patch("ai_bridge.activity.claude_open_sessions", return_value=None)
    def test_unavailable_live_probes_do_not_turn_estimates_into_facts(self, *_):
        report = session_activity([session("claude", "recent", timedelta(minutes=9))], NOW)
        item = report["sessions"]["claude:recent"]
        self.assertEqual((item["state"], item["confidence"]), ("possibly_active", "estimated"))


if __name__ == "__main__":
    unittest.main()
