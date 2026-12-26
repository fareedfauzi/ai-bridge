"""Command line: python -m ai_bridge {list,prepare,launch}"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import __version__
from .activity import session_activity
from .desktop import capabilities, open_chat
from .documents import read_documents
from .handover import (
    DEFAULT_MAX_CHARS, INSTRUCTION_SOURCES, PURPOSES, build_handover, digest, export_prompt, find_handovers, handovers_dir, load_handover,
    save_handover, selected_sections,
)
from .launch import COMMANDS, check_target, claude_session_status, launch, preflight
from .models import PROVIDERS, BridgeError, ExtractedSession, SessionSummary
from .redact import count_redactions, redact
from .remove import delete_session, review_deletion
from .sources import SOURCES, extract_session, find_session, list_sessions
from .workspace import snapshot


def _short_ids(sessions: list[SessionSummary]) -> dict[str, str]:
    """Shortest prefix (8+ characters) that identifies each session."""
    ordered = sorted(s.session_id for s in sessions)
    result = {}
    for index, value in enumerate(ordered):
        length = 8
        for other in ordered[max(index - 1, 0):index] + ordered[index + 1:index + 2]:
            while length < len(value) and other.startswith(value[:length]):
                length += 1
        result[value] = value[:length]
    return result


def _printable(text: str) -> str:
    return "".join(c if c.isprintable() else " " for c in text)


def cmd_list(args: argparse.Namespace) -> int:
    sessions, problems = list_sessions(args.provider)
    for problem in problems:
        print(f"note: {problem}", file=sys.stderr)
    short = _short_ids(sessions)
    shown = [s for s in sessions if args.include_subagents or not s.is_subagent]
    if args.project:
        needle = args.project.lower()
        shown = [s for s in shown if needle in str(s.workspace or "").lower() or needle in s.title.lower()]
    if args.surface:
        wanted = "app" if args.surface == "desktop" else args.surface
        shown = [s for s in shown if wanted in s.surface.split("/")]
    if args.session:
        shown = [s for s in shown if s.session_id.lower().startswith(args.session.lower())]
    if args.json:
        folders = {s.workspace for s in shown[:args.limit] if s.workspace}
        # A network folder can take long to answer, so whether it exists is left unknown.
        exists = {f: None if str(f).startswith("\\\\") else f.is_dir() for f in folders}
        print(json.dumps({
            "sessions": [{
                "provider": item.provider, "session_id": item.session_id, "title": item.title,
                "surface": item.surface, "status": item.status,
                "updated_at": item.updated_at.isoformat() if item.updated_at else None,
                "workspace": str(item.workspace) if item.workspace else None,
                "workspace_exists": exists.get(item.workspace, False),
                "extra_workspaces": [str(path) for path in item.extra_workspaces],
                "is_subagent": item.is_subagent, "transcript": item.transcript,
            } for item in shown[:args.limit]],
            "shown": min(len(shown), args.limit), "total": len(shown), "problems": problems,
        }, indent=2))
        return 0 if sessions or not problems else 1
    for item in shown[: args.limit]:
        when = item.updated_at.astimezone().strftime("%Y-%m-%d %H:%M") if item.updated_at else "unknown time"
        flags = " [subagent]" if item.is_subagent else ""
        flags += " [running]" if "RUNNING" in item.status else ""
        origin = f"{item.provider} {item.surface}"
        print(f"{short[item.session_id]}  {origin:<16}  {when:<16}  transcript: {item.transcript:<7}  "
              f"{_printable(item.title)[:70]}{flags}")
        print(f"          {_printable(str(item.workspace or '(no workspace recorded)'))}")
    print(f"\n{min(len(shown), args.limit)} of {len(shown)} session(s). Times are local.")
    return 0 if sessions or not problems else 1


def _prepare(
    session: SessionSummary | None, chosen: str | None, max_chars: int, tools: bool,
    purpose: str = "continue", instructions: str = "", sections: set[str] | None = None,
    json_output: bool = False, documents: list[str] | None = None, instruction_source: str = "manual",
    export: bool = False, role: str = "", role_description: str = "", expected_output: str = "",
    workflow: str = "", stage: str = "",
) -> tuple[Path, dict]:
    workspace = Path(chosen).resolve() if chosen else session.workspace if session else None
    if workspace is None or not workspace.is_dir():
        raise BridgeError(f"Workspace not available: {workspace or 'none recorded'}\n"
                          "Run prepare with --workspace <folder>.")
    recent = session and session.updated_at and datetime.now(timezone.utc) - session.updated_at < timedelta(minutes=2)
    status = claude_session_status(session.session_id) if session and session.provider == "claude" else None
    warnings = []
    if status:
        warnings.append(f"This session is open in Claude Code now (status {status}). Finish or close it before launching.")
    elif session and ("RUNNING" in session.status or recent):
        warnings.append(f"{session.source_name} may still be working in this session. Stop it there before launching.")
    extracted = extract_session(session) if session else ExtractedSession()
    attached = read_documents(documents or [], workspace)
    report: dict = {}
    snap = snapshot(workspace)
    chosen_sections = selected_sections(sections, tools)
    document = build_handover(session, extracted, snap, max_chars, tools, bool(chosen), purpose, instructions, chosen_sections,
                              attached, instruction_source, export, role, role_description, expected_output, report)
    extra = {
        "kind": "export" if export else "handover", "instruction_source": instruction_source, "documents": report["documents"],
        "sizes": report["sizes"], "omissions": report["omissions"], "role": _printable(role)[:60],
        "workflow": _printable(workflow)[:100], "stage": _printable(stage)[:100],
    }
    if export:
        extra["prompt"] = export_prompt(role, role_description)
    if session is None:  # there is no session title to show in the list of handovers
        first = next((line.strip(" #*") for line in instructions.splitlines() if line.strip(" #*")), "")
        extra["title"] = redact(_printable(first))[:100] or ", ".join(item.name for item in attached)[:100]
    folder, meta = save_handover(document, session, workspace, tools, purpose, chosen_sections, instructions, extra)
    git = f"{snap.branch}, {snap.total} changed file(s)" if snap.is_git else "not a Git repository"
    masked = ", ".join(f"{k}: {v}" for k, v in meta["redactions"].items()) or "none found"
    if json_output:
        print(json.dumps({
            "handover_id": folder.name, "folder": str(folder), "document": str(folder / "HANDOVER.md"),
            "session": meta["source_session"], "source_provider": meta["source_provider"], "source_surface": meta["source_surface"], **extra,
            "workspace": str(workspace), "purpose": purpose, "context_sections": sorted(chosen_sections),
            "characters": len(document), "estimated_tokens": meta["estimated_tokens"],
            "redactions": meta["redactions"], "sha256": meta["sha256_generated"],
            "warnings": warnings, "notes": extracted.notes,
        }, indent=2))
        return folder, meta
    for warning in warnings:
        print(f"WARNING: {warning}")
    if session:
        print(f"Session:     {_printable(session.title)[:70]} ({session.source_name})")
        print(f"Transcript:  {session.transcript}")
    for item in report["documents"]:
        print(f"Document:    {item['name']} (roughly {item['characters'] // 4:,} tokens{', shortened' if item['shortened'] else ''})")
    print(f"Workspace:   {workspace} ({git})")
    print(f"Size:        {len(document):,} characters (roughly {len(document) // 4:,} tokens)")
    print(f"Redactions:  {masked} (best-effort; review the file yourself)")
    for note in [*report["omissions"], *extracted.notes]:
        print(f"Note:        {note}")
    print(f"Handover:    {folder / 'HANDOVER.md'}")
    return folder, meta


def cmd_prepare(args: argparse.Namespace) -> int:
    if not args.session_id and not args.workspace:
        raise BridgeError("Give a session ID, or --workspace for a handover without a session.")
    session = find_session(args.session_id, list_sessions(args.provider)[0]) if args.session_id else None
    instructions = args.instructions or ""
    if args.instructions_file:
        path = Path(args.instructions_file).resolve()
        if path.suffix.lower() not in {".md", ".markdown", ".txt"} or not path.is_file():
            raise BridgeError("--instructions-file must name an existing Markdown or text file.")
        try:
            instructions = path.read_text(encoding="utf-8")
        except (OSError, UnicodeError) as error:
            raise BridgeError(f"Could not read instructions file as UTF-8: {error}") from error
    sections = set(filter(None, args.sections.split(","))) if args.sections != "all" else None
    folder, _ = _prepare(session, args.workspace, args.max_chars, not args.no_tools, args.purpose,
                         instructions, sections, args.json, args.document, args.instructions_from, args.export,
                         args.role, args.role_description, args.expected_output, args.workflow, args.stage)
    if args.json:
        return 0
    if args.export:
        print(f"\nReview that file, then paste or upload it yourself. Nothing was sent. A prompt to put before it:\n\n{export_prompt(args.role, args.role_description)}")
        return 0
    targets = [name for name in COMMANDS if not session or name != session.provider]
    print(f"\nReview or edit that file, then run:\n  python -m ai_bridge launch {folder.name} --target {'|'.join(targets)}")
    return 0


def _choose_handover(text: str, target: str, surface: str) -> tuple[Path, dict]:
    """Turn a handover or session ID into one handover, asking whenever that takes a guess."""
    found = find_handovers(text)
    sessions, _ = list_sessions()
    if not found:
        try:
            session = find_session(text, sessions)
        except BridgeError as error:
            raise BridgeError(f"'{text}' does not identify one handover or session. {error}") from error
        check_target(target, surface, session.provider)
        print(f"No handover exists for '{_printable(session.title)[:70]}' ({session.source_name}).")
        if input("Type 'yes' to prepare one now with default settings: ").strip().lower() != "yes":
            raise BridgeError("Cancelled; nothing was started.")
        return _prepare(session, None, DEFAULT_MAX_CHARS, True)

    titles = {s.session_id: s for s in sessions}
    if len(found) > 1:
        print(f"{len(found)} handovers match '{text}', newest first:")
        for number, (folder, meta) in enumerate(found, 1):
            source = titles.get(meta.get("source_session"))
            print(f"  {number}. {folder.name}  {_printable(source.title)[:50] if source else '(session not found)'}")
        answer = input(f"Choose 1-{len(found)}, anything else cancels: ").strip()
        if not (answer.isascii() and answer.isdigit() and 1 <= int(answer) <= len(found)):
            raise BridgeError("Cancelled; nothing was started.")
        found = [found[int(answer) - 1]]
    folder, meta = found[0]
    source = titles.get(meta.get("source_session"))
    if folder.name != text:
        print(f"Using handover {folder.name}")
    if source:
        print(f"Session:     {_printable(source.title)[:70]} ({source.source_name})")
        if source.updated_at and source.updated_at.isoformat() != meta.get("source_updated_at"):
            print("WARNING: this session has changed since the handover was made. To include the latest work, cancel "
                  f"and run:\n  python -m ai_bridge prepare {source.session_id}")
    for earlier in meta["launches"]:
        print(f"NOTE: already launched to {earlier.get('target')} ({earlier.get('surface', 'cli')}) at {earlier.get('started_at')}.")
    return folder, meta


def cmd_launch(args: argparse.Namespace) -> int:
    if not args.approved_sha256 and not sys.stdin.isatty():
        raise BridgeError("launch needs an interactive terminal so that you can review and approve the handover.")
    check_target(args.target, args.surface)  # before asking the user anything
    folder, meta = _choose_handover(args.id, args.target, args.surface)
    return launch(folder, meta, args.target, args.force_busy, args.surface, approved_digest=args.approved_sha256,
                  approved_sensitive=args.approved_sensitive)


def cmd_apps(args: argparse.Namespace) -> int:
    report = capabilities()
    if args.json:
        print(json.dumps(report, indent=2))
        return 0
    for item in report:
        state = f"installed {item['version'] or ''}".strip() if item["installed"] else "not found"
        print(f"{item['name']:<20} {state:<24} source: {item['sessions']:>4} session(s)   handover: "
              f"{item['handover'] if item['destination_available'] else 'unavailable'}")
        if item["limitation"]:
            print(f"    {item['limitation']}")
    return 0


def cmd_activity(args: argparse.Namespace) -> int:
    """Report live or estimated state without reading any transcript."""
    report = session_activity()
    if args.json:
        print(json.dumps(report, indent=2))
    else:
        for key, item in report["sessions"].items():
            print(f"{key}  {item['state']:<16} {item['confidence']}")
    return 0


def cmd_history(args: argparse.Namespace) -> int:
    items = []
    root = handovers_dir()
    for folder in sorted(root.iterdir(), reverse=True) if root.is_dir() else []:
        try:
            actual, meta = load_handover(folder.name)
        except BridgeError:
            continue
        items.append({**meta, "folder": str(actual), "document": str(actual / "HANDOVER.md")})
        if len(items) >= args.limit:
            break
    print(json.dumps({"directory": str(root), "handovers": items}, indent=2))
    return 0


def cmd_delete(args: argparse.Namespace) -> int:
    session = find_session(args.session_id, list_sessions(args.provider)[0])
    if (args.check or args.confirmed) and session.session_id != args.session_id:
        raise BridgeError("Give the complete session ID.")
    if args.check:
        print(json.dumps(review_deletion(session), indent=2))
        return 0
    if args.confirmed:
        print(json.dumps(delete_session(session), indent=2))
        return 0
    if not sys.stdin.isatty():
        raise BridgeError("delete needs an interactive terminal so that you can confirm it.")
    review = review_deletion(session)
    print(f"Session:     {_printable(session.title)[:70]} ({session.source_name})\nID:          {session.session_id}")
    if review["problem"]:
        raise BridgeError(f"Not deleted. {review['problem']}")
    for note in review["notes"]:
        print(f"NOTE: {note}")
    print(f"This permanently deletes the session in {PROVIDERS[session.provider]}, not only in AI Bridge. It cannot be undone.")
    if input("Type 'delete' to continue: ").strip() != "delete":
        raise BridgeError("Cancelled; nothing was deleted.")
    result = delete_session(session)
    print("Deleted." + (" An older copy is still listed." if result["still_listed"] else ""))
    return 0


def cmd_open_chat(args: argparse.Namespace) -> int:
    print(f"{open_chat(args.where)} was opened. Nothing was sent to it.")
    return 0


def cmd_inspect(args: argparse.Namespace) -> int:
    folder, _ = load_handover(args.id)
    document = folder / "HANDOVER.md"
    text = document.read_text(encoding="utf-8", errors="replace")
    print(json.dumps({
        "sha256": digest(document), "characters": len(text), "estimated_tokens": (len(text) + 3) // 4,
        "redactions": count_redactions(text), "sensitive_unmasked": redact(text) != text,
    }, indent=2))
    return 0


def cmd_check(args: argparse.Namespace) -> int:
    print(json.dumps(preflight(*load_handover(args.id), args.target, args.surface), indent=2))
    return 0


def _positive(value: str) -> int:
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return number


def _context_sections(value: str) -> str:
    if value == "all":
        return value
    parts = {part.strip() for part in value.split(",") if part.strip()}
    try:
        selected_sections(parts)
    except BridgeError as error:
        raise argparse.ArgumentTypeError(str(error)) from error
    return ",".join(sorted(parts))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="ai-bridge", description="Hand a development session over to another AI coding application.")
    parser.add_argument("--version", action="version", version=f"AI Bridge {__version__}")
    commands = parser.add_subparsers(dest="command", required=True)

    listing = commands.add_parser("list", help="show available sessions, newest first")
    listing.add_argument("--provider", choices=SOURCES, help="only sessions from this application")
    listing.add_argument("--surface", choices=("cli", "desktop"), help="only sessions from this kind of application")
    listing.add_argument("--session", metavar="ID", help="only sessions whose ID starts with this")
    listing.add_argument("--project", help="only sessions whose workspace or title contains this text")
    listing.add_argument("--include-subagents", action="store_true", help="also show internal subagent sessions")
    listing.add_argument("--limit", type=_positive, default=20, help="maximum sessions to show (default 20)")
    listing.add_argument("--json", action="store_true", help="machine-readable output for the desktop UI")
    listing.set_defaults(run=cmd_list)

    prepare = commands.add_parser("prepare", help="write a handover file for review; starts nothing")
    prepare.add_argument("session_id", nargs="?", help="session ID, or the short form shown by list; optional with --workspace")
    prepare.add_argument("--document", action="append", default=[], metavar="FILE",
                         help="include this local text document, by its full path; can be repeated")
    prepare.add_argument("--instructions-from", choices=INSTRUCTION_SOURCES, default="manual", help="where the instructions were written")
    prepare.add_argument("--export", action="store_true", help="write context for a chat application such as ChatGPT; you submit it yourself")
    prepare.add_argument("--role", default="", help="what the receiver should act as, for example auditor; any text")
    prepare.add_argument("--role-description", default="", help="what that role means")
    prepare.add_argument("--expected-output", default="", help="the result you want back")
    prepare.add_argument("--workflow", default="", help=argparse.SUPPRESS)
    prepare.add_argument("--stage", default="", help=argparse.SUPPRESS)
    prepare.add_argument("--provider", choices=SOURCES, help="only look for the session in this application")
    prepare.add_argument("--max-chars", type=_positive, default=DEFAULT_MAX_CHARS,
                         help=f"size limit for the handover (default {DEFAULT_MAX_CHARS})")
    prepare.add_argument("--no-tools", action="store_true", help="leave out everything derived from tool calls")
    prepare.add_argument("--workspace", help="use this folder instead of the recorded one")
    prepare.add_argument("--purpose", choices=PURPOSES, default="continue", help="reason for the handover")
    instruction = prepare.add_mutually_exclusive_group()
    instruction.add_argument("--instructions", help="new current-task instructions; multiline text is supported")
    instruction.add_argument("--instructions-file", metavar="FILE", help="load new instructions from a UTF-8 .md or .txt file")
    prepare.add_argument("--sections", default="all", type=_context_sections,
                         help="comma-separated historical sections, or all (default)")
    prepare.add_argument("--json", action="store_true", help="machine-readable output for the desktop UI")
    prepare.set_defaults(run=cmd_prepare)

    apps = commands.add_parser("apps", help="show what each installed application supports")
    apps.add_argument("--json", action="store_true", help="machine-readable output")
    apps.set_defaults(run=cmd_apps)

    activity = commands.add_parser("activity", help="show whether sessions appear to be working, idle or inactive")
    activity.add_argument("--json", action="store_true", help="machine-readable output for the desktop UI")
    activity.set_defaults(run=cmd_activity)

    history = commands.add_parser("history", help="show prepared handovers, newest first")
    history.add_argument("--limit", type=_positive, default=50)
    history.add_argument("--json", action="store_true", default=True, help=argparse.SUPPRESS)
    history.set_defaults(run=cmd_history)

    delete = commands.add_parser("delete", help="permanently delete one session with its application's own command")
    delete.add_argument("session_id", help="session ID, or the short form shown by list")
    delete.add_argument("--provider", choices=SOURCES, help="only look for the session in this application")
    mode = delete.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="report as JSON whether it can be deleted; deletes nothing")
    mode.add_argument("--confirmed", action="store_true", help=argparse.SUPPRESS)
    delete.set_defaults(run=cmd_delete)

    chat = commands.add_parser("open-chat", help=argparse.SUPPRESS)
    chat.add_argument("where", choices=("web", "desktop"))
    chat.set_defaults(run=cmd_open_chat)

    inspect = commands.add_parser("inspect", help=argparse.SUPPRESS)
    inspect.add_argument("id")
    inspect.set_defaults(run=cmd_inspect)

    check = commands.add_parser("check", help="report workspace state and warnings for a destination, as JSON; starts nothing")
    check.add_argument("id", help="handover ID")
    check.add_argument("--target", required=True, choices=PROVIDERS)
    check.add_argument("--surface", choices=("cli", "desktop"), default="cli")
    check.set_defaults(run=cmd_check)

    start = commands.add_parser("launch", help="review, approve and open the chosen application")
    start.add_argument("id", help="handover ID or session ID; the start of either is enough")
    start.add_argument("--target", required=True, choices=PROVIDERS,
                       help=f"destination application (supported now: {', '.join(COMMANDS)})")
    start.add_argument("--surface", choices=("cli", "desktop"), default="cli",
                       help="cli (default), or desktop: opens the application, you send the prompt")
    start.add_argument("--force-busy", action="store_true", help="launch even if another session seems to be working in this workspace")
    start.add_argument("--approved-sha256", metavar="DIGEST", help=argparse.SUPPRESS)
    start.add_argument("--approved-sensitive", action="store_true", help=argparse.SUPPRESS)
    start.set_defaults(run=cmd_launch)
    return parser


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="replace")
    args = build_parser().parse_args(argv)
    try:
        return args.run(args)
    except BridgeError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    except (KeyboardInterrupt, EOFError):
        print("\nCancelled.", file=sys.stderr)
        return 130


if __name__ == "__main__":
    sys.exit(main())
