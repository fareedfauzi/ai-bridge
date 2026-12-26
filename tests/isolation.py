"""Isolation for tests that run a real provider application on a synthetic project.

A temporary data folder is not enough. Applications also read instructions and
skills from the home folder and from every folder above the project, and may send
them to a hosted model.
"""

import os
from pathlib import Path

INSTRUCTIONS = ("CLAUDE.md", "CLAUDE.local.md", "AGENTS.md", "GEMINI.md", ".claude", ".agents", ".codex", ".gemini", ".opencode")
_PROVIDER_PREFIXES = ("CLAUDE", "ANTHROPIC", "OPENCODE", "CODEX", "OPENAI", "ANTIGRAVITY", "GEMINI", "GOOGLE", "XDG_", "AI_BRIDGE")


def isolated_env(root):
    """A copy of the environment whose home, settings and storage all lie inside root."""
    root = Path(root)
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(_PROVIDER_PREFIXES)}
    folders = {
        "HOME": "home", "USERPROFILE": "home", "APPDATA": "home/AppData/Roaming", "LOCALAPPDATA": "home/AppData/Local",
        "XDG_DATA_HOME": "data", "XDG_STATE_HOME": "state", "XDG_CACHE_HOME": "cache", "XDG_CONFIG_HOME": "config",
        "CODEX_HOME": "codex", "CLAUDE_CONFIG_DIR": "claude", "ANTIGRAVITY_HOME": "gemini", "AI_BRIDGE_HOME": "bridge",
    }
    for name, folder in folders.items():
        (root / folder).mkdir(parents=True, exist_ok=True)
        env[name] = str(root / folder)
    env.update(OPENCODE_DISABLE_CLAUDE_CODE="1", OPENCODE_DISABLE_AUTOUPDATE="1")
    env.pop("HOMEDRIVE", None)
    env.pop("HOMEPATH", None)
    return env


def inherited_instructions(project):
    """Instruction files and folders in any parent of project. A live test must not start unless this is empty."""
    return [parent / name for parent in Path(project).resolve().parents for name in INSTRUCTIONS if (parent / name).exists()]
