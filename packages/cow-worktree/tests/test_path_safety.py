"""Path boundaries for the Claude hook and for files changed in a clone."""
from __future__ import annotations

import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import claude_worktree_hook as hook  # noqa: E402
import cow_worktree as cow  # noqa: E402


class PathSafetyTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.main = self.root / "main"
        self.managed = self.main / ".claude/worktrees"
        self.managed.mkdir(parents=True)
        self.other = self.root / "other"
        self.other.mkdir()

    def test_remove_only_accepts_registered_direct_children_of_the_hook_folder(self):
        wt = self.managed / "one"
        (wt / "nested").mkdir(parents=True)
        (self.managed / "unregistered").mkdir()
        registered = [(self.main, "refs/heads/main"), (wt, "refs/heads/worktree-one"), (self.other, None)]
        with mock.patch.object(hook, "_worktrees", return_value=registered) as listed, \
                mock.patch.object(hook, "_git", return_value="") as run:
            for path in (self.main, self.other, wt / "nested", self.managed / "unregistered"):
                with self.subTest(path=path), self.assertRaises(cow.WorktreeError):
                    hook.remove({"worktree_path": str(path), "cwd": str(self.other)})
                listed.assert_called_with(Path.cwd())
                self.assertTrue(path.exists())
            with self.assertRaises(cow.WorktreeError):
                hook.remove({"worktree_path": str(self.root / "missing")})
            hook.remove({"worktree_path": str(self.managed / "already-gone")})
            run.assert_not_called()
            hook.remove({"worktree_path": str(wt)})
            run.assert_any_call(self.main, "worktree", "remove", "--force", "--force", str(wt))
            run.assert_any_call(self.main, "branch", "-D", "worktree-one")

    @unittest.skipIf(sys.platform == "win32", "symlink creation can require elevation")
    def test_hook_refuses_a_link_to_another_worktree(self):
        link = self.managed / "one"
        link.symlink_to(self.other)
        with mock.patch.object(hook, "_worktrees", return_value=[(self.main, None), (self.other, None)]), \
                mock.patch.object(hook, "_git") as run:
            with self.assertRaises(cow.WorktreeError):
                hook.create({"name": "one"}, "head")
            with self.assertRaises(cow.WorktreeError):
                hook.remove({"worktree_path": str(link)})
            run.assert_not_called()

    @unittest.skipIf(sys.platform == "win32", "symlink creation can require elevation")
    def test_repoint_never_edits_a_linked_directory_outside_the_venv(self):
        venv = self.other / ".venv"
        site = venv / "lib/python3.12/site-packages"
        site.mkdir(parents=True)
        (venv / "bin").symlink_to(self.main)
        (site / "pkg.dist-info").symlink_to(self.main)
        (self.main / "link").symlink_to(self.main / "src")
        for name in ("activate", "direct_url.json"):
            (self.main / name).write_text(str(self.main))
        (site / "pkg.pth").write_text(str(self.main))
        (site / "internal").symlink_to(self.main / "src")
        (site / "external").symlink_to(self.main / "../shared")
        cow._repoint_virtualenv(self.main, self.other, ".venv")
        for name in ("activate", "direct_url.json"):
            self.assertEqual((self.main / name).read_text(), str(self.main))
        self.assertEqual(os.readlink(self.main / "link"), str(self.main / "src"))
        self.assertEqual((site / "pkg.pth").read_text(), str(self.other))
        self.assertEqual(os.readlink(site / "internal"), str(self.other / "src"))
        self.assertEqual(os.readlink(site / "external"), str(self.main / "../shared"))

    def test_windows_cleanup_never_makes_a_links_target_writable(self):
        with mock.patch.object(sys, "platform", "win32"), mock.patch.object(cow, "_long", str, create=True), \
                mock.patch.object(os, "lstat", return_value=mock.Mock(st_mode=stat.S_IFLNK)), \
                mock.patch.object(os, "chmod") as chmod, mock.patch.object(os, "unlink") as unlink:
            cow._remove("link")
            chmod.assert_not_called()
            unlink.assert_called_once_with("link")
