"""Plain data containers shared by the other modules."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path


PROVIDERS = {"antigravity": "Antigravity", "codex": "Codex", "claude": "Claude Code", "opencode": "OpenCode"}
SURFACES = {"app": "App", "cli": "CLI", "ide": "IDE extension", "app/cli": "Desktop or CLI"}


class BridgeError(Exception):
    """An expected failure with a message meant for the user."""


@dataclass
class SessionSummary:
    provider: str  # a key of PROVIDERS
    session_id: str
    title: str
    surface: str  # a key of SURFACES: the application that owns the session
    status: str  # raw provider status, or "unknown"
    updated_at: datetime | None
    workspace: Path | None
    extra_workspaces: list[Path]
    is_subagent: bool
    transcript_full: Path | None = None
    transcript_compact: Path | None = None

    @property
    def source_name(self) -> str:
        return f"{PROVIDERS[self.provider]} {SURFACES[self.surface]}"

    @property
    def transcript(self) -> str:
        if self.transcript_full:
            return "full"
        return "partial" if self.transcript_compact else "none"


@dataclass
class Event:
    """One user message, assistant message or checkpoint."""

    kind: str  # "user", "assistant" or "checkpoint"
    text: str
    step: int
    timestamp: str
    truncated: bool = False  # the provider's own record was truncated


@dataclass
class ToolCall:
    name: str  # the provider's own tool name, for display only
    step: int
    timestamp: str
    kind: str = "other"  # "command", "edit", "read" or "other"
    command: str = ""
    path: str = ""
    # "ok", "failed", "running", or "unknown" when no result was recorded
    outcome: str = "unknown"
    exit_code: int | None = None
    output: str = ""


@dataclass
class TaskList:
    """The source agent's last recorded task list."""

    items: list[tuple[str, str]]  # (status, title); finished items have status "done"
    step: int
    focus: str = ""


@dataclass
class ExtractedSession:
    events: list[Event] = field(default_factory=list)
    tools: list[ToolCall] = field(default_factory=list)
    tasks: TaskList | None = None
    notes: list[str] = field(default_factory=list)  # missing or uncertain data


@dataclass
class WorkspaceSnapshot:
    path: Path
    is_git: bool = False
    root: Path | None = None
    branch: str = ""
    head: str = ""
    counts: dict[str, int] = field(default_factory=dict)
    total: int = 0
    top_dirs: list[tuple[str, int]] = field(default_factory=list)
    changed: list[tuple[str, str]] = field(default_factory=list)  # (label, path)
    diff_stat: str = ""
    notes: list[str] = field(default_factory=list)
