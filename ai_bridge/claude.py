"""Read-only access to Claude Code sessions.

Claude Code keeps one JSONL file per session in projects/<encoded folder>/ and
subagent transcripts in a folder beside it. The format is undocumented. Only
conversation, tool and title records are used; credentials, API request
records, hidden reasoning and injected context are never read out.
"""

from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path

from .models import Event, ExtractedSession, SessionSummary, TaskList, ToolCall
from .readers import read_jsonl

_SESSION_NAME = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|agent-[A-Za-z0-9_-]{4,80}")
_SHELL_TOOLS = {"Bash", "PowerShell"}
_EDIT_TOOLS = {"Edit", "MultiEdit", "Write", "NotebookEdit"}
_TITLES = {"custom-title": "customTitle", "ai-title": "aiTitle", "summary": "summary"}  # best first
_TAIL_BYTES = 256 * 1024

_REMINDER = re.compile(r"<(system-reminder|ide_opened_file|ide_selection)>.*?</\1>", re.S)
_COMMAND = re.compile(r"<command-name>(.*?)</command-name>", re.S)
_COMMAND_ARGS = re.compile(r"<command-args>(.*?)</command-args>", re.S)
_SHELL_INPUT = re.compile(r"\s*<bash-input>(.*?)</bash-input>", re.S)
_NOT_TYPED = re.compile(r"\s*<(?:local-command-|bash-std|command-message>\s*$|task-notification|user-memory-input)")
_INTERRUPTED = re.compile(r"\s*\[Request interrupted by user[^\]]*\]\s*$")
_EXIT_CODE = re.compile(r"\s*Exit code (-?\d+)\b")


def claude_home() -> Path:
    override = os.environ.get("CLAUDE_CONFIG_DIR")  # Claude Code's own setting
    return Path(override) if override else Path.home() / ".claude"


# --- Record helpers --------------------------------------------------------


def _blocks(record: dict) -> list[dict]:
    """Message content as a list of blocks, whichever way it was stored."""
    message = record.get("message")
    content = message.get("content") if isinstance(message, dict) else None
    if isinstance(content, str):
        return [{"type": "text", "text": content}]
    return [block for block in content if isinstance(block, dict)] if isinstance(content, list) else []


def _text(content: object) -> str:
    if isinstance(content, str):
        return content
    parts = content if isinstance(content, list) else []
    return "\n".join(p["text"] for p in parts if isinstance(p, dict) and isinstance(p.get("text"), str))


def _typed_text(record: dict) -> str:
    """What the user typed in this record, or "" for tool results and injected text."""
    origin = record.get("origin")
    if record.get("type") == "attachment":  # typed while Claude was still working
        attachment = record.get("attachment")
        if not isinstance(attachment, dict) or attachment.get("type") != "queued_command":
            return ""
        if attachment.get("commandMode") not in (None, "prompt") or attachment.get("isMeta"):
            return ""
        origin = attachment.get("origin") or origin
        parts = [_text(attachment.get("prompt"))]
    elif record.get("type") == "user" and not record.get("isMeta") and not record.get("isCompactSummary"):
        parts = [b["text"] for b in _blocks(record) if b.get("type") == "text" and isinstance(b.get("text"), str)]
    else:
        return ""
    if isinstance(origin, dict) and origin.get("kind") not in (None, "human"):
        return ""
    typed = []
    for part in parts:
        if _NOT_TYPED.match(part) or _INTERRUPTED.match(part) or _SHELL_INPUT.match(part):
            continue
        command = _COMMAND.search(part) if part.lstrip().startswith("<command-") else None
        if command:
            args = _COMMAND_ARGS.search(part)
            part = f"{command[1].strip()} {args[1].strip() if args else ''}"
        typed.append(_REMINDER.sub("", part).strip())
    return "\n\n".join(filter(None, typed))


# --- Session listing -------------------------------------------------------


def _surface(entrypoint: object) -> str:
    name = str(entrypoint or "")
    return "app" if "desktop" in name else "ide" if "vscode" in name or "jetbrains" in name else "cli"


def _parse(line: bytes) -> dict:
    try:
        record = json.loads(line.decode("utf-8", errors="replace"))
    except (ValueError, RecursionError):
        return {}
    return record if isinstance(record, dict) else {}


