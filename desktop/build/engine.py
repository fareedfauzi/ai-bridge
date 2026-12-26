"""Entry point of the bundled engine. The engine itself is unchanged; this only corrects the frozen environment."""

import ctypes
import os
import sys

# PyInstaller points Windows at its own DLL folder and marks the environment. Coding agents started from here
# would inherit both, so undo them before anything runs.
if sys.platform == "win32":
    ctypes.windll.kernel32.SetDllDirectoryW(None)
else:
    # On Linux both PyInstaller and the AppImage put their own folders into search paths. Keep only the user's entries.
    if "LD_LIBRARY_PATH_ORIG" in os.environ:
        os.environ["LD_LIBRARY_PATH"] = os.environ.pop("LD_LIBRARY_PATH_ORIG")
    else:
        os.environ.pop("LD_LIBRARY_PATH", None)
    mount = os.environ.get("APPDIR")
    for name in ("PATH", "LD_LIBRARY_PATH", "XDG_DATA_DIRS", "GSETTINGS_SCHEMA_DIR") if mount else ():
        kept = [part for part in os.environ.get(name, "").split(os.pathsep) if part and not (part + "/").startswith(mount + "/")]
        if kept:
            os.environ[name] = os.pathsep.join(kept)
        else:
            os.environ.pop(name, None)
for name in [name for name in os.environ if name.startswith("_PYI")]:
    del os.environ[name]
for stream in (sys.stdout, sys.stderr):
    stream.reconfigure(encoding="utf-8")  # a frozen Python ignores PYTHONIOENCODING

from ai_bridge.__main__ import main  # noqa: E402

sys.exit(main())
