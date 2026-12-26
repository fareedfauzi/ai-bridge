# Changelog

Notable changes to AI Bridge. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions
follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-26

First public release, for Windows x64.

### Added

- Reads saved coding sessions of Claude Code, Codex, Antigravity and OpenCode, from their command lines and desktop applications.
- Handovers to continue work, start the next task, review independently or follow custom instructions, with a choice of context.
- Automated start of the Claude Code, Codex, Antigravity and OpenCode command lines, and assisted handover to their desktop applications.
- Preview with editing, and approval of the exact text for one destination.
- Best-effort masking of common credential formats, and a warning when another session may be working in the same folder.
- Workflows with editable stages and roles that work with any application.
- Import of outside instructions and documents, and export of context for chat applications such as ChatGPT.
- Activity badges for sessions and projects, marked as confirmed or estimated.
- Renaming, hiding, archiving and folder remapping inside AI Bridge, with bulk actions and undo.
- Permanent deletion of a single Codex, OpenCode or Antigravity CLI session through that application's own command.
- Desktop application in light and dark themes, and a command line for the same engine.
- Windows installer and portable application that include their own Python.
- Build configuration for Linux (AppImage, DEB) and macOS (DMG, ZIP). These are experimental and not part of this release.

### Known limitations

- The Windows files are not code-signed.
- Desktop applications are detected on Windows only.

[Unreleased]: https://github.com/fareedfauzi/ai-bridge/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/fareedfauzi/ai-bridge/releases/tag/v0.1.0