def _summary(path: Path, is_subagent: bool) -> SessionSummary | None:
    """Describe a session from the start and end of its file. None if it holds no conversation."""
    first_prompt = folder = entrypoint = None
    titles: dict[str, str] = {}
    updated = None
    has_messages = False
    try:
        with path.open("rb") as handle:
            for line in handle:
                record = _parse(line)
                folder = folder or record.get("cwd")
                entrypoint = entrypoint or record.get("entrypoint")
                first_prompt = first_prompt or _typed_text(record)
                has_messages = has_messages or record.get("type") in ("user", "assistant")
                if first_prompt and folder:
                    break
            if not has_messages and not first_prompt:
                return None  # opened and closed without being used
            size = path.stat().st_size
            handle.seek(max(0, size - _TAIL_BYTES))
            tail = handle.read().splitlines()
    except OSError:
        return None
    for line in tail:  # a first, partial line simply fails to parse
        record = _parse(line)
        if record.get("type") in ("user", "assistant"):
            updated = record.get("timestamp") or updated
        field = _TITLES.get(str(record.get("type")))
        if field and record.get(field):
            titles[field] = str(record[field])
    try:
        when = datetime.fromisoformat(str(updated))
        when = when if when.tzinfo else when.replace(tzinfo=timezone.utc)
    except ValueError:
        when = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc)
    title = next((titles[f] for f in _TITLES.values() if f in titles), None) or first_prompt or "(untitled)"
    return SessionSummary(
        provider="claude",
        session_id=path.stem,
        title=" ".join(title.split()),
        surface=_surface(entrypoint),
        status="unknown",
        updated_at=when,
        workspace=Path(folder) if isinstance(folder, str) else None,  # where the session was started
        extra_workspaces=[],
        is_subagent=is_subagent,
        transcript_full=path,
    )


def list_sessions(home: Path | None = None) -> tuple[list[SessionSummary], list[str]]:
    projects = (home or claude_home()) / "projects"
    if not projects.is_dir():
        return [], ["Claude Code session store not found"]
    sessions: dict[str, SessionSummary] = {}
    for pattern, is_subagent in (("*/*.jsonl", False), ("*/*/subagents/**/agent-*.jsonl", True)):
        for path in projects.glob(pattern):
            if not _SESSION_NAME.fullmatch(path.stem):
                continue
            item = _summary(path, is_subagent or path.stem.startswith("agent-"))
            known = sessions.get(path.stem)
            # The same session can be filed under two folders; the most recent copy wins.
            if item and (known is None or item.updated_at > known.updated_at):
                sessions[path.stem] = item
    return list(sessions.values()), []


# --- Transcript extraction -------------------------------------------------


def _abandoned(records: list[dict]) -> set[str]:
    """IDs of records on branches the user left by rewinding to an earlier point.

    Records form a tree. A branch counts as abandoned only if it demonstrably
    splits off the path that leads to the latest record; anything unclear is kept.
    """
    parents = {r["uuid"]: r.get("parentUuid") or r.get("logicalParentUuid") for r in records if r.get("uuid")}
    leaf = next((r["uuid"] for r in reversed(records) if r.get("uuid") and r.get("type") in ("user", "assistant")), None)
    active: set[str] = set()
    while leaf in parents and leaf not in active:
        active.add(leaf)
        leaf = parents[leaf]
    prompts = {r["uuid"] for r in records if r.get("uuid") and _typed_text(r)}
    state: dict[str | None, bool] = {}  # record ID to whether it is abandoned
    for start in parents:
        path = []
        node: str | None = start
        while node in parents and node not in active and node not in state and node not in path:
            path.append(node)
            node = parents[node]
        # Only a new prompt starts an abandoned branch: parallel tool calls also fork the tree.
        gone = state.get(node, False)
        joins = node in active or node in state
        for item in reversed(path):
            gone = gone or (joins and item in prompts)
            state[item] = gone
    return {item for item, gone in state.items() if gone and item}


def _tool_call(name: str, args: object, step: int, timestamp: str) -> ToolCall:
    args = args if isinstance(args, dict) else {}
    call = ToolCall(name, step, timestamp)
    if name in _SHELL_TOOLS:
        call.kind, call.command = "command", str(args.get("command") or "")
    elif name in _EDIT_TOOLS or name == "Read":
        call.kind = "read" if name == "Read" else "edit"
        call.path = str(args.get("file_path") or args.get("notebook_path") or "")
    return call


def _apply_result(call: ToolCall, block: dict, details: object) -> None:
    call.output = _text(block.get("content"))
    details = details if isinstance(details, dict) else {}
    code = _EXIT_CODE.match(call.output) if call.kind == "command" and block.get("is_error") else None
    call.exit_code = int(code[1]) if code else None
    if block.get("is_error"):
        call.outcome = "failed"  # includes calls the user or a permission rule refused
    elif details.get("interrupted"):
        call.outcome, call.output = "failed", f"(interrupted) {call.output}"
    elif details.get("backgroundTaskId"):
        call.outcome = "running"
    else:
        call.outcome = "ok"


class _Tasks:
    """Follows both task tools: TodoWrite replaces the list, TaskCreate/TaskUpdate change one entry."""

    def __init__(self) -> None:
        self.items: dict[str, list[str]] = {}  # ID to [status, title]
        self.step = 0

    def apply(self, name: str, args: object, details: object, output: str, step: int) -> None:
        args = args if isinstance(args, dict) else {}
        if name == "TodoWrite" and isinstance(args.get("todos"), list):
            self.items = {str(n): [str(t.get("status")), str(t["content"])] for n, t in enumerate(args["todos"])
                          if isinstance(t, dict) and t.get("content")}
        elif name == "TaskCreate" and args.get("subject"):
            task = details.get("task") if isinstance(details, dict) else None
            found = re.search(r"#(\w+)", output)
            key = task.get("id") if isinstance(task, dict) else found[1] if found else f"new{len(self.items)}"
            self.items[str(key)] = ["pending", str(args["subject"])]
        elif name == "TaskUpdate" and str(args.get("taskId")) in self.items:
            key = str(args["taskId"])
            if args.get("status") == "deleted":
                del self.items[key]
            else:
                status, title = self.items[key]
                self.items[key] = [str(args.get("status") or status), str(args.get("subject") or title)]
        else:
            return
        self.step = step

    def result(self) -> TaskList | None:
        items = [("done" if status == "completed" else status, title) for status, title in self.items.values()]
        return TaskList(items, self.step) if items else None


