import contextlib
import io
import json
import os
import unittest
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlsplit

from ai_bridge import antigravity, claude, codex, desktop, handover, opencode
from ai_bridge import launch as launcher
from ai_bridge.__main__ import main
from ai_bridge.desktop import ASSISTED, AUTOMATED, DESKTOP, UNSUPPORTED, DesktopApp, Installed, capabilities, session_link
from ai_bridge.launch import check_target, initial_prompt
from ai_bridge.models import PROVIDERS, BridgeError
from tests.isolation import inherited_instructions, isolated_env
from tests.support import BridgeCase, tree_bytes
from tests.test_launch import LaunchCase


class Registry:
    """Stands in for winreg, holding {path: {value name: value}}."""

    HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE = 1, 2

    def __init__(self, keys):
        self.keys = keys

    @contextlib.contextmanager
    def _open(self, path):
        if not any(k == path or k.startswith(path + "\\") for k in self.keys):
            raise FileNotFoundError(path)
        yield path

    def OpenKey(self, root, path):
        return self._open(path)

    def _children(self, path):
        return sorted({k[len(path) + 1:].split("\\")[0] for k in self.keys if k.startswith(path + "\\")})

    def QueryInfoKey(self, path):
        return len(self._children(path)), 0, 0

    def EnumKey(self, path, index):
        return self._children(path)[index]

    def QueryValueEx(self, path, name):
        if name not in self.keys.get(path, {}):
            raise FileNotFoundError(name)
        return self.keys[path][name], 1


class Detection(BridgeCase):
    def find(self, provider, keys):
        with mock.patch.object(desktop, "winreg", Registry(keys)):
            return desktop.find_desktop(provider)

    def test_packaged_applications(self):
        keys = {f"{desktop._PACKAGES}\\{name}": {} for name in (
            "Claude_9.1.0.0_x64__pzs8sxrjxfjjc", "Claude_20.3.0.0_x64__pzs8sxrjxfjjc", "Claude_99.0.0.0_x64__someoneelse",
            "OpenAI.Codex_26.7.1.0_x64__2p2nqsd0c76g0")}
        self.assertEqual(self.find("claude", keys), Installed("20.3.0.0", None))
        self.assertEqual(self.find("codex", keys), Installed("26.7.1.0", None))
        self.assertIsNone(self.find("claude", {}))

    def test_classic_installers(self):
        exe = self.tmp / "App, Inc" / "OpenCode.exe"
        exe.parent.mkdir()
        entry = {"DisplayName": "OpenCode 1.2.3", "DisplayVersion": "1.2.3", "DisplayIcon": f"{exe},0"}
        path = f"{desktop._UNINSTALL}\\some-id"
        self.assertIsNone(self.find("opencode", {path: entry}))  # the entry is left over, the program is gone
        exe.write_bytes(b"")
        self.assertEqual(self.find("opencode", {path: entry}), Installed("1.2.3", exe))
        self.assertIsNone(self.find("opencode", {path: {**entry, "DisplayName": "OpenCode Helper 1.2.3"}}))
        self.assertIsNone(self.find("antigravity", {path: entry}))

    def test_other_systems_have_none(self):
        with mock.patch.object(desktop, "winreg", None):
            self.assertIsNone(desktop.find_desktop("claude"))


class Links(BridgeCase):
    @unittest.skipUnless(os.name == "nt", "Windows paths")
    def test_values_survive_encoding(self):
        folder = Path("C:\\Work\\a & b's (ü) 100% + #1; =?")
        prompt = "Read C:\\x y\\HANDOVER.md & 100% + #1 'ü'\nthen continue"
        for provider, folder_key, prompt_key in (("claude", "folder", "q"), ("codex", "path", "prompt")):
            link = session_link(provider, folder, prompt)
            self.assertRegex(link, r"^[A-Za-z0-9:/?=&%._~-]+$")
            parts = urlsplit(link)
            self.assertEqual(parts.fragment, "")
            self.assertEqual(parse_qs(parts.query), {folder_key: [str(folder)], prompt_key: [prompt]})
        self.assertTrue(session_link("claude", folder, "x").startswith("claude://code/new?"))
        self.assertTrue(session_link("codex", folder, "x").startswith("codex://threads/new?"))

    def test_network_and_relative_folders_are_refused(self):
        for folder in ("\\\\server\\share\\x", "relative"):
            with self.assertRaisesRegex(BridgeError, "--surface cli"):
                session_link("claude", Path(folder), "x")


