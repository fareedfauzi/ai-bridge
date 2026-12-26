#!/usr/bin/env bash
# Builds the AppImage and DEB in desktop/release. Run it on Linux (x86-64 or ARM64) or in WSL.
# Needs Node.js and Python 3.11. Set AI_BRIDGE_PYTHON to the full path of a Python 3.11 to choose one.
set -euo pipefail

fail() { echo "error: $*" >&2; exit 1; }
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
[ "$(uname -s)" = "Linux" ] || fail "this script builds on Linux only. On Windows use build-windows.bat, on macOS npm run build:mac."
for tool in node npm tar; do
  # In WSL, the Windows npm may be on PATH. It would install Windows packages.
  case "$(command -v "$tool" || true)" in
    "") fail "$tool was not found. Install it first." ;;
    /mnt/*) fail "$tool is the Windows version. Install Node.js inside Linux." ;;
  esac
done
node -e 'const [a, b] = process.versions.node.split("."); process.exit(a > 22 || (a == 22 && b >= 13) ? 0 : 1)' 2>/dev/null ||
  fail "Node.js 22.13 or newer is needed, and $(command -v node) is older or cannot run here. WSL 1 cannot run every version; WSL 2 can."
export AI_BRIDGE_PYTHON="${AI_BRIDGE_PYTHON:-python3.11}"
"$AI_BRIDGE_PYTHON" -c 'import sys, venv, ensurepip; sys.exit(sys.version_info[:2] != (3, 11))' 2>/dev/null ||
  fail "Python 3.11 with its venv module was not found. Install python3.11 and python3.11-venv, or set AI_BRIDGE_PYTHON."

# A separate folder keeps Linux packages apart from Windows ones, and is much faster than /mnt/c in WSL.
work=$(mktemp -d "${TMPDIR:-/tmp}/ai-bridge-build.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
tar -C "$root" --exclude=./desktop/node_modules --exclude=./desktop/release --exclude=./desktop/dist --exclude=./desktop/.engine \
  --exclude=__pycache__ -cf - ./ai_bridge ./desktop ./LICENSE ./THIRD-PARTY-NOTICES.md | tar -C "$work" -xf -

cd "$work/desktop"
npm ci --no-audit --no-fund
npm run build:linux

mkdir -p "$root/desktop/release"
cp release/AI-Bridge-*.AppImage release/AI-Bridge-*.deb "$root/desktop/release/"
cp release/SHA256SUMS.txt "$root/desktop/release/SHA256SUMS-linux.txt"
cat release/SHA256SUMS.txt
echo "Done: $root/desktop/release"
