"""One list of sessions across every supported source application."""

from __future__ import annotations

from datetime import datetime, timezone

from . import antigravity, claude, codex, opencode
from .models import BridgeError, ExtractedSession, SessionSummary

SOURCES = {"antigravity": antigravity, "codex": codex, "claude": claude, "opencode": opencode}


def list_sessions(provider: str | None = None) -> tuple[list[SessionSummary], list[str]]:
    """Return sessions newest first, plus any problems. One failing provider does not hide the others."""
    sessions: list[SessionSummary] = []
    problems: list[str] = []
    for name, module in SOURCES.items():
        if provider in (None, name):
            found, issues = module.list_sessions()
            sessions += found
            problems += issues
    oldest = datetime.min.replace(tzinfo=timezone.utc)
    return sorted(sessions, key=lambda s: s.updated_at or oldest, reverse=True), problems


def extract_session(session: SessionSummary) -> ExtractedSession:
    return SOURCES[session.provider].extract_session(session)


def find_session(prefix: str, sessions: list[SessionSummary]) -> SessionSummary:
    matches = [s for s in sessions if s.session_id == prefix] or [
        s for s in sessions if len(prefix) >= 4 and s.session_id.startswith(prefix)
    ]
    if len(matches) == 1:
        return matches[0]
    if matches:
        raise BridgeError(f"Session ID '{prefix}' is ambiguous ({len(matches)} matches); use more characters.")
    raise BridgeError(f"No session matches '{prefix}'. Run 'list' to see session IDs.")