class DesktopLaunch(LaunchCase):
    def setUp(self):
        super().setUp()
        self.exe = self.tmp / "App.exe"
        for name, value in (("find_desktop", Installed("1.0", self.exe)), ("copy_text", True)):
            patcher = mock.patch.object(launcher, name, return_value=value)
            setattr(self, name, patcher.start())
            self.addCleanup(patcher.stop)
        patcher = mock.patch.object(desktop.os, "startfile", create=True)
        self.startfile = patcher.start()
        self.addCleanup(patcher.stop)

    def open(self, target, *answers, **options):
        path = self.folder / "meta.json"
        meta = json.loads(path.read_text(encoding="utf-8"))
        path.write_text(json.dumps({**meta, "source_provider": "codex" if target != "codex" else "claude"}), encoding="utf-8")
        with mock.patch.object(launcher, "_open_antigravity_ids", return_value=set()):
            return self.launch(*(answers or ("v", "yes")), target=target, surface="desktop", **options)

    def test_every_application_is_assisted_and_says_so(self):
        before = tree_bytes(self.project)
        for target, app in DESKTOP.items():
            self.output = []
            self.assertEqual(self.open(target), 0)
            shown = "\n".join(self.output)
            self.assertLess(shown.index("Nothing is sent automatically"), shown.index("REQUEST-TEXT"))
            for expected in ("NOT been delivered yet", initial_prompt(self.folder), app.steps, f"--target {target} --surface cli"):
                self.assertIn(expected, shown)
            self.copy_text.assert_called_with(initial_prompt(self.folder))
        self.popen.assert_not_called()  # never the CLI instead
        self.assertEqual(tree_bytes(self.project), before)

    def test_what_is_opened(self):
        for target in ("claude", "codex"):
            self.open(target)
            query = parse_qs(urlsplit(self.startfile.call_args.args[0]).query)
            self.assertEqual(sorted(v[0] for v in query.values()), sorted([str(self.project), initial_prompt(self.folder)]))
        for target in ("antigravity", "opencode"):  # no link that is known to work
            self.open(target)
            self.assertEqual(self.startfile.call_args.args, (str(self.exe),))

    def test_nothing_happens_without_review_and_approval(self):
        with self.assertRaises(BridgeError):
            self.open("codex", "yes", "no")
        self.startfile.assert_not_called()
        self.copy_text.assert_not_called()

    def test_launch_is_recorded_as_assisted(self):
        self.open("codex")
        (entry,) = json.loads((self.folder / "meta.json").read_text(encoding="utf-8"))["launches"]
        self.assertEqual((entry["target"], entry["surface"], entry["delivery"]), ("codex", "desktop", ASSISTED))

    def test_clipboard_failure_still_shows_the_prompt(self):
        self.copy_text.return_value = False
        self.open("opencode")
        shown = "\n".join(self.output)
        self.assertIn("Copy this prompt yourself", shown)
        self.assertIn(initial_prompt(self.folder), shown)

    def test_failure_to_open(self):
        self.startfile.side_effect = OSError(1155, "No application is associated")
        with self.assertRaisesRegex(BridgeError, "Codex Desktop could not be opened: No application"):
            self.open("codex")
        self.assertEqual(json.loads((self.folder / "meta.json").read_text(encoding="utf-8"))["launches"], [])

    def test_missing_and_unsupported_applications_offer_the_cli(self):
        self.find_desktop.return_value = None
        with self.assertRaisesRegex(BridgeError, "not found on this computer. Nothing was sent.*--target codex --surface cli"):
            self.open("codex")
        with mock.patch.dict(DESKTOP, {"codex": DesktopApp("Codex Desktop", UNSUPPORTED, "", "It has no way in.")}), \
                self.assertRaisesRegex(BridgeError, "not supported: It has no way in. Nothing was sent.*--surface cli"):
            check_target("codex", "desktop", "claude")
        self.startfile.assert_not_called()

    def test_extra_context_is_announced_for_both_surfaces(self):
        self.open("claude")
        desktop_text = "\n".join(self.output)
        self.output.clear()
        self.launch("v", "yes", target="claude")
        for shown in (desktop_text, "\n".join(self.output)):
            self.assertIn("may add its own context", shown)


