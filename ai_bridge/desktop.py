"""What each installed application can do, and how to open the desktop ones.

No desktop application here confirms that it received a prompt, so every desktop
handover is assisted: the prompt goes on the clipboard and the user sends it.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from dataclasses import asdict, dataclass
from pathlib import Path
from urllib.parse import quote, urlencode

try:
    import winreg
except ImportError:  # not Windows
    winreg = None

from .models import PROVIDERS, BridgeError

AUTOMATED = "automated"
ASSISTED = "assisted"
UNSUPPORTED = "unsupported"

_PACKAGES = r"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages"
_UNINSTALL = r"Software\Microsoft\Windows\CurrentVersion\Uninstall"


@dataclass(frozen=True)
class DesktopApp:
    name: str
    level: str
    steps: str  # what the user has to do once it is open
    limitation: str
    package: str = ""  # Microsoft Store style: "Name_*__publisher"
    installed_name: str = ""  # classic installer: how its uninstall entry starts
    link: str = ""  # URI that opens a new session with the message box filled in
    folder_key: str = ""
    prompt_key: str = ""


DESKTOP = {
    "claude": DesktopApp(
        "Claude Desktop", ASSISTED, package="Claude_*__pzs8sxrjxfjjc",
        link="claude://code/new", folder_key="folder", prompt_key="q",
        steps="Check that a new Code session shows the workspace above. If the message box is empty, paste the prompt. Then send it.",
        limitation="Its link should open the folder and fill in the prompt, but that is not verified yet. It never sends it."),
    "codex": DesktopApp(
        "Codex Desktop", ASSISTED, package="OpenAI.Codex_*__2p2nqsd0c76g0",
        link="codex://threads/new", folder_key="path", prompt_key="prompt",
        steps="Check that a new chat shows the workspace above. If the message box is empty, paste the prompt. Then send it.",
        limitation="Its documented link should open the folder and fill in the prompt, but that is not verified yet. "
                   "It never sends it."),
    "antigravity": DesktopApp(
        "Antigravity Desktop", ASSISTED, installed_name="Antigravity ",
        steps="Start a new conversation, choose the workspace above (Add Folder), paste the prompt and send it.",
        limitation="No documented way to open a folder or pass a prompt on Windows. Only the application is opened."),
    "opencode": DesktopApp(
        "OpenCode Desktop", ASSISTED, installed_name="OpenCode ",
        steps="Open the workspace above (Add project), start a new session, paste the prompt and send it.",
        limitation="Its links are ignored by the current layout (tested with 1.18.29). Only the application is opened."),
}


@dataclass
class Installed:
    version: str
    executable: Path | None  # None for packaged applications, which are opened by link


def _subkeys(root: int, path: str) -> list[str]:
    try:
        with winreg.OpenKey(root, path) as key:
            return [winreg.EnumKey(key, index) for index in range(winreg.QueryInfoKey(key)[0])]
    except OSError:
        return []


def _value(root: int, path: str, name: str) -> str:
    try:
        with winreg.OpenKey(root, path) as key:
            return str(winreg.QueryValueEx(key, name)[0])
    except OSError:
        return ""


def find_desktop(provider: str) -> Installed | None:
    """Find an installed desktop application from Windows' own records."""
    app = DESKTOP[provider]
    if winreg is None:
        return None
    if app.package:
        name, publisher = app.package.split("*")
        versions = [full[len(name):].split("_")[0] for full in _subkeys(winreg.HKEY_CURRENT_USER, _PACKAGES)
                    if full.startswith(name) and full.endswith(publisher)]
        if versions:
            newest = max(versions, key=lambda v: [int(n) for n in re.findall(r"\d+", v)])
            return Installed(newest, None)
        return None
    for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        for entry in _subkeys(root, _UNINSTALL):
            path = f"{_UNINSTALL}\\{entry}"
            version = _value(root, path, "DisplayVersion")
            if version and _value(root, path, "DisplayName") == f"{app.installed_name}{version}":
                executable = Path(_value(root, path, "DisplayIcon").rsplit(",", 1)[0].strip('"'))
                if executable.is_absolute() and executable.suffix.lower() == ".exe" and executable.is_file():
                    return Installed(version, executable)
    return None


