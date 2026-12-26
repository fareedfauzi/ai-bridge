"""Read-only access to Codex Desktop and Codex CLI sessions.

Codex keeps an index in state_<n>.sqlite and one JSONL "rollout" per session.
Both are undocumented. Two rollout styles exist and may be mixed in one file:

- legacy: plain message events, with commands recorded only as tool calls;
- paginated: "item_completed" events with structured commands and file changes.

Authentication files, reasoning and injected instructions are never read out.
"""

from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path

from .models import BridgeError, Event, ExtractedSession, SessionSummary, TaskList, ToolCall
from .readers import read_jsonl, read_rows

REQUIRED_COLUMNS = ("id", "rollout_path", "updated_at", "source", "cwd", "title")
OPTIONAL_COLUMNS = ("updated_at_ms", "thread_source", "name")

_UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
_ROLLOUT_NAME = re.compile(rf"rollout-.*?({_UUID})\.jsonl$", re.I)
_SHELL_TOOLS = {"shell", "shell_command", "exec_command", "local_shell"}
_REQUEST_HEADING = "## My request for Codex:"

# Newer models call tools from small scripts: tools.shell_command({command: "..."}).
_JS_STRING = r"""(?:String\.raw)?(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)"""
_JS_SHELL = re.compile(r"tools\.(?:shell_command|exec_command)\(")
_JS_COMMAND = re.compile(rf"""\s*\{{[^"'`]*?["']?\b(?:command|cmd)["']?\s*:\s*({_JS_STRING})""")
_JS_STEP = re.compile(
    rf"""["']?\bstep["']?\s*:\s*(?P<step>{_JS_STRING})\s*,\s*["']?status["']?\s*:\s*(?P<status>{_JS_STRING})""")
_EXIT_CODE = re.compile(r'^Exit code: (-?\d+)\s*$|"exit_code"\s*:\s*(-?\d+)', re.M)
_CELL = re.compile(r"^Script running with cell ID (\S+)")


def codex_home() -> Path:
    override = os.environ.get("CODEX_HOME")  # Codex's own setting
    return Path(override) if override else Path.home() / ".codex"


# --- Session listing -------------------------------------------------------


def _path(value: object) -> Path | None:
    """Convert a stored path, dropping Windows' extended-length prefix."""
    if not isinstance(value, str) or not value:
        return None
    if value.startswith("\\\\?\\UNC\\"):
        return Path("\\\\" + value[8:])
    return Path(value.removeprefix("\\\\?\\"))


def _title(value: object) -> str:
    text = str(value or "")
    # Attachments are listed ahead of what the user actually typed.
    return " ".join(text.split(_REQUEST_HEADING)[-1].split()) or "(untitled)"


def _session_meta(rollout: Path) -> dict:
    """Return the payload of the rollout's first record, or {}."""
    try:
        with rollout.open("rb") as handle:
            record = json.loads(handle.readline().decode("utf-8", errors="replace"))
    except (OSError, ValueError, RecursionError):
        return {}
    payload = record.get("payload") if isinstance(record, dict) and record.get("type") == "session_meta" else None
    return payload if isinstance(payload, dict) else {}


def _surface(source: object, originator: object) -> str:
    # The desktop app also reports its source as "vscode"; only the originator differs.
    if "desktop" in str(originator or "").lower():
        return "app"
    if source in ("cli", "exec"):
        return "cli"
    return "ide" if source == "vscode" and originator else "app" if source == "vscode" else "cli"


def _is_subagent(source: object, thread_source: object) -> bool:
    return thread_source == "subagent" or "subagent" in (source if isinstance(source, dict) else str(source or ""))