class Capabilities(BridgeCase):
    def report(self, installed=None):
        with mock.patch.object(desktop, "find_desktop", return_value=installed):
            return {(c["provider"], c["surface"]): c for c in capabilities()}

    def test_every_surface_is_reported(self):
        self.add_row("antigravity", "app-session")
        with mock.patch.dict(os.environ, {"AI_BRIDGE_CLAUDE_EXE": str(self.tmp / "missing.exe")}):
            report = self.report(Installed("1.0", None))
        self.assertEqual(set(report), {(p, s) for p in PROVIDERS for s in ("cli", "desktop")})
        app = report["antigravity", "desktop"]
        self.assertEqual((app["installed"], app["version"], app["sessions"], app["source_available"], app["handover"]),
                         (True, "1.0", 1, True, ASSISTED))
        self.assertEqual(report["antigravity", "cli"]["sessions"], 0)
        cli = report["claude", "cli"]
        self.assertEqual((cli["installed"], cli["destination_available"], cli["handover"]), (False, False, AUTOMATED))
        self.assertTrue(all(c["limitation"] for (_, surface), c in report.items() if surface == "desktop"))
        self.assertFalse(self.report()["codex", "desktop"]["destination_available"])

    def test_json_output(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), mock.patch.object(desktop, "find_desktop", return_value=None):
            self.assertEqual(main(["apps", "--json"]), 0)
        self.assertEqual(len(json.loads(out.getvalue())), 8)

    def test_list_by_surface(self):
        self.add_row("antigravity", "app-session")
        self.add_row("antigravity-cli", "cli-session")
        for surface, expected in (("desktop", "app-session"), ("cli", "cli-session")):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                main(["list", "--surface", surface])
            self.assertIn("1 of 1", out.getvalue())
            self.assertIn(f"Title {expected}", out.getvalue())


class Isolation(BridgeCase):
    """Guards against a test, or a provider started by one, reading the developer's own files."""

    def test_unit_tests_use_temporary_stores(self):
        for place in (antigravity.antigravity_home(), codex.codex_home(), claude.claude_home(), opencode.database(),
                      handover.handovers_dir()):
            self.assertIn(self.tmp, Path(place).resolve().parents)

    def test_live_environment_has_no_real_home_or_settings(self):
        real = {"USERPROFILE": "C:\\Users\\real", "CLAUDE_CONFIG_DIR": "C:\\Users\\real\\.claude", "OPENAI_API_KEY": "secret",
                "OPENCODE_CONFIG": "C:\\Users\\real\\oc.json", "XDG_CONFIG_HOME": "C:\\Users\\real\\config"}
        with mock.patch.dict(os.environ, real):
            env = isolated_env(self.tmp / "live")
        for name in ("HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "CODEX_HOME",
                     "CLAUDE_CONFIG_DIR", "ANTIGRAVITY_HOME"):
            self.assertIn(self.tmp / "live", Path(env[name]).parents, name)
        self.assertFalse({"OPENAI_API_KEY", "OPENCODE_CONFIG"} & set(env))
        self.assertEqual(env["OPENCODE_DISABLE_CLAUDE_CODE"], "1")

    def test_instructions_above_the_project_are_found(self):
        project = self.tmp / "home" / "nested" / "project"
        project.mkdir(parents=True)
        known = set(inherited_instructions(project))
        (self.tmp / "home" / ".agents").mkdir()
        (self.tmp / "home" / "nested" / "CLAUDE.md").write_text("private")
        self.assertEqual({p.name for p in set(inherited_instructions(project)) - known}, {".agents", "CLAUDE.md"})
