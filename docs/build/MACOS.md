# Build on macOS

Result: DMG and ZIP for ARM64 (Apple Silicon) or x64 (Intel). **Experimental:** CI builds and starts the application with
synthetic sessions and a mocked CLI. It has not been used with real AI applications.

## Prerequisites

- Xcode Command Line Tools: `xcode-select --install`
- Node.js 22.13 or newer, for your Mac's own processor
- [Python 3.11](https://www.python.org/downloads/), for the same processor. Set `AI_BRIDGE_PYTHON` if `python3.11` is not on PATH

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
npm run build:mac            # for this Mac's processor
npm run build:mac:arm64      # the same, but stops on another processor
npm run build:mac:x64
```

The results are in `desktop/release`: `AI-Bridge-<version>-mac-<architecture>.dmg`, the same as `.zip`, and `SHA256SUMS.txt`.

## Signing and notarization

The build has only an ad-hoc signature, which Apple Silicon needs to run a program at all. It does not identify a publisher, and
the application is not notarized, so Gatekeeper stops copies downloaded from the internet. Distributing it properly needs an
Apple Developer ID certificate, the hardened runtime and notarization, which are not set up. Build it yourself, or wait
for a notarized release. Do not turn Gatekeeper off or remove quarantine marks to get around this.

## Use

- A CLI opens in Terminal.
- Desktop applications are not detected, so only CLI destinations and chat exports are offered.

## Troubleshooting

| Problem | Solution |
|---|---|
| A CLI is not found | AI Bridge searches PATH, `~/.local/bin`, `~/.opencode/bin` and the Homebrew folders. Otherwise set `AI_BRIDGE_CLAUDE_EXE` or the same variable for another application |
| "must be built on mac arm64" | Node.js runs under Rosetta. Install the ARM64 version |