def _index_sessions(home: Path, problems: list[str]) -> dict[str, SessionSummary]:
    databases = sorted(home.glob("state_*.sqlite"), key=lambda p: int("0" + re.sub(r"\D", "", p.stem)))
    if not databases:
        return {}
    try:
        rows = read_rows(databases[-1], "threads", REQUIRED_COLUMNS, OPTIONAL_COLUMNS)
    except BridgeError as error:
        problems.append(f"Codex session index skipped ({error}); session files were read directly instead")
        return {}
    sessions = {}
    root = home.resolve()
    for row in rows:
        rollout = _path(row["rollout_path"])
        # Only open files that are plainly this session's own record.
        name = _ROLLOUT_NAME.search(rollout.name) if rollout else None
        if not isinstance(row["id"], str) or not re.fullmatch(_UUID, row["id"], re.I):
            continue
        if not name or name[1].lower() != row["id"].lower() or root not in rollout.resolve().parents or not rollout.is_file():
            rollout = None
        milliseconds = row.get("updated_at_ms") or (row["updated_at"] or 0) * 1000
        sessions[row["id"]] = SessionSummary(
            provider="codex",
            session_id=row["id"],
            title=_title(row.get("name") or row["title"]),
            surface=_surface(row["source"], _session_meta(rollout).get("originator") if rollout else None),
            status="unknown",
            updated_at=datetime.fromtimestamp(milliseconds / 1000, timezone.utc) if milliseconds else None,
            workspace=_path(row["cwd"]),
            extra_workspaces=[],
            is_subagent=_is_subagent(row["source"], row.get("thread_source")),
            transcript_full=rollout,
        )
    return sessions


def _names(home: Path) -> dict[str, str]:
    try:
        records, _, _ = read_jsonl(home / "session_index.jsonl")
    except OSError:
        return {}
    return {str(r.get("id")): str(r.get("thread_name") or "") for r in records}


def list_sessions(home: Path | None = None) -> tuple[list[SessionSummary], list[str]]:
    """Return every session once: indexed ones, then session files the index lacks."""
    home = home or codex_home()
    problems: list[str] = []
    if not home.is_dir():
        return [], ["Codex session store not found"]
    sessions = _index_sessions(home, problems)
    names: dict[str, str] | None = None
    for folder in ("sessions", "archived_sessions"):
        for rollout in (home / folder).rglob("rollout-*.jsonl"):
            match = _ROLLOUT_NAME.search(rollout.name)
            if not match:
                continue
            known = sessions.get(match[1])
            if known:
                known.transcript_full = known.transcript_full or rollout  # moved, e.g. by archiving
                continue
            meta = _session_meta(rollout)
            names = _names(home) if names is None else names
            sessions[match[1]] = SessionSummary(
                provider="codex",
                session_id=match[1],
                title=_title(names.get(match[1])),
                surface=_surface(meta.get("source"), meta.get("originator")),
                status="unknown",
                updated_at=datetime.fromtimestamp(rollout.stat().st_mtime, timezone.utc),
                workspace=_path(meta.get("cwd")),
                extra_workspaces=[],
                is_subagent=_is_subagent(meta.get("source"), meta.get("thread_source")),
                transcript_full=rollout,
            )
    return list(sessions.values()), problems


# --- Rollout extraction ----------------------------------------------------


def _js_string(literal: str) -> str:
    if literal.startswith("String.raw"):
        return literal[11:-1]
    if literal[0] == '"':
        try:
            return json.loads(literal, strict=False)
        except ValueError:
            pass
    escapes = {"n": "\n", "t": "\t", "r": "\r"}
    return re.sub(r"\\(.)", lambda m: escapes.get(m[1], m[1]), literal[1:-1], flags=re.S)


def _text(value: object) -> str:
    """Flatten output or message content, which may be a string or a list of parts."""
    if isinstance(value, str):
        return value
    parts = value if isinstance(value, list) else []
    return "\n".join(p["text"] for p in parts if isinstance(p, dict) and isinstance(p.get("text"), str))


def _shell_text(command: object) -> str:
    """Show what was run, without the shell wrapper Codex adds."""
    if isinstance(command, list) and command:
        words = [str(word) for word in command]
        wrapped = len(words) > 2 and words[-2].lower() in ("-command", "-c", "-lc", "/c")
        return words[-1] if wrapped else " ".join(words)
    return command if isinstance(command, str) else ""


def _plan(steps: object, step: int) -> TaskList | None:
    items = []
    for item in steps if isinstance(steps, list) else []:
        if isinstance(item, dict) and item.get("step"):
            status = str(item.get("status") or "unknown")
            items.append(("done" if status == "completed" else status, str(item["step"])))
    return TaskList(items, step) if items else None


