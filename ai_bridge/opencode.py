"""Read-only access to OpenCode sessions, from the Desktop app and the CLI.

Both keep their sessions in one database, in two undocumented layouts: version 1
(session, message, part) and version 2 (session_v2, session_message,
session_part). Upgrading copies old sessions across, so many exist in both.
OpenCode's own list command covers a single project and needs its server, so the
database is read directly. Its credential tables are never queried.
"""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path

from .models import BridgeError, Event, ExtractedSession, SessionSummary, TaskList, ToolCall
from .readers import read_rows

_REQUIRED = ("id", "directory", "title", "time_updated")
_OPTIONAL = ("parent_id", "revert", "fork_session_id", "time_suspended")
_TABLES = {2: ("session_v2", "session_message"), 1: ("session", "message")}
_SHELL_TOOLS = {"bash", "shell"}
_EDIT_TOOLS = {"edit", "write", "multiedit", "patch", "apply_patch"}


def database() -> Path:
    """Where OpenCode keeps its sessions, following OpenCode's own settings."""
    data = os.environ.get("XDG_DATA_HOME")
    folder = (Path(data) if data else Path.home() / ".local" / "share") / "opencode"
    return folder / (os.environ.get("OPENCODE_DB") or "opencode.db")  # an absolute setting replaces the folder


def _parse(text: object) -> dict:
    try:
        value = json.loads(text) if isinstance(text, str) else None
    except (ValueError, RecursionError):
        return {}
    return value if isinstance(value, dict) else {}


def _when(milliseconds: object) -> datetime | None:
    try:
        return datetime.fromtimestamp(milliseconds / 1000, timezone.utc)
    except (TypeError, ValueError, OverflowError, OSError):
        return None


# --- Session listing -------------------------------------------------------


def _sessions(path: Path) -> tuple[dict[str, tuple[int, dict]], list[str]]:
    """Each session's layout version and row. When both layouts have it, the more recent copy wins."""
    found: dict[str, tuple[int, dict]] = {}
    problems = []
    for version, (table, messages) in _TABLES.items():
        try:
            if not read_rows(path, "sqlite_master", ("name",), where="type = 'table' AND name = ?", values=(table,)):
                continue
            used = {row["session_id"] for row in read_rows(path, messages, ("session_id",))}
            rows = read_rows(path, table, _REQUIRED, _OPTIONAL)
        except BridgeError as error:
            problems.append(f"OpenCode version {version} sessions skipped ({error})")
            continue
        for row in rows:
            if row["id"] not in used:
                continue  # opened but never used
            known = found.get(row["id"])
            if known is None or (row["time_updated"] or 0) > (known[1]["time_updated"] or 0):
                found[row["id"]] = version, row
    return found, problems


def list_sessions(path: Path | None = None) -> tuple[list[SessionSummary], list[str]]:
    path = path or database()
    if not path.is_file():
        return [], ["OpenCode session store not found"]
    found, problems = _sessions(path)
    return [
        SessionSummary(
            provider="opencode",
            session_id=identifier,
            title=" ".join(str(row["title"] or "").split()) or "(untitled)",
            surface="app/cli",  # nothing in the record says which application was used
            status="unknown",
            updated_at=_when(row["time_updated"]),
            workspace=Path(row["directory"]) if row["directory"] else None,
            extra_workspaces=[],
            is_subagent=bool(row.get("parent_id")),
            transcript_full=path,
        )
        for identifier, (_, row) in found.items()
    ], problems


# --- Transcript extraction -------------------------------------------------


def _messages(path: Path, version: int, session_id: str) -> tuple[list[dict], int]:
    """Messages in order, each with its type, ID, data and content blocks; and how many were unreadable."""
    mine = {"where": "session_id = ?", "values": (session_id,)}
    if version == 2:
        rows = read_rows(path, "session_message", ("id", "type", "data"), order="seq", **mine)
        parts = read_rows(path, "session_part", ("message_id", "data"), order="message_id, ordinal", **mine)
    else:
        rows = read_rows(path, "message", ("id", "data"), order="time_created, id", **mine)
        parts = read_rows(path, "part", ("message_id", "data"), order="message_id, id", **mine)
    blocks: dict[str, list[dict]] = {}
    bad = 0
    for part in parts:
        block = _parse(part["data"])
        bad += not block
        blocks.setdefault(part["message_id"], []).append(block)
    messages = []
    for row in rows:
        data = _parse(row["data"])
        bad += not data
        stored = data.get("content")  # version 2 keeps blocks either here or in their own table
        content = [b for b in stored if isinstance(b, dict)] if isinstance(stored, list) else []
        messages.append({"id": row["id"], "type": row.get("type") or data.get("role"), "data": data,
                         "content": content + blocks.get(row["id"], [])})
    return messages, bad


def _text(content: object) -> str:
    """Join the text blocks, leaving out what OpenCode inserted itself."""
    parts = content if isinstance(content, list) else []
    return "\n\n".join(p["text"].strip() for p in parts if isinstance(p, dict) and p.get("type") == "text"
                       and isinstance(p.get("text"), str) and p["text"].strip() and not p.get("synthetic"))


def _error_text(error: object) -> str:
    if isinstance(error, dict):
        details = error.get("data")
        return str(error.get("message") or (details.get("message") if isinstance(details, dict) else "") or error.get("name") or "")
    return str(error or "")


