"""Lightweight, confidence-aware activity for sessions and projects.

Provider history says when a session last changed, but not necessarily whether it
is working now.  Live provider commands are used only where they identify an
individual session; everything else is explicitly an estimate.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from .launch import antigravity_active_ids, claude_open_sessions
from .models import SessionSummary
from .sources import list_sessions

RECENT = timedelta(minutes=10)


def session_activity(
    sessions: list[SessionSummary] | None = None, now: datetime | None = None,
) -> dict:
    """Return small live-state records keyed by ``provider:session_id``.

    This deliberately does not inspect transcripts.  A recent timestamp is a
    useful hint, never proof that an agent is still running.
    """
    sessions = sessions if sessions is not None else list_sessions()[0]
    now = now or datetime.now(timezone.utc)
    confirmed: dict[str, dict[str, str]] = {}

    claude = claude_open_sessions()
    for agent in claude or []:
        session_id = agent.get("sessionId")
        if not isinstance(session_id, str):
            continue
        raw = str(agent.get("status") or "unknown")
        idle = raw.lower() == "idle"
        confirmed[f"claude:{session_id}"] = {
            "state": "open_idle" if idle else "working",
            "confidence": "confirmed",
            "detail": f"Claude Code reports this session as {raw}.",
        }

    antigravity = antigravity_active_ids()
    for session_id in antigravity or set():
        confirmed[f"antigravity:{session_id}"] = {
            "state": "working", "confidence": "confirmed",
            "detail": "Antigravity CLI reports this session as active.",
        }

    result = {}
    for item in sessions:
        key = f"{item.provider}:{item.session_id}"
        if key in confirmed:
            result[key] = confirmed[key]
        elif item.updated_at is None:
            result[key] = {
                "state": "unavailable", "confidence": "unavailable",
                "detail": "This application did not record when the session was last active.",
            }
        elif now - item.updated_at <= RECENT:
            result[key] = {
                "state": "possibly_active", "confidence": "estimated",
                "detail": "The session changed in the last 10 minutes, but its application does not confirm that it is still working.",
            }
        else:
            result[key] = {
                "state": "inactive", "confidence": "estimated",
                "detail": "No activity was recorded in the last 10 minutes. The session remains resumable.",
            }
    return {"checked_at": now.isoformat(), "sessions": result}
