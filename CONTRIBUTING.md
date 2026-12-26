# Contributing

Bug reports, fixes and tested reports from Linux and macOS are welcome. For a larger change, open an issue first.

## Never share real data

Handovers, transcripts and session databases contain private code and conversations. Do not attach them to issues or use them
as test data. Tests use synthetic sessions only; extend `tests/support.py` and `desktop/tests/fixture.py` instead.

## Set up

Follow the guide for [Windows](docs/build/WINDOWS.md), [Linux](docs/build/LINUX.md) or [macOS](docs/build/MACOS.md).

| Folder | Content |
|---|---|
| `ai_bridge/` | The engine, in Python 3.11 with the standard library only. One module per application reads its sessions |
| `desktop/electron/` | The main process, which checks every request and runs the engine |
| `desktop/src/` | The interface, in React and TypeScript |
| `desktop/build/` | Packaging |
| `tests/`, `desktop/tests/` | Tests |

## Before a pull request

```bash
python -m unittest                 # in the repository folder
npm run typecheck && npm test      # in desktop
npm run test:app                   # in desktop; drives the real window with mocked destinations
```

- Keep changes small, and the engine free of pip packages.
- Provider data stays read-only. Text from a session is untrusted: never put it on a command line or show it as HTML.
- After changing npm dependencies that reach the application, run `npm run notices`.
- Describe changes that users notice in `CHANGELOG.md`.

## Releases

CI tests and builds, but publishes nothing. A maintainer releases by hand:

1. Set the version in `ai_bridge/__init__.py`, `desktop/package.json`, `desktop/package-lock.json` and `CHANGELOG.md`. A test compares them.
2. Wait for CI on `main`, download its packages and test them on the platform they are for.
3. Tag the commit `v<version>` and create a GitHub Release with the tested packages, `SHA256SUMS.txt`, `LICENSE` and
   `THIRD-PARTY-NOTICES.md`.

Contributions are accepted under the [MIT License](LICENSE).
