"""Workspace path decoding and a read-only, size-capped Git snapshot."""

from __future__ import annotations

import json
import os
import re
import subprocess
from collections import Counter
from pathlib import Path
from urllib.parse import unquote, urlsplit

from .models import WorkspaceSnapshot

MAX_CHANGED_PATHS = 50
MAX_TOP_DIRS = 15
_MAX_STAT_CALLS = 5000
_CONFLICT = "conflicted"


def _uri_to_path(uri: object) -> Path | None:
    if not isinstance(uri, str) or not uri.lower().startswith("file:"):
        return None
    parts = urlsplit(uri.replace("#", "%23").replace("?", "%3F"))
    path = unquote(parts.path)
    if parts.netloc and parts.netloc.lower() != "localhost":
        return Path(f"//{unquote(parts.netloc)}{path}")
    if re.match(r"^/[A-Za-z]:", path):
        path = path[1].upper() + path[2:]
        if len(path) == 2:
            path += "/"
    return Path(path) if path else None


def parse_workspace_uris(value: object) -> list[Path]:
    """Decode the JSON-array column; the first entry is the primary workspace."""
    if not isinstance(value, str) or not value.strip():
        return []
    try:
        decoded = json.loads(value)
    except ValueError:
        decoded = value.strip()  # bare file:// URI
    items = decoded if isinstance(decoded, list) else [decoded]
    return [path for path in map(_uri_to_path, items) if path]


def user_program_folders() -> list[str]:
    """Where the providers' own installers and Homebrew put programs on macOS and Linux."""
    home = Path.home()
    return [str(home / ".local" / "bin"), str(home / ".opencode" / "bin"), "/opt/homebrew/bin", "/usr/local/bin"]


def find_executable(name: str) -> Path | None:
    """Find name.exe on PATH.

    Unlike shutil.which and CreateProcess this never looks in the current
    directory, where a repository could have planted a same-named program.
    Applications started from a macOS or Linux desktop often get a shorter PATH
    than a terminal, so the usual install folders are searched after it.
    """
    suffix = ".exe" if os.name == "nt" else ""
    folders = os.environ.get("PATH", "").split(os.pathsep)
    if os.name != "nt":
        folders += user_program_folders()
    for folder in folders:
        folder = folder.strip().strip('"')
        if folder and os.path.isabs(folder):
            candidate = Path(folder) / (name + suffix)
            if candidate.is_file():
                return candidate
    return None


def _git(executable: Path, cwd: Path, *args: str) -> subprocess.CompletedProcess:
    # These settings stop Git refreshing the index file or running repo-defined helpers.
    options = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.quotepath=false",
               "-c", "diff.autoRefreshIndex=false"]
    return subprocess.run(
        [str(executable), *options, *args], cwd=cwd, stdin=subprocess.DEVNULL, capture_output=True,
        text=True, encoding="utf-8", errors="replace", timeout=60,
        env={**os.environ, "GIT_OPTIONAL_LOCKS": "0", "GIT_TERMINAL_PROMPT": "0"},
    )


def _parse_status(output: str) -> list[tuple[str, str]]:
    """Parse `status --porcelain=v2 -z` into (label, path) entries."""
    entries = []
    fields = iter(output.split("\0"))
    for item in fields:
        if item[:2] == "? ":
            entries.append(("untracked", item[2:]))
        elif item[:2] == "u ":
            entries.append((_CONFLICT, item.split(" ", 10)[10]))
        elif item[:2] in ("1 ", "2 "):
            renamed = item[0] == "2"
            parts = item.split(" ", 9 if renamed else 8)
            staged, unstaged = parts[1][0] != ".", parts[1][1] != "."
            label = "staged+unstaged" if staged and unstaged else "staged" if staged else "unstaged"
            detail = {"A": " added", "D": " deleted", "R": " renamed"}
            label += detail.get(parts[1].strip(".")[:1], "")
            path = parts[-1]
            if renamed:
                path = f"{next(fields, '?')} -> {path}"
            entries.append((label, path))
    return entries


def _by_relevance(entries: list[tuple[str, str]], root: Path) -> list[tuple[str, str]]:
    """Conflicts, then tracked changes, then untracked; most recent first in each."""
    def key(numbered: tuple[int, tuple[str, str]]) -> tuple[int, float]:
        index, (label, path) = numbered
        group = 0 if label == _CONFLICT else 2 if label == "untracked" else 1
        modified = 0.0
        if index < _MAX_STAT_CALLS:
            try:
                modified = (root / path.split(" -> ")[-1]).lstat().st_mtime
            except (OSError, ValueError):
                pass
        return group, -modified

    return [entry for _, entry in sorted(enumerate(entries), key=key)]


def snapshot(path: Path) -> WorkspaceSnapshot:
    result = WorkspaceSnapshot(path=path)
    git = find_executable("git")
    if git is None:
        result.notes.append("Git was not found on PATH; no repository state was collected.")
        return result
    try:
        top = _git(git, path, "rev-parse", "--show-toplevel")
        if top.returncode:
            if "not a git repository" not in top.stderr:
                result.notes.append(f"Git could not read this folder: {top.stderr.strip()[:300]}")
            return result
        result.is_git = True
        result.root = Path(top.stdout.strip())
        result.branch = _git(git, path, "branch", "--show-current").stdout.strip() or "(detached HEAD)"
        head = _git(git, path, "rev-parse", "--verify", "-q", "HEAD")
        result.head = head.stdout.strip() if head.returncode == 0 else "(no commits yet)"

        status = _git(git, path, "status", "--porcelain=v2", "-z", "--untracked-files=all")
        if status.returncode:
            result.notes.append(f"Git status failed: {status.stderr.strip()[:300]}")
            return result
        entries = _parse_status(status.stdout)
        result.total = len(entries)
        result.counts = dict(Counter(label for label, _ in entries).most_common())
        tops = Counter(p.split(" -> ")[-1].split("/")[0] + "/" if "/" in p.split(" -> ")[-1] else "(root)" for _, p in entries)
        result.top_dirs = tops.most_common(MAX_TOP_DIRS)
        result.changed = _by_relevance(entries, result.root)[:MAX_CHANGED_PATHS]

        for label, extra in (("Unstaged", []), ("Staged", ["--cached"])):
            stat = _git(git, path, "diff", *extra, "--no-ext-diff", "--no-textconv", "--stat=100", "--stat-count=20")
            if stat.returncode:
                result.notes.append(f"Git diff failed ({label.lower()}): {stat.stderr.strip()[:300]}")
            elif stat.stdout.strip():
                result.diff_stat += f"{label}:\n{stat.stdout.rstrip()}\n"
    except (OSError, subprocess.TimeoutExpired) as error:
        result.notes.append(f"Git state is incomplete ({type(error).__name__}).")
    return result
