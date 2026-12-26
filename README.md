<div align="center">

<img src="desktop/build/icon.svg" width="88" alt="">

# AI Bridge

**Switch AI assistants. Keep your context. Continue your work.**

[Download](https://github.com/fareedfauzi/ai-bridge/releases) · [Quick start](#quick-start) · [User guide](docs/USER-GUIDE.md) · [Changelog](CHANGELOG.md)

</div>

![The Sessions page with sessions of four AI coding applications](docs/images/sessions.png)

AI Bridge finds the sessions that your AI coding applications already keep on your computer. It turns one into a
readable **handover**, which you review and approve, and starts a new session with it in another application.
Everything runs locally: there is no account, server or telemetry.

## What it solves

- **An assistant stopped halfway.** Usage limit, crash or closed window: recover the requests, changes and open tasks from
  what it saved. The original application does not need to run or respond.
- **You want a second opinion.** Have a different assistant audit the work, with the evidence but without repeating the story.
- **You use several assistants.** Plan in one, implement in another, review in a third, without copying chats by hand.

## Features

- **One list of sessions** from Claude Code, Codex, Antigravity and OpenCode, with search, filters and an activity badge.
- **Four purposes:** continue unfinished work, start the next task, review independently, or follow your own instructions.
- **Choose the context:** requests, tasks, files, commands, conversation, Git state and your own documents, with a size estimate.
- **Review before anything is sent.** You approve the exact text for one destination. Any edit cancels the approval.
- **Common credential formats are masked.** This is best-effort, so your review still matters.
- **Workflows:** reusable stages with any role in any application. You start each stage yourself.
- **Import and export** for chat applications such as ChatGPT, by copy and paste.
- **Organize:** rename, hide, archive and remap projects and sessions in AI Bridge without changing the originals.

| Review and approve | Workflows |
|---|---|
| ![A handover preview with its approval box](docs/images/preview.png) | ![The Workflows page](docs/images/workflows.png) |

## How it works

```mermaid
flowchart LR
    A[Saved session] --> C[Prepare handover]
    B[Instructions and documents] --> C
    C --> D[Review and approve]
    D --> E[CLI: starts automatically]
    D --> F[Desktop app: you send the prompt]
    D --> G[Chat app: you copy and paste]
```

## Compatibility

### Applications

| Application | Read sessions | Hand over to its CLI | Hand over to its desktop app |
|---|---|---|---|
| Claude Code / Claude Desktop | Yes | Automated | Assisted, Windows only |
| Codex CLI / Codex Desktop | Yes | Automated | Assisted, Windows only |
| Antigravity CLI / Desktop | Yes | Automated | Assisted, Windows only |
| OpenCode CLI / Desktop | Yes | Automated | Assisted, Windows only |
| ChatGPT and other chat applications | No | – | Manual export and import |

- **Automated:** after your approval, AI Bridge opens the CLI in a new terminal with the handover.
- **Assisted:** AI Bridge opens the application and copies the prompt. You check the folder and send it yourself.
- **Manual:** you copy the text to the chat application, and bring its answer back as instructions.

Ordinary ChatGPT conversations are not Codex coding sessions, and AI Bridge cannot read them. Any application can take any
role, within its own abilities. A CLI launch confirms that the program started, not that it read the handover.
On Windows, continuing in the interactive window was checked with Claude Code and OpenCode. For the Codex and Antigravity
CLIs, only the launch was.

### Platforms

| Platform | Packages | Status |
|---|---|---|
| Windows x64 | Installer, portable EXE | **Supported.** Tested with real applications |
| Linux x64, ARM64 | AppImage, DEB | Experimental. Builds in CI; not tested with real AI applications |
| macOS ARM64, x64 | DMG, ZIP | Experimental. Builds in CI; not notarized or tested with real AI applications |

Linux and macOS packages are not part of the release yet. You can [build them](#build-from-source).

## Install

Download from [Releases](https://github.com/fareedfauzi/ai-bridge/releases). Python and Node.js are not needed. Git is
used, if installed, to describe your project.

| File | Use |
|---|---|
| `AI-Bridge-<version>-Setup-x64.exe` | Installer, for one user without administrator rights or for all users |
| `AI-Bridge-<version>-Portable-x64.exe` | Runs without installing; starts more slowly because it unpacks first |

The files are **not code-signed**, so Windows may warn about an unknown publisher or block them. Compare the checksum with
`SHA256SUMS.txt` from the same release:

```powershell
Get-FileHash .\AI-Bridge-0.1.0-Setup-x64.exe
```

If it differs, or your organization does not allow unsigned software, do not run the file. You can read and
[build the source](#build-from-source) instead.

## Quick start

1. Open AI Bridge. Your saved sessions are listed on the **Sessions** page.
2. Select a session and choose **Hand over**.
3. Choose the destination, the purpose and the context, and add instructions if you have any.
4. Choose **Prepare preview** and read the text. Edit it if needed.
5. Tick the approval box and start. Check that the first reply describes your work.

## Examples

**Continue interrupted development.** Codex stopped in the middle of a feature. Hand its session to Claude Code CLI with the
purpose *Continue*. The handover holds your requests, the changed files, failed commands and the last messages.

<img width="1700" height="1070" alt="mermaid-diagram (1)" src="https://github.com/user-attachments/assets/7d3fda8c-68e8-448f-b33c-c176241560eb" />

**Independent audit.** Hand a finished session to another application with the purpose *Review* and only the
workspace state and requests. The default instructions ask it to inspect and report without changing files.

**Your own workflow.** Create stages such as *Plan* (ChatGPT, by export), *Implement* (Codex), *Audit* (Antigravity) and *Fix*
(Claude Code). Each stage prefills the next handover, and you can change everything before it starts.

The same is possible from a [command line](docs/USER-GUIDE.md#command-line).

## Privacy and security

- AI Bridge makes no network requests of its own. After you approve, **the destination application sends what it reads to its
  provider**.
- Session stores are opened read-only. The one exception is *Delete permanently*, which runs the application's own delete
  command after you type `delete`.
- Handovers can contain source code and private conversations. They stay on your computer until you delete them.
- Destination applications keep their own permissions. Some edit files or run commands without asking, and some add their own
  context, such as `CLAUDE.md`, `AGENTS.md` or skills, which the preview cannot show.

See [SECURITY.md](SECURITY.md) for details and for reporting a vulnerability.

## Known limitations

- The session formats are undocumented, and an update of an application can break reading them.
- Masking of credentials misses some formats.
- Work that was never saved to disk, and hidden reasoning, cannot be recovered.
- Only Claude Code and Antigravity CLI report open sessions. For others, activity is an estimate.
- Desktop applications are detected on Windows only.

The [user guide](docs/USER-GUIDE.md#what-to-know-before-relying-on-it) has the full list and the tested versions.

## Build from source

You need Node.js 22.13 or newer and Python 3.11. Run these in `desktop`, after `npm ci`:

```bash
npm run build:win
npm run build:linux
npm run build:mac
```

Each must run on its own operating system and processor type. Guides: [Windows](docs/build/WINDOWS.md),
[Linux](docs/build/LINUX.md), [macOS](docs/build/MACOS.md).

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md). AI Bridge is under the [MIT License](LICENSE); bundled components are listed in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). It is an independent project, not affiliated with Anthropic, OpenAI,
Google or OpenCode.
