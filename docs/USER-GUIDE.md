# User guide

The [README](../README.md) introduces AI Bridge. This page is the reference for the command line and the desktop application.

## Command line

The command line needs Python 3.11 and a copy of the source code, but no pip packages. Run these from the repository folder, in a normal terminal:

```powershell
python -m ai_bridge list                       # find the session
python -m ai_bridge prepare <session-id>       # write a handover file; starts nothing
python -m ai_bridge launch <id> --target codex # review, approve, open the destination
```

Intentional handover examples:

```powershell
python -m ai_bridge prepare <session-id> --purpose review
python -m ai_bridge prepare <session-id> --purpose next-task --instructions-file .\next-phase.md
python -m ai_bridge prepare <session-id> --purpose custom --instructions "Audit this implementation."
python -m ai_bridge prepare <session-id> --sections workspace,requests,files,conversation
# No session: outside instructions and documents are the context
python -m ai_bridge prepare --workspace C:\Projects\shop --purpose next-task --instructions-file .\plan.md --instructions-from chatgpt-web --document .\architecture.md
# Context for a chat application, which you copy there yourself
python -m ai_bridge prepare <session-id> --purpose review --role Reviewer --document .\audit-report.md --export
```

| Command | Options |
|---|---|
| `list` | `--provider antigravity\|codex\|claude\|opencode`, `--surface cli\|desktop`, `--project TEXT`, `--session ID`, `--limit N`, `--include-subagents` |
| `prepare` | Session ID, or none with `--workspace`. `--document FILE` (repeat), `--instructions-from manual\|chatgpt-web\|chatgpt-desktop\|other-ai`, `--role NAME`, `--role-description TEXT`, `--expected-output TEXT`, `--export`, `--purpose continue\|next-task\|review\|custom`, `--instructions TEXT` or `--instructions-file FILE`, `--sections LIST`, `--max-chars N`, `--no-tools`, `--provider NAME`, `--workspace FOLDER`, `--json` |
| `apps` | `--json`. Shows each installed application and what it supports |
| `history` | `--json`, `--limit N`. Lists prepared handovers for the desktop UI |
| `check` | Handover ID, `--target`, `--surface`. Workspace state and warnings as JSON for the desktop application; starts nothing |
| `delete` | `--provider NAME`, `--check`. Permanently deletes one session in its own application, after you type `delete` |
| `launch` | `--target claude\|codex\|antigravity\|opencode` (required), `--surface cli\|desktop` (default `cli`), `--force-busy` |

- `prepare` accepts the short ID that `list` prints. Add `--provider` if two applications use the same ID. Use `--workspace` if the project has moved.
- Completed and successful sessions can be handed over; interruption is not required. `review` defaults to inspection and
  reporting without changes. `next-task` and `custom` require new instructions.
- New instructions are a distinct **Current task** section. Recovered requests, conversation, workspace state and tool
  records remain labelled historical context. The displayed token estimate covers the combined document.
- `--instructions` accepts multiline shell input. `--instructions-file` reads UTF-8 Markdown or text. The final handover
  stays editable during review; any edit invalidates an earlier approval.
- `--sections` chooses from `workspace,requests,tasks,files,activity,checkpoint,summary,conversation`. `summary` is
  the last answer, such as a completion summary or an audit report; it is left out if `conversation` is chosen.
- `--document` accepts up to 20 text files of at most 1 MB each. It refuses folders, network paths, binary files and files
  that usually hold credentials. Instructions are never shortened. A document that does not fit is shortened, and both
  the command and the document say so.
- `--no-tools` leaves out everything derived from tool calls: commands, output, file lists, task lists and checkpoints.
- `launch` takes a handover ID, a session ID, or the start of either. It asks if several handovers match, offers to
  prepare one if there is none, and warns if the session has changed since.
- One handover can be launched to more than one destination, but not back to the application it came from; resume the
  session there instead.
- `launch` will not start anything until you have viewed the file and typed `yes`. You can edit it first, in Notepad on Windows.
- `launch` checks for other sessions in, above or below the same folder, whichever destination you chose. It stops if one
  is confirmed open and seems to be working. `--force-busy` overrides this.
- After a launch, check that the destination's first reply describes the work. AI Bridge can only see that the program
  started, not that it read the handover.
- `--surface desktop` is an **assisted** handover. After you approve, AI Bridge copies the prompt, opens the application and
  tells you what to do. Nothing is delivered until you send the prompt yourself. For Claude and Codex it also uses a link
  that should select the folder and fill in the prompt, which can replace unsent text in a new message. For Antigravity
  and OpenCode you choose the folder and paste.
- It never switches to the CLI by itself if a desktop application is missing.