def session_link(provider: str, workspace: Path, prompt: str) -> str:
    """The link that opens a new session, with every value percent-encoded."""
    app = DESKTOP[provider]
    if not workspace.is_absolute() or str(workspace).startswith("\\\\"):
        raise BridgeError(f"{app.name} can only be given a folder on a local drive. "
                          f"Use the CLI instead: --target {provider} --surface cli")
    return f"{app.link}?{urlencode({app.folder_key: str(workspace), app.prompt_key: prompt}, quote_via=quote, safe='')}"


def copy_text(text: str) -> bool:
    """Put text on the clipboard. False if Windows refused."""
    clip = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "clip.exe"
    try:
        return subprocess.run([str(clip)], input=text.encode("utf-16"), timeout=10).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def open_desktop(provider: str, installed: Installed, workspace: Path, prompt: str) -> None:
    """Ask Windows to open the application. Success only means that Windows accepted the request."""
    target = session_link(provider, workspace, prompt) if DESKTOP[provider].link else str(installed.executable)
    try:
        os.startfile(target)
    except OSError as error:
        raise BridgeError(f"{DESKTOP[provider].name} could not be opened: {error.strerror or error}") from error


# --- Capability report -----------------------------------------------------


@dataclass
class Capability:
    provider: str
    surface: str  # "cli" or "desktop"
    name: str
    installed: bool
    version: str | None  # known for desktop applications only
    source_available: bool
    sessions: int  # top-level sessions; shared stores count for both surfaces
    destination_available: bool
    handover: str  # AUTOMATED, ASSISTED or UNSUPPORTED
    limitation: str


_CLI_LIMITS = {
    "claude": "",
    "codex": "Its interactive window has not been checked yet, only non-interactive runs.",
    "antigravity": "Continuing in its own window has not been checked yet. It may act without asking.",
    "opencode": "It starts at once and acts without asking unless you changed its settings.",
}


def capabilities() -> list[dict]:
    """Every provider and surface, as plain data for the command line and the future GUI."""
    from .launch import find_agent  # these two import this module's neighbours
    from .sources import SOURCES

    report = []
    for provider, name in PROVIDERS.items():
        counts = {"desktop": 0, "cli": 0}
        for session in SOURCES[provider].list_sessions()[0]:
            for surface, key in (("desktop", "app"), ("cli", "cli")):
                counts[surface] += key in session.surface.split("/") and not session.is_subagent
        try:
            find_agent(provider)
            has_cli = True
        except BridgeError:
            has_cli = False
        app = DESKTOP[provider]
        installed = find_desktop(provider)
        report.append(Capability(provider, "desktop", app.name, installed is not None, installed and installed.version,
                                 counts["desktop"] > 0, counts["desktop"],
                                 installed is not None and app.level != UNSUPPORTED, app.level, app.limitation))
        report.append(Capability(provider, "cli", name if provider == "claude" else f"{name} CLI", has_cli, None,
                                 counts["cli"] > 0, counts["cli"], has_cli, AUTOMATED, _CLI_LIMITS[provider]))
    return [asdict(item) for item in report]


def open_chat(where: str) -> str:
    """Open ChatGPT and nothing more: no text is passed to it."""
    if where == "web":
        if os.name == "nt":
            os.startfile("https://chatgpt.com/")
        else:
            opener = "/usr/bin/open" if sys.platform == "darwin" else "xdg-open"
            try:
                subprocess.Popen([opener, "https://chatgpt.com/"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except OSError as error:
                raise BridgeError("The browser could not be opened. Go to https://chatgpt.com/ yourself.") from error
        return "ChatGPT Web"
    if find_desktop("codex") is None:  # one application holds both ChatGPT and Codex
        raise BridgeError("ChatGPT Desktop was not found on this computer. Open ChatGPT Web instead.")
    os.startfile(f"shell:AppsFolder\\{DESKTOP['codex'].package.replace('_*__', '_')}!App")
    return "ChatGPT Desktop"
