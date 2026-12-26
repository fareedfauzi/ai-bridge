# Security

## Reporting a vulnerability

Report it privately through [GitHub security advisories](https://github.com/fareedfauzi/ai-bridge/security/advisories/new),
not in a public issue. Describe the steps with synthetic data; do not send real handovers, transcripts or credentials.
Only the latest release receives fixes. This is a small project without a guaranteed response time.

## What AI Bridge protects

- It has no server and makes no network requests of its own.
- Session stores are opened read-only. Deleting a session runs the owning application's command after confirmation.
- Recovered text is treated as untrusted. It is written to a file, shown as plain text and never put on a command line.
- Approval covers the exact text and one destination. Both the main process and the engine check it.
- The window is sandboxed, without Node.js access, and can only make a fixed set of checked requests.

## What it does not protect

- **Masking is best-effort.** Review every handover for secrets.
- **Handovers are stored unencrypted** in your user profile until you delete them.
- **After approval, the destination is in control.** It sends what it reads to its provider and follows its own permissions,
  which may allow editing files or running commands without asking, even outside the project folder.
- **A handover can carry hostile instructions** that were in the original session. It tells the receiver to treat history as
  evidence, but no model is certain to obey.
- **The destination may add context you did not review**, such as global instruction files, skills and memories, even for a
  project that seems isolated. Tests with real applications should use a separate home folder and a project outside your
  profile; `tests/isolation.py` helps with this.
- **Packages are not signed with a publisher certificate** and have had no independent security review. Compare the published checksums, and do
  not turn off your operating system's protections to run them.