Handovers are stored in `%LOCALAPPDATA%\AI Bridge\handovers\<handover-id>\` on Windows and `~/.local/share/AI Bridge/handovers/` on Linux and macOS. They can contain source code and
private conversation text, and are kept until you delete the folder.

## Desktop application

The [README](../README.md#install) explains the packages and how to check them.

- **Pages:** Sessions (search, provider, surface and project filters), Projects, Workflows, Handovers, Providers and Settings.
- **Handover:** choose the destination, CLI or Desktop, purpose, instructions and context, then prepare, review, approve
  and start. A CLI starts automatically. A desktop application is assisted: you send the prompt yourself.
- **Approval** covers the exact text and one destination, and works once. Editing the text, changing the destination or
  preparing again cancels it. The main process and the engine both check it, not only the window.
- **Data:** handovers stay in `%LOCALAPPDATA%\AI Bridge\handovers`, shared with the command line. Window settings are in
  `%APPDATA%\AI Bridge`. Updating or uninstalling removes neither.

### Workflows, documents and chat applications

A **workflow** is an ordered list of stages that you start one at a time; AI Bridge never runs one by itself. A stage
holds defaults for a handover: role, preferred application, purpose, context, instructions, expected input and result.
You can change everything again before preparing.

- **Any role, any application.** Roles are Architect, Planner, Prompt engineer, Programmer, Auditor, Reviewer, Tester,
  Researcher, Documentation writer and your own. A role only tells the receiver what you want.
- **Defaults:** Plan and implement, Independent audit, Review findings, Corrective implementation and Continue interrupted
  work name no application. "My development workflow" is an example with preferences. Edit, duplicate or reset any of them.
- **A preferred application is never replaced for you.** If it is missing or is where the session came from, the page says so.
- **Context:** a session, chosen documents, or both. Documents and instructions alone are usually the smallest. The page
  shows the size of each part, and what was left out or shortened.
- **Import external instructions** takes text from the clipboard, a file or typing, for example a prompt from ChatGPT. The
  clipboard is read only when you click.
- **Export context** prepares text for a chat application. After approval, copy it with or without a prompt, or save it.
  "Open ChatGPT" only opens it: nothing is submitted, and what you paste goes to that company. A chat application cannot
  read or change your workspace.
- **From menus:** sessions, projects and handovers offer review, new task, documents, export, correction and reuse directly.

Workflows and roles are stored with the settings below. AI Bridge does not read ChatGPT conversations, cookies or accounts.

### Organising projects and sessions

AI Bridge shows a confidence-aware activity badge for every session and project. **Working now** and **Open, idle**
are shown only when the owning application confirms them. **Possibly active** means the session changed in the last
ten minutes but cannot be confirmed live; **No recent activity** means it remains resumable but has not changed
recently. The desktop app refreshes these lightweight checks every 15 seconds while its window is visible.

Claude Code supplies confirmed busy/idle state. Antigravity CLI can confirm active sessions. Codex, OpenCode and
Antigravity Desktop currently provide recent-activity estimates because they do not expose a dependable live
session-to-process mapping.

Each row has a checkbox and a three-dot menu, which also opens on right-click.

- **Rename** changes the name shown in AI Bridge. The original title or folder name is kept and still found by search.
- **Hide and Archive** move items out of the normal view, into the Hidden or Archived view. Both work the same way; use
  Archive for finished work. **Restore** brings them back.
- **A hidden or archived project** takes its sessions with it, including new ones. Restoring it leaves sessions you hid or
  archived yourself as they were. You can also restore one session while its project stays hidden.
- **Remap workspace** gives a project another folder for handovers, for example after you moved it. The original stays on
  record, and the handover names both.
- **Select several:** tick rows, or Shift-click for a range. The checkbox above the list selects every result of the
  current filter, including rows further down, and nothing else. Changing the filter clears the selection. Bulk actions
  ask first. The last change can be undone for a few seconds.

**All of this affects AI Bridge only.** It does not delete or rename anything in Claude Code, Codex, Antigravity or OpenCode, or
any project folder. Those applications list and resume every session as before. Existing handovers stay available. The
command line ignores these settings and lists everything.

### Deleting a session permanently

**Delete permanently…** in a session's menu is the one action that changes a native history. AI Bridge runs the owning
application's own delete command and never removes its files itself. It works for one session at a time, needs you to
type `delete`, and cannot be undone.

| Application | Deletion |
|---|---|
| Codex Desktop and CLI | Yes, for both, because they share their sessions |
| OpenCode Desktop and CLI | Yes, for both, with the sessions started from it. A copy from before an OpenCode upgrade stays and is still listed |
| Antigravity CLI | Yes, but Antigravity leaves its readable log of the conversation in its `brain` folder |
| Antigravity Desktop | No. Its command covers only CLI conversations |
| Claude Code Desktop and CLI | No. Its `purge` command deletes everything of a whole project |

It is refused if the session was used in the last ten minutes, or if any OpenCode session was interrupted, because
OpenCode could then continue it on its own. Handovers made from a deleted session stay and can contain its text.

### Where these settings are kept

They are in `library.json`, beside the `handovers` folder. If the file is damaged, AI Bridge keeps a copy, says so and
shows everything again.

## What to know before relying on it

- **Redaction is best-effort.** It masks common credential formats and will miss others. Your review is the real
  check. After you approve, the destination sends what it reads to its provider (Anthropic, OpenAI, Google, or whichever one OpenCode is set to use).
- **The handover is evidence, not truth.** Assistant messages and "done" steps are the source agent's claims. If no task
  list was recorded, the file says the remaining work is unknown.
- **Antigravity may not ask before acting.** It asks you to trust the folder first. After that its own mode applies. Its
  `auto` mode, the default when tested, edited files, ran a command and wrote outside the workspace without
  asking. Check the mode at the bottom of its window before you accept. AI Bridge never passes flags that change it.
- **OpenCode does not ask by default.** Unless you changed its settings, it edits files and runs commands without asking,
  even outside the workspace, and starts on the handover as soon as it opens. It can also load your global `CLAUDE.md`
  and send it to its model provider, along with the names and descriptions of skills it finds in the home folder or in any
  folder above the project.
- **The preview is not everything the destination sends.** You review the handover file. The application can add its own
  context, such as `CLAUDE.md`, `AGENTS.md`, skills and memories, and AI Bridge cannot see or filter that.
- **OpenCode can resume by itself.** If a session was cut off, OpenCode may continue it the next time it starts, in the
  same folder. `prepare` notes when a session is marked for this. Stop it there before continuing elsewhere.
- **A workspace is a starting folder, not a boundary.** Any of these agents may read or change files outside it, depending
  on its own settings.
- **The busy check is not a lock.** `WARNING` means the application itself reports the session as open: Claude sessions,
  and conversations open in Antigravity CLI. `POSSIBLE` means only that a session was active here in the last ten
  minutes. Running Codex and OpenCode sessions and Antigravity App windows cannot be confirmed.
- **These storage formats are undocumented.** An update can break reading. An Antigravity store missing a required
  column is reported and skipped; if the Codex index is unusable, its session files are read directly. Tested with Antigravity 2.42.0, `agy` 1.6.4,
  Claude Code 2.1.356, Codex CLI 0.163.0, Codex Desktop sessions from 0.145 and 0.146, and OpenCode
  1.18.29, 1.19.1, 2.6.6 and 2.6.7.
- **Codex details.** In Desktop sessions, commands run from generated scripts may show an unknown result. Turns you undid
  are left out, but their commands and edits are listed because undoing a turn does not restore files. Codex does not
  record whether a session is running; `prepare` warns if it changed in the last two minutes or its last turn has no end.
- **Claude details.** `prepare` asks Claude Code whether the session is still open and warns if so. Requests on branches
  you rewound are left out, but commands and edits from them are listed. Sessions that were opened but never used are
  not shown. The workspace is the folder where the session was started.
- **OpenCode details.** Desktop and CLI share one database that does not record which one was used, so sessions show as
  `opencode app/cli`. Sessions copied over by an upgrade are listed once. Unused sessions are not shown.
- **Text not yet written to disk is lost.** Hidden reasoning is never included.
- **Provider data is opened read-only**, except when you delete a session. SQLite may still create or update its `-shm`/`-wal` sidecar files, as any
  reader does. The databases and transcripts are not changed.
- The destination may ask you to trust the folder or allow reading the handover. Answer in its window.

## Environment variables

| Variable | Purpose |
|---|---|
| `AI_BRIDGE_CLAUDE_EXE`, `AI_BRIDGE_CODEX_EXE`, `AI_BRIDGE_ANTIGRAVITY_EXE`, `AI_BRIDGE_OPENCODE_EXE` | Full path of the program if it is not found (`.cmd` wrappers are refused) |
| `AI_BRIDGE_HOME` | Store handovers under this folder instead |
| `ANTIGRAVITY_HOME`, `CODEX_HOME`, `CLAUDE_CONFIG_DIR` | Read these folders instead of `~\.gemini`, `~\.codex` and `~\.claude` |
| `XDG_DATA_HOME`, `OPENCODE_DB` | OpenCode's own settings for where its database is; followed when set |