def _tool_calls(name: str, state: dict, step: int, timestamp: str) -> list[ToolCall]:
    """One tool call. A patch gives one entry per file, a script one per command or file it touched."""
    args = state.get("input") if isinstance(state.get("input"), dict) else {}
    metadata = state.get("metadata") if isinstance(state.get("metadata"), dict) else {}
    nested = metadata.get("toolCalls")
    if name == "execute" and isinstance(nested, list):
        inner = [call for n in nested if isinstance(n, dict)
                 for call in _tool_calls(str(n.get("tool") or "").split(".")[-1], n, step, timestamp)]
        if any(call.kind != "other" for call in inner):
            return inner
    call = ToolCall(name, step, timestamp)
    call.output = _error_text(state.get("error")) or str(state.get("output") or "") or _text(state.get("content"))
    status = state.get("status")
    if status == "error":
        call.outcome = "failed"
    elif status == "completed":
        call.outcome = "running" if metadata.get("status") == "running" else "ok"
    paths = [str(args.get("path") or args.get("filePath") or "")]
    if name in _SHELL_TOOLS:
        call.kind, call.command = "command", str(args.get("command") or "")
        code = metadata.get("exit")
        if isinstance(code, int) and call.outcome == "ok":
            call.exit_code, call.outcome = code, "failed" if code else "ok"
    elif name in _EDIT_TOOLS:
        call.kind = "edit"
        files = metadata.get("files")
        if not paths[0] and isinstance(files, list):
            paths = [str(f.get("filePath") or f.get("file") or "") for f in files if isinstance(f, dict)] or paths
    elif name == "read":
        call.kind = "read"
    if call.kind in ("edit", "read"):
        return [ToolCall(name, step, timestamp, call.kind, path=p, outcome=call.outcome, output=call.output) for p in paths]
    return [call]


def _tasks(state: dict, step: int) -> TaskList:
    args = state.get("input")
    todos = args.get("todos") if isinstance(args, dict) else None
    items = [t for t in todos if isinstance(t, dict) and t.get("content")] if isinstance(todos, list) else []
    return TaskList([("done" if t.get("status") == "completed" else str(t.get("status")), str(t["content"]))
                     for t in items], step)


def extract_session(session: SessionSummary) -> ExtractedSession:
    result = ExtractedSession()
    try:
        found, _ = _sessions(session.transcript_full)
        version, row = found[session.session_id]
        messages, bad = _messages(session.transcript_full, version, session.session_id)
    except (BridgeError, KeyError) as error:
        result.notes.append(f"No transcript could be read ({error}); "
                            "this handover contains metadata and workspace state only.")
        return result
    if bad:
        result.notes.append(f"{bad} unreadable record(s) were skipped in the transcript.")

    # Undo hides this message and everything after it until the user continues.
    first_undone = _parse(row.get("revert")).get("messageID")
    undone = False
    ending = ""
    for step, message in enumerate(messages):
        data, content, kind = message["data"], message["content"], message["type"]
        undone = undone or message["id"] == first_undone
        times = data.get("time") if isinstance(data.get("time"), dict) else {}
        created = _when(times.get("created"))
        timestamp = created.isoformat() if created else ""
        if kind == "user":
            text = str(data.get("text") or "").strip() if version == 2 else _text(content)
            if text:
                ending = "open"
                if not undone:
                    result.events.append(Event("user", text, step, timestamp))
        elif kind == "compaction" or (kind == "assistant" and data.get("summary") is True):
            text = str(data.get("summary") or "").strip() if kind == "compaction" else _text(content)
            if text and not undone:
                result.events.append(Event("checkpoint", text, step, timestamp))
        elif kind == "assistant":
            text = _text(content)
            if text and not undone:
                result.events.append(Event("assistant", text, step, timestamp))
            for block in content:
                state = block.get("state")
                if block.get("type") != "tool" or not isinstance(state, dict):
                    continue
                name = str(block.get("name") or block.get("tool") or "")
                result.tools += _tool_calls(name, state, step, timestamp)
                if name == "todowrite" and state.get("status") == "completed" and not undone:
                    result.tasks = _tasks(state, step)
            error = data.get("error")
            if isinstance(error, dict):
                aborted = "abort" in str(error.get("type") or error.get("name")).lower()
                ending = "interrupted" if aborted else "open"
                if not aborted:
                    result.tools.append(ToolCall("provider error", step, timestamp, outcome="failed", output=_error_text(error)))
            else:
                ending = "complete" if times.get("completed") and data.get("finish") != "tool-calls" else "open"

    if result.tasks and not result.tasks.items:
        result.tasks = None
    if messages and not result.events and not result.tools:
        result.notes.append("unsupported_format: no recognisable messages were found in the transcript.")
    if ending == "open":
        result.notes.append("The last turn has no final reply: it was cut off, or is still running.")
        if row.get("time_suspended"):
            result.notes.append("OpenCode may resume this unfinished session by itself the next time it starts, in the same "
                                "workspace. Stop it there before continuing the work elsewhere.")
    elif ending == "interrupted":
        result.notes.append("The last turn was interrupted before it finished.")
    if undone:
        result.notes.append("The user undid the latest turns. Their messages are left out. Their commands and edits are "
                            "listed, although OpenCode normally restores the files it changed; check the workspace.")
    if row.get("fork_session_id"):
        result.notes.append(f"This session was forked from {row['fork_session_id']}, which may hold earlier context.")
    return result
