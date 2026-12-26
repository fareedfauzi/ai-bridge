import json
import os
import unittest
from pathlib import Path
from unittest import mock

from ai_bridge.handover import git_section
from ai_bridge.workspace import find_executable, parse_workspace_uris, snapshot
from tests.support import BridgeCase, file_uri, tree_bytes


@unittest.skipUnless(os.name == "nt", "Windows paths")
class Uris(unittest.TestCase):
    def test_json_array_with_encoded_drive(self):
        value = json.dumps(["file:///c%3A/My%20Work/a%23b", "file:///D:/two"])
        self.assertEqual(parse_workspace_uris(value), [Path(r"C:\My Work\a#b"), Path(r"D:\two")])

    def test_variants(self):
        self.assertEqual(parse_workspace_uris("file:///c:/x"), [Path(r"C:\x")])
        self.assertEqual(parse_workspace_uris('["file://server/share/p"]'), [Path(r"\\server\share\p")])
        self.assertEqual(parse_workspace_uris('["file:///c:/a#b"]'), [Path(r"C:\a#b")])
        for empty in (None, "", "[]", "[null]", '["vscode-remote://ssh/x"]', "{}", 5):
            self.assertEqual(parse_workspace_uris(empty), [])


class Snapshots(BridgeCase):
    def init(self):
        self.git("init", "-b", "feature/x")
        for name in ("staged.txt", "edited.txt", "old name.txt"):
            (self.project / name).write_text(f"content of {name}\n" * 5)
        self.git("add", ".")
        self.git("commit", "-m", "first")

    def test_counts_and_no_mutation(self):  # AT-05
        self.init()
        (self.project / "staged.txt").write_text("s\n")
        self.git("add", "staged.txt")
        self.git("mv", "old name.txt", "new name.txt")
        (self.project / "edited.txt").write_text("SOURCE-CONTENT\n")
        (self.project / "sub").mkdir()
        (self.project / "sub" / "néw.txt").write_text("n\n")
        os.utime(self.project / "new name.txt")  # stale index stat data invites a refresh
        before = tree_bytes(self.project)
        snap = snapshot(self.project)
        self.assertEqual(tree_bytes(self.project), before)
        self.assertEqual(snap.branch, "feature/x")
        self.assertEqual(snap.head, self.git("rev-parse", "HEAD").strip())
        self.assertEqual(snap.counts, {"staged": 1, "staged renamed": 1, "unstaged": 1, "untracked": 1})
        self.assertIn(("staged renamed", "old name.txt -> new name.txt"), snap.changed)
        self.assertEqual(snap.changed[-1], ("untracked", "sub/néw.txt"))
        text = git_section(snap, 8000)
        self.assertNotIn("SOURCE-CONTENT", text)
        self.assertIn("edited.txt", snap.diff_stat)

    def test_large_dirty_worktree_is_capped(self):  # AT-23
        self.init()
        for n in range(350):
            folder = self.project / f"folder_{n % 40}" / ("long_directory_name_" * 4)
            folder.mkdir(parents=True, exist_ok=True)
            (folder / f"file_{n}.txt").write_text("x")
        (self.project / "edited.txt").write_text("changed\n")
        snap = snapshot(self.project)
        self.assertEqual((snap.total, snap.counts), (351, {"untracked": 350, "unstaged": 1}))
        self.assertEqual(len(snap.changed), 50)
        self.assertEqual(snap.changed[0], ("unstaged", "edited.txt"))  # tracked work first
        for limit in (8000, 1600):
            text = git_section(snap, limit)
            self.assertLessEqual(len(text), limit)
            self.assertIn("Changed files: 351 (untracked: 350, unstaged: 1)", text)

    def test_not_git_and_empty_repo(self):  # AT-14
        snap = snapshot(self.project)
        self.assertEqual((snap.is_git, snap.notes), (False, []))
        self.assertEqual(list(self.project.iterdir()), [])
        self.git("init")
        self.assertEqual(snapshot(self.project).head, "(no commits yet)")

    def test_merge_conflict(self):
        self.init()
        self.git("checkout", "-b", "other")
        (self.project / "edited.txt").write_text("theirs\n")
        self.git("commit", "-am", "other")
        self.git("checkout", "feature/x")
        (self.project / "edited.txt").write_text("ours\n")
        self.git("commit", "-am", "ours")
        with self.assertRaises(AssertionError):
            self.git("merge", "other")
        self.assertEqual(snapshot(self.project).changed[0], ("conflicted", "edited.txt"))

    @unittest.skipUnless(os.name == "nt", "Windows search order")
    def test_programs_in_the_current_folder_are_ignored(self):
        (self.project / "claude.exe").write_bytes(b"")
        previous = os.getcwd()
        os.chdir(self.project)
        self.addCleanup(os.chdir, previous)
        with mock.patch.dict(os.environ, {"PATH": f".;;{self.tmp}"}):
            self.assertIsNone(find_executable("claude"))
