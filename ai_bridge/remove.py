"""Permanently delete one session, only through the delete command of the application that owns it.

AI Bridge never removes a provider's files or rows itself. Applications without
such a command for a single session are refused.
"""

from __future__ import annotations

import os
import re
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import launch as launcher
from . import opencode
from .antigravity import antigravity_home
from .handover import find_handovers_of, handovers_dir
from .models import PROVIDERS, BridgeError, SessionSummary
from .readers import read_rows
from .redact import redact
from .sources import list_sessions

_RECENT = timedelta(minutes=10)
_UUID = re.compile(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
# "--force" and "--yes" replace the application's own question, which needs a terminal. AI Bridge asks instead.
# The ID must be complete: these programs also accept names, and "clean" also accepts filters that match many sessions.
COMMANDS = {
    "codex": (_UUID, lambda exe, session: [str(exe), "delete", "--force", session]),
    "antigravity": (_UUID, lambda exe, session: [str(exe), "conversations", "clean", "--yes", session]),
    "opencode": (re.compile(r"ses_[0-9A-Za-z]{10,60}"), lambda exe, session: [str(exe), "session", "delete", "--standalone", session]),
}


def _unsupported(session: SessionSummary) -> str:
    if session.provider == "claude":
        return "Claude Code has no command that deletes a single session. Its purge command deletes everything of a whole project."
    if session.provider == "antigravity" and session.surface != "cli":
        return "Antigravity has a delete command only for conversations of its CLI. Delete this one in Antigravity Desktop."
    if session.is_subagent:
        return "This session belongs to another session, which has to be deleted instead."
    if session.provider == "antigravity" and antigravity_home().resolve() != (Path.home() / ".gemini").resolve():
        return "ANTIGRAVITY_HOME points to another folder, which Antigravity's own command does not use."
    if not COMMANDS[session.provider][0].fullmatch(session.session_id):
        return "The session ID has an unexpected form."
    return ""


def _opencode_state(session_id: str) -> tuple[str, list[str]]:
    """Why OpenCode cannot delete this session now, and what its deletion includes or leaves."""
    path = opencode.database()
    tables = {row["name"] for row in read_rows(path, "sqlite_master", ("name",), where="type = 'table'")}
    rows = read_rows(path, "session_v2", ("id",), ("parent_id", "time_suspended")) if "session_v2" in tables else []
    if not any(row["id"] == session_id for row in rows):
        return "OpenCode has this session only in its older format, which its delete command does not cover.", []
    if any(row.get("time_suspended") for row in rows):
        return ("An OpenCode session was interrupted, and OpenCode may continue it whenever it starts, also to delete something. "
                "Open OpenCode and finish or stop that session first."), []
    family, size = {session_id}, 0
    while size != len(family):
        size = len(family)
        family |= {row["id"] for row in rows if row.get("parent_id") in family}
    notes = []
    if size > 1:
        notes.append(f"OpenCode also deletes the {size - 1} session(s) started from this one.")
    if "session" in tables and read_rows(path, "session", ("id",), where="id = ?", values=(session_id,)):
        notes.append("OpenCode keeps an older copy from before its upgrade. That copy stays on this computer and AI Bridge will still list it.")
    return "", notes


def review_deletion(session: SessionSummary) -> dict:
    """Whether this session can be deleted now, and what the user should know first. Changes nothing."""
    name = PROVIDERS[session.provider]
    notes: list[str] = []
    problem = _unsupported(session)
    supported = not problem
    if not problem:
        try:
            launcher.find_agent(session.provider)
        except BridgeError as error:
            problem = str(error)
    if not problem and session.provider == "opencode":
        problem, notes = _opencode_state(session.session_id)
    if not problem:
        recent = session.updated_at is None or datetime.now(timezone.utc) - session.updated_at < _RECENT
        if recent or (session.provider == "antigravity" and session.session_id in launcher._open_antigravity_ids()):
            problem = f"This session was used in the last ten minutes or is open. Close it in {name} and try again later."
    if not problem:
        if session.provider == "codex":
            notes.append("It is deleted for Codex Desktop and Codex CLI, which share their sessions. Codex may also delete subagent sessions it started.")
        if session.provider == "opencode":
            notes.append("It is deleted for OpenCode Desktop and OpenCode CLI, which share their sessions.")
        if session.provider == "antigravity":
            notes.append("Antigravity leaves its readable log of the conversation in its 'brain' folder. That text stays on this computer.")
        else:
            notes.append(f"AI Bridge cannot see whether it is open in {name}. Close it there first.")
        kept = len(find_handovers_of(session.provider, session.session_id))
        if kept:
            notes.append(f"{kept} handover(s) made from it stay in AI Bridge and can contain its text.")
    return {"provider": session.provider, "session_id": session.session_id, "title": session.title,
            "updated_at": session.updated_at.isoformat() if session.updated_at else None,
            "supported": supported, "problem": problem, "notes": notes}


def delete_session(session: SessionSummary) -> dict:
    """Run the application's own command, then look whether the session is really gone."""
    review = review_deletion(session)
    if review["problem"]:
        raise BridgeError(f"Not deleted. {review['problem']}")
    # Not in the project: these programs load settings and plugins from the folder they start in.
    folder = handovers_dir().parent
    folder.mkdir(parents=True, exist_ok=True)
    name = PROVIDERS[session.provider]
    argv = COMMANDS[session.provider][1](launcher.find_agent(session.provider), session.session_id)
    try:
        done = _run(argv, folder)
    except subprocess.TimeoutExpired as error:
        raise BridgeError(f"{name} did not answer in time. Refresh to see whether the session was deleted.") from error
    except OSError as error:
        raise BridgeError(f"{name} could not be started: {error}") from error
    if done.returncode != 0:
        said = redact(" ".join(line for line in (done.stderr or done.stdout).splitlines() if "PATH aliases" not in line))[:400]
        raise BridgeError(f"{name} did not delete the session: {said or f'exit code {done.returncode}'}")
    listed = any(s.session_id == session.session_id for s in list_sessions(session.provider)[0])
    return {"deleted": True, "still_listed": listed, "provider": session.provider, "session_id": session.session_id}


def _run(argv: list[str], folder: Path) -> subprocess.CompletedProcess:
    return subprocess.run(argv, cwd=folder, stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8",
                          errors="replace", timeout=90, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0)