def _calls_from(payload: dict, step: int, timestamp: str) -> tuple[list[ToolCall], TaskList | None]:
    """Commands and plan contained in one legacy tool call.

    File edits are left out: Codex records those separately, with their result.
    """
    name = str(payload.get("name") or "")
    raw = payload.get("arguments") if payload.get("arguments") is not None else payload.get("input")
    if name == "exec" and isinstance(raw, str):
        commands = []
        for found in _JS_SHELL.finditer(raw):
            literal = _JS_COMMAND.match(raw, found.end())
            commands.append(_js_string(literal[1]) if literal else f"(command built by a script) {raw.strip()[:300]}")
        plan = None
        if "tools.update_plan(" in raw:
            after = raw[raw.rindex("tools.update_plan("):]
            plan = _plan([{k: _js_string(v) for k, v in m.groupdict().items()} for m in _JS_STEP.finditer(after)], step)
        return [ToolCall("shell", step, timestamp, "command", command) for command in commands], plan
    try:
        args = json.loads(raw) if isinstance(raw, str) else raw
    except ValueError:
        args = None
    if not isinstance(args, dict):
        return [], None
    if name == "update_plan":
        return [], _plan(args.get("plan"), step)
    if name in _SHELL_TOOLS:
        command = _shell_text(args.get("command") or args.get("cmd"))
        return [ToolCall("shell", step, timestamp, "command", command)], None
    return [], None


def _apply_output(calls: list[ToolCall], output: str) -> None:
    """Attach a legacy tool result to the command(s) that produced it."""
    script_failed = output.startswith("Script failed")
    codes = [int(a or b) for a, b in _EXIT_CODE.findall(output)]
    for index, call in enumerate(calls):
        call.output = output
        # With several commands in one script, trust the codes only if they line up.
        call.exit_code = codes[index] if len(codes) == len(calls) else None
        if call.exit_code is not None:
            call.outcome = "failed" if call.exit_code else "ok"
        elif script_failed and len(calls) == 1:
            call.outcome = "failed"
        else:
            call.outcome = "unknown"


def _file_changes(changes: object, succeeded: bool, step: int, timestamp: str, output: str) -> list[ToolCall]:
    paths = []
    for path, change in changes.items() if isinstance(changes, dict) else []:
        moved = change.get("move_path") if isinstance(change, dict) else None
        paths += [path, moved] if isinstance(moved, str) and moved else [path]
    outcome = "ok" if succeeded else "failed"
    text = "" if succeeded else output
    return [ToolCall("apply_patch", step, timestamp, "edit", path=p, outcome=outcome, output=text) for p in paths]


def _from_item(item: dict, step: int, timestamp: str, result: ExtractedSession) -> None:
    """Handle one structured ("paginated") item."""
    kind = item.get("type")
    status = item.get("status")
    if kind in ("UserMessage", "AgentMessage"):
        text = _text(item.get("content")).strip()
        if text:
            result.events.append(Event("user" if kind == "UserMessage" else "assistant", text, step, timestamp))
    elif kind == "CommandExecution":
        code = item.get("exit_code")
        call = ToolCall("shell", step, timestamp, "command", _shell_text(item.get("command")),
                        output=str(item.get("aggregated_output") or ""))
        call.exit_code = code if isinstance(code, int) else None
        if call.exit_code or status in ("failed", "declined"):
            call.outcome = "failed"
        elif call.exit_code == 0:
            call.outcome = "ok"
        result.tools.append(call)
    elif kind == "FileChange":
        output = f"{item.get('stdout') or ''}\n{item.get('stderr') or ''}".strip()
        result.tools += _file_changes(item.get("changes"), status == "completed", step, timestamp, output)


def _roll_back(result: ExtractedSession, turns: object) -> None:
    """Drop the conversation of turns that the user undid. Their commands and edits did happen, so those stay."""
    starts = [i for i, e in enumerate(result.events) if e.kind == "user"]
    count = min(turns, len(starts)) if isinstance(turns, int) and turns > 0 else 0
    if count:
        first = result.events[starts[-count]].step
        del result.events[starts[-count]:]
        if result.tasks and result.tasks.step >= first:
            result.tasks = None


