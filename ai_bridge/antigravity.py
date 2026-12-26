"""Read-only access to the Antigravity App and CLI session stores.

These formats are undocumented. Only the columns and fields used here are
validated; a store that lacks them is reported and skipped, never guessed at.
"""

from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path

from .models import BridgeError, Event, ExtractedSession, SessionSummary, TaskList, ToolCall
from .readers import read_jsonl, read_rows
from .workspace import parse_workspace_uris

STORES = {"antigravity": "app", "antigravity-cli": "cli"}
REQUIRED_COLUMNS = (
    "conversation_id", "title", "last_modified_time", "workspace_uris", "status", "app_data_dir", "source",
)
# Columns that identify subagents; not every version has all of them.
SUBAGENT_COLUMNS = ("parent_conversation_id", "nesting_depth", "non_top_level")

_EDIT_TOOL = re.compile(r"write|edit|replace|create|delete|patch", re.I)
_PATH_ARGS = {"path", "absolutepath", "targetfile", "filepath", "file_path"}
_SAFE_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$")
_USER_REQUEST = re.compile(r"<USER_REQUEST>(.*?)</USER_REQUEST>", re.S)
_INJECTED = re.compile(r"<(ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>.*?(?:</\1>|\Z)", re.S)
# Most failures carry no exit_code field, only this line in the result text.
_EXIT_LINE = re.compile(r"^\s*(?:The )?[Cc]ommand exited with code (-?\d+)\.?\s*$", re.M)
_RESULT_HEADER = re.compile(r"^\s*(?:Created At|Completed At):.*\n?", re.M)


def antigravity_home() -> Path:
    override = os.environ.get("ANTIGRAVITY_HOME")
    return Path(override) if override else Path.home() / ".gemini"


# --- Session listing -------------------------------------------------------


def _parse_time(value: object) -> datetime | None:
    try:
        parsed = datetime.fromisoformat(str(value))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _summary(row: dict, store: str, home: Path) -> SessionSummary | None:
    session_id = row["conversation_id"]
    if not isinstance(session_id, str) or not _SAFE_ID.match(session_id):
        return None  # The ID becomes part of a path, so it must be a plain name.
    # Each store also indexes the other's sessions; app_data_dir names the owner.
    owner = re.split(r"[\\/]", str(row["app_data_dir"] or "").rstrip("\\/"))[-1]
    if owner not in STORES:
        owner = "antigravity-cli" if row["source"] == "CORTEX_TRAJECTORY_SOURCE_CLI" else store
    logs = home / owner / "brain" / session_id / ".system_generated" / "logs"
    full, compact = logs / "transcript_full.jsonl", logs / "transcript.jsonl"
    workspaces = parse_workspace_uris(row["workspace_uris"])
    return SessionSummary(
        provider="antigravity",
        session_id=session_id,
        title=" ".join(str(row["title"] or "").split()) or "(untitled)",
        surface=STORES[owner],
        status=row["status"] or "unknown",
        updated_at=_parse_time(row["last_modified_time"]),
        workspace=workspaces[0] if workspaces else None,
        extra_workspaces=workspaces[1:],
        is_subagent=any(row.get(name) not in (None, "", 0, "0") for name in SUBAGENT_COLUMNS),
        transcript_full=full if full.is_file() else None,
        transcript_compact=compact if compact.is_file() else None,
    )


def list_sessions(home: Path | None = None) -> tuple[list[SessionSummary], list[str]]:
    """Return every session once, newest first, plus any store problems."""
    home = home or antigravity_home()
    sessions: dict[str, SessionSummary] = {}
    from_owner: dict[str, bool] = {}
    problems: list[str] = []
    for store, surface in STORES.items():
        db = home / store / "conversation_summaries.db"
        if not db.is_file():
            problems.append(f"Antigravity {surface} store not found")
            continue
        try:
            rows = read_rows(db, "conversation_summaries", REQUIRED_COLUMNS, SUBAGENT_COLUMNS)
        except BridgeError as error:
            problems.append(f"Antigravity {surface} store skipped: {error}")
            continue
        for row in rows:
            item = _summary(row, store, home)
            if item is None:
                continue
            owned = item.surface == surface
            other = sessions.get(item.session_id)
            if other is None:
                sessions[item.session_id], from_owner[item.session_id] = item, owned
                continue
            # Same session in both stores: the owning store's row wins.
            keep, drop = (item, other) if owned and not from_owner[item.session_id] else (other, item)
            keep.is_subagent |= drop.is_subagent
            keep.updated_at = max(filter(None, (keep.updated_at, drop.updated_at)), default=None)
            if keep.workspace is None:
                keep.workspace, keep.extra_workspaces = drop.workspace, drop.extra_workspaces
            sessions[item.session_id] = keep
            from_owner[item.session_id] |= owned
    oldest = datetime.min.replace(tzinfo=timezone.utc)
    return sorted(sessions.values(), key=lambda s: s.updated_at or oldest, reverse=True), problems


# --- Transcript extraction -------------------------------------------------


