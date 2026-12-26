# Build on Windows

Result: installer and portable EXE for x64. This is the supported platform.

## Prerequisites

- Windows 10 or 11, x64
- [Node.js](https://nodejs.org/) 22.13 or newer
- [Python 3.11](https://www.python.org/downloads/) exactly, because the engine is bundled with it
- Git

If Python 3.11 is not the `python` on PATH, set `AI_BRIDGE_PYTHON` to the full path of its `python.exe`.

## Install, run and test

```powershell
git clone https://github.com/fareedfauzi/ai-bridge.git
cd ai-bridge\desktop
npm ci
npm run dev          # start from source
npm run typecheck
npm test
npm run test:app     # real window, synthetic sessions, mocked destinations; close "npm run dev" first
cd ..
python -m unittest
```

## Package

```powershell
cd desktop
npm run build:win
```

Or double-click `build-windows.bat`. The results are in `desktop\release`:

- `AI-Bridge-<version>-Setup-x64.exe`
- `AI-Bridge-<version>-Portable-x64.exe`
- `SHA256SUMS.txt`

`npm run build:installer` and `npm run build:portable` make only one of them. `npm run test:package` installs, runs, updates and
uninstalls the result with synthetic sessions. It refuses to run if AI Bridge is already installed.

## Signing

The files are unsigned, so SmartScreen may warn, and managed computers may block them. Signing needs a code-signing certificate;
electron-builder can use one through its [documented settings](https://www.electron.build/). Never commit a certificate or
its password. Do not disable Windows security features to run a build.

## Troubleshooting

| Problem | Solution |
|---|---|
| "The engine is built with Python 3.11" | Set `AI_BRIDGE_PYTHON` and delete `desktop\.engine` |
| "Port 5173 is in use" | Close the running `npm run dev` |
| Files in `release` are locked | Close the AI Bridge that runs from there |