def extract_session(session: SessionSummary) -> ExtractedSession:
    result = ExtractedSession()
    if session.transcript_full is None:
        result.notes.append("No transcript was available; this handover contains metadata and workspace state only.")
        return result
    try:
        records, bad, partial_tail = read_jsonl(session.transcript_full)
    except OSError as error:
        result.notes.append(f"The transcript could not be read ({error.strerror or type(error).__name__}).")
        return result
    if bad:
        result.notes.append(f"{bad} unreadable record(s) were skipped in the transcript.")
    if partial_tail:
        result.notes.append("partial_tail: the last record of the transcript was cut off mid-write and omitted.")

    pending: dict[str, list[ToolCall]] = {}  # call ID to commands awaiting their output
    cells: dict[str, list[ToolCall]] = {}  # background script ID to its commands
    waits: dict[str, str] = {}  # call ID of a "wait" to the script it waits for
    structured = False  # whether the current turn uses the paginated style
    turn_end: str | None = None
    rolled_back = 0
    for step, record in enumerate(records):
        payload = record.get("payload")
        if not isinstance(payload, dict):
            continue
        timestamp = str(record.get("timestamp") or "")
        kind = payload.get("type")
        call_id = str(payload.get("call_id") or "")
        if record.get("type") == "event_msg":
            if kind == "task_started":
                structured, turn_end = False, "open"
            elif kind == "task_complete":
                turn_end = "complete"
            elif kind == "turn_aborted":
                turn_end = "aborted"
            elif kind == "item_completed" and isinstance(payload.get("item"), dict):
                structured = True
                _from_item(payload["item"], step, timestamp, result)
            elif kind in ("user_message", "agent_message"):
                text = str(payload.get("message") or "").strip()
                if text:
                    result.events.append(Event("user" if kind == "user_message" else "assistant", text, step, timestamp))
            elif kind == "patch_apply_end":
                output = f"{payload.get('stdout') or ''}\n{payload.get('stderr') or ''}".strip()
                result.tools += _file_changes(payload.get("changes"), payload.get("success") is True, step, timestamp, output)
            elif kind == "error":
                result.tools.append(ToolCall("provider error", step, timestamp, outcome="failed",
                                             output=str(payload.get("message") or "")))
            elif kind == "thread_rolled_back":
                rolled_back += 1
                _roll_back(result, payload.get("num_turns"))
        elif record.get("type") == "compacted":
            text = payload.get("message")
            if isinstance(text, str) and text.strip():
                result.events.append(Event("checkpoint", text.strip(), step, timestamp))
        elif record.get("type") == "response_item":
            if kind in ("function_call", "custom_tool_call"):
                calls, plan = _calls_from(payload, step, timestamp)
                result.tasks = plan or result.tasks
                if payload.get("name") == "wait":
                    found = re.search(r'"cell_id"\s*:\s*"?([^",}\s]+)', str(payload.get("arguments")))
                    waits[call_id] = found[1] if found else ""
                elif calls and not structured:  # structured turns record commands as items
                    pending[call_id] = calls
                    result.tools += calls
            elif kind in ("function_call_output", "custom_tool_call_output"):
                calls = pending.pop(call_id, None) or cells.pop(waits.pop(call_id, ""), None)
                output = _text(payload.get("output"))
                running = _CELL.match(output)
                if calls and running:
                    cells[running[1]] = calls
                    for call in calls:
                        call.outcome = "running"
                elif calls:
                    _apply_output(calls, output)

    if records and not result.events and not result.tools:
        result.notes.append("unsupported_format: no recognisable messages were found in the transcript.")
    if turn_end == "open":
        result.notes.append("The last turn has no recorded end: it was cut off, or is still running.")
    elif turn_end == "aborted":
        result.notes.append("The last turn was interrupted before it finished.")
    if rolled_back:
        result.notes.append("The user undid some turns. Their messages are left out, but their commands and edits are "
                            "listed because undoing a turn does not restore files.")
    if any(isinstance(r.get("payload"), dict) and r["payload"].get("forked_from_id") for r in records[:1]):
        result.notes.append("This session was forked from another one, which may hold earlier context.")
    return result