def _load_records(session: SessionSummary, notes: list[str]) -> list[dict]:
    """Read the full transcript, using the compact mirror only to fill gaps."""
    loaded: dict[str, list[dict]] = {}
    for name, path in (("full", session.transcript_full), ("compact", session.transcript_compact)):
        if path is None:
            continue
        try:
            records, bad, partial_tail = read_jsonl(path)
        except OSError as error:
            notes.append(f"The {name} transcript could not be read ({error.strerror or type(error).__name__}).")
            continue
        loaded[name] = records
        if bad:
            notes.append(f"{bad} unreadable record(s) were skipped in the {name} transcript.")
        if partial_tail:
            notes.append(f"partial_tail: the last record of the {name} transcript was cut off mid-write and omitted.")
    if not loaded:
        notes.append("No transcript was available; this handover contains metadata and workspace state only.")
        return []
    if "full" not in loaded:
        notes.append("Only the compact transcript was available; long messages may be truncated by Antigravity.")
        return loaded["compact"]
    records = loaded["full"]
    known = {r.get("step_index") for r in records}
    extra = [r for r in loaded.get("compact", []) if isinstance(r.get("step_index"), int) and r["step_index"] not in known]
    if extra:
        notes.append(f"{len(extra)} record(s) missing from the full transcript were taken from the compact one.")
        records = records + extra
        if all(isinstance(r.get("step_index"), int) for r in records):
            records.sort(key=lambda r: r["step_index"])
    return records


def _user_text(content: str) -> str:
    # Remove injected blocks only outside the request, so that a user who
    # quotes such a tag does not lose the rest of their message.
    match = _USER_REQUEST.search(content)
    return (match[1] if match else _INJECTED.sub("", content)).strip()


def _tool_call(name: str, args: dict, step: int, timestamp: str) -> ToolCall:
    """Translate an Antigravity tool call into neutral terms."""
    call = ToolCall(name, step, timestamp)
    call.path = next((v for k, v in args.items() if k.lower() in _PATH_ARGS and isinstance(v, str)), "")
    if name == "run_command":
        call.kind, call.command = "command", str(args.get("CommandLine") or "")
    elif call.path:
        call.kind = "edit" if _EDIT_TOOL.search(name) else "read"
    return call


def _task_list(calls: list[tuple[ToolCall, dict]]) -> TaskList | None:
    def latest(name: str) -> tuple[ToolCall, dict] | tuple[None, dict]:
        return next(((c, a) for c, a in reversed(calls) if c.name == name and c.outcome != "failed"), (None, {}))

    call, args = latest("update_steps")
    steps = args.get("steps")
    items = [(str(item.get("status") or "unknown"), str(item["title"]))
             for item in (steps if isinstance(steps, list) else []) if isinstance(item, dict) and item.get("title")]
    if not call or not items:
        return None
    return TaskList(items, call.step, str(latest("update_focus")[1].get("focus") or ""))


def _tool_calls(record: dict, step: int, timestamp: str) -> list[tuple[ToolCall, dict]]:
    raw = record.get("tool_calls")
    calls = []
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        args = item.get("args")
        if isinstance(args, str):
            try:
                args = json.loads(args)
            except ValueError:
                args = None
        args = args if isinstance(args, dict) else {}
        calls.append((_tool_call(str(item.get("name") or "unknown"), args, step, timestamp), args))
    return calls


def _apply_result(call: ToolCall, record: dict) -> None:
    content = record.get("content")
    content = content if isinstance(content, str) else ""
    error = record.get("error")
    code = record.get("exit_code")
    if not isinstance(code, int) and call.kind == "command":
        lines = _EXIT_LINE.findall(content)
        code = int(lines[0]) if lines else None
    call.exit_code = code if isinstance(code, int) else None
    call.output = _RESULT_HEADER.sub("", content, count=2).strip()
    if error and str(error) not in call.output:
        call.output = f"{error}\n{call.output}".strip()
    status = record.get("status")
    if error or status == "ERROR" or call.exit_code:
        call.outcome = "failed"
    elif status == "RUNNING":
        call.outcome = "running"
    elif call.kind == "command" and call.exit_code is None:
        call.outcome = "unknown"  # e.g. moved to the background
    else:
        call.outcome = "ok"


def extract_session(session: SessionSummary) -> ExtractedSession:
    result = ExtractedSession()
    waiting: list[ToolCall] = []  # calls whose results have not appeared yet
    calls: list[tuple[ToolCall, dict]] = []  # with raw arguments, for the task list
    unknown_types: set[str] = set()
    for index, record in enumerate(_load_records(session, result.notes)):
        step = record["step_index"] if isinstance(record.get("step_index"), int) else index
        timestamp = str(record.get("created_at") or "")
        content = record.get("content")
        content = content if isinstance(content, str) else ""
        truncated = "content" in str(record.get("truncated_fields") or "")
        kind = record.get("type")
        if kind == "USER_INPUT":
            text = _user_text(content)
            if text:
                result.events.append(Event("user", text, step, timestamp, truncated))
        elif kind == "PLANNER_RESPONSE":  # its "thinking" field is deliberately ignored
            if content.strip():
                result.events.append(Event("assistant", content.strip(), step, timestamp, truncated))
            new = _tool_calls(record, step, timestamp)
            calls += new
            waiting = [call for call, _ in new]
            result.tools += waiting
        elif kind == "GENERIC":
            # Results follow their planner response in call order.
            call = waiting.pop(0) if waiting else ToolCall("unknown", step, timestamp)
            _apply_result(call, record)
            if call.name == "unknown" and call.outcome == "failed":
                result.tools.append(call)
        elif kind == "CHECKPOINT":
            if content.strip():
                result.events.append(Event("checkpoint", content.strip(), step, timestamp, truncated))
        elif kind == "ERROR_MESSAGE":  # Antigravity's own failure, e.g. a rejected model request
            result.tools.append(ToolCall("provider error", step, timestamp, outcome="failed",
                                         output=str(record.get("error") or content)))
        elif kind != "SYSTEM_MESSAGE":
            unknown_types.add(str(kind))
    result.tasks = _task_list(calls)
    if unknown_types:
        result.notes.append(f"Unrecognised record type(s) ignored: {', '.join(sorted(unknown_types))[:200]}.")
    return result