def extract_session(session: SessionSummary) -> ExtractedSession:
    result = ExtractedSession()
    try:
        everything, bad, partial_tail = read_jsonl(session.transcript_full)
    except (OSError, AttributeError) as error:
        result.notes.append(f"No transcript could be read ({type(error).__name__}); "
                            "this handover contains metadata and workspace state only.")
        return result
    if bad:
        result.notes.append(f"{bad} unreadable record(s) were skipped in the transcript.")
    if partial_tail:
        result.notes.append("partial_tail: the last record of the transcript was cut off mid-write and omitted.")

    records: list[dict] = []
    seen: set[str] = set()
    for record in everything:  # resuming can repeat records; older files also embed subagents
        identifier = record.get("uuid")
        if identifier in seen or (record.get("isSidechain") and not session.is_subagent):
            continue
        if isinstance(identifier, str):
            seen.add(identifier)
        records.append(record)

    abandoned = _abandoned(records)
    calls: dict[str, tuple[ToolCall, object]] = {}  # tool-use ID to the call and its arguments
    started: dict[str, ToolCall] = {}  # calls announced before their message was saved
    tasks = _Tasks()
    ending = ""  # what the last conversation record says about the final turn
    left_out = 0
    for step, record in enumerate(records):
        timestamp = str(record.get("timestamp") or "")
        kind = record.get("type")
        gone = record.get("uuid") in abandoned
        if kind == "call-started" and record.get("toolUseId"):
            started[str(record["toolUseId"])] = _tool_call(str(record.get("name")), record.get("input"), step, timestamp)
        elif kind == "assistant":
            if record.get("isApiErrorMessage"):
                text = _text(_blocks(record))
                result.tools.append(ToolCall("provider error", step, timestamp, outcome="failed", output=text))
                ending = "open"
                continue
            message = record.get("message")
            ending = "open" if isinstance(message, dict) and message.get("stop_reason") == "tool_use" else "complete"
            for block in _blocks(record):
                if block.get("type") == "text" and str(block.get("text") or "").strip() and not gone:
                    result.events.append(Event("assistant", str(block["text"]).strip(), step, timestamp))
                elif block.get("type") == "tool_use":
                    call = _tool_call(str(block.get("name")), block.get("input"), step, timestamp)
                    calls[str(block.get("id"))] = call, block.get("input")
                    result.tools.append(call)
        elif kind == "user" and record.get("isCompactSummary"):
            text = _text(_blocks(record)).strip()
            if text and not gone:
                result.events.append(Event("checkpoint", text, step, timestamp))
        elif kind in ("user", "attachment"):
            for block in _blocks(record):
                if block.get("type") == "tool_result" and str(block.get("tool_use_id")) in calls:
                    call, args = calls[str(block["tool_use_id"])]
                    details = record.get("toolUseResult")
                    _apply_result(call, block, details)
                    ending = "open"
                    if call.outcome == "ok" and not gone:
                        tasks.apply(call.name, args, details, call.output, step)
                elif block.get("type") == "text" and _INTERRUPTED.match(str(block.get("text"))):
                    ending = "interrupted"
                elif block.get("type") == "text" and (shell := _SHELL_INPUT.match(str(block.get("text")))):
                    result.tools.append(ToolCall("shell, run by the user", step, timestamp, "command", shell[1].strip()))
            text = _typed_text(record)
            if text:
                ending = "open"
                left_out += gone
                if not gone:
                    result.events.append(Event("user", text, step, timestamp))

    lost = [call for identifier, call in started.items() if identifier not in calls]
    result.tools += lost
    result.tasks = tasks.result()
    if records and not result.events and not result.tools:
        result.notes.append("unsupported_format: no recognisable messages were found in the transcript.")
    if lost:
        result.notes.append(f"{len(lost)} tool call(s) had started but were never saved in full; they may have taken effect.")
    if ending == "open":
        result.notes.append("The last turn has no final reply: it was cut off, or is still running.")
    elif ending == "interrupted":
        result.notes.append("The user interrupted the last turn.")
    if left_out:
        result.notes.append(f"{left_out} request(s) on branches the user rewound are left out. Commands and edits from "
                            "those branches are listed because the files may still contain them.")
    if any(isinstance(r.get("forkedFrom"), dict) for r in records):
        result.notes.append("This session was forked from another one and includes that session's earlier messages.")
    return result
