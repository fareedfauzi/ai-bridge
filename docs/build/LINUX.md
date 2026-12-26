# Build on Linux

Result: AppImage and DEB for x64 or ARM64. **Experimental:** CI builds and starts the packages with synthetic sessions and a
mocked CLI. They have not been used with real AI applications.

## Prerequisites

- Node.js 22.13 or newer, installed inside Linux
- Python 3.11 with `venv`. If your distribution has no `python3.11`, install one and set `AI_BRIDGE_PYTHON` to its full path
- Git

Build on the oldest distribution you want to support; packages need the same or a newer glibc. CI uses Ubuntu 22.04.

## Install, run and test

```bash
git clone https://github.com/fareedfauzi/ai-bridge.git
cd ai-bridge/desktop
npm ci
npm run dev
npm run typecheck && npm test
cd .. && python3.11 -m unittest
```

## Package

```bash
cd desktop
npm run build:linux          # for this computer's processor
npm run build:linux:x64      # the same, but stops on another processor
npm run build:linux:arm64
```

The results are in `desktop/release`: `AI-Bridge-<version>-linux-<architecture>.AppImage`, the same as `.deb`, and
`SHA256SUMS.txt`. In WSL, run `bash build-linux.sh` from the repository folder. It builds in a temporary folder, away from
the Windows packages.

To start a package with synthetic sessions: `node tests/smoke.mjs <full path of the program>`.

## Use

```bash
sudo apt install ./AI-Bridge-<version>-linux-amd64.deb
# or
chmod +x AI-Bridge-<version>-linux-x86_64.AppImage && ./AI-Bridge-<version>-linux-x86_64.AppImage
```

- Starting a CLI needs GNOME Terminal, Konsole, Xfce Terminal, kitty, Alacritty or xterm.
- Desktop applications are not detected, so only CLI destinations and chat exports are offered.
- Folder names that differ only in upper and lower case count as one project.

## Troubleshooting

| Problem | Solution |
|---|---|
| The AppImage reports a missing `libfuse.so.2` | Install your distribution's `libfuse2` package, or add `--appimage-extract-and-run` |
| The AppImage reports a sandbox problem | Use the DEB, which installs the sandbox helper. Do not turn the sandbox off |
| A CLI is not found | Set `AI_BRIDGE_CLAUDE_EXE`, `AI_BRIDGE_CODEX_EXE`, `AI_BRIDGE_ANTIGRAVITY_EXE` or `AI_BRIDGE_OPENCODE_EXE` to its full path |
| npm installs Windows packages in WSL | Install Node.js inside Linux |
