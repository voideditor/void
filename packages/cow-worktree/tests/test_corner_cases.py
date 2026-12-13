"""Corner cases for cow_worktree: what a real repo, a swarm of agents, or a machine can throw at it.

Run with the other tests (python3 -m unittest discover -s tests). The repo fixture and the checks are test_cow_worktree's.
Set COW_WORKTREE_OTHER_FS to a folder on another filesystem than the temp folder's to test a worktree made there.
"""
from __future__ import annotations

import ctypes
import os
import socket
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import cow_worktree  # noqa: E402
import test_cow_worktree as base  # noqa: E402  (as a module, so its tests aren't found here again)
from cow_worktree import create_worktree  # noqa: E402

WINDOWS, clones, git, needs_clones, remove = base.WINDOWS, base.clones, base.git, base.needs_clones, base.remove
CLI = Path(__file__).resolve().parent.parent / "cow_worktree.py"


class CornerCaseTest(unittest.TestCase):
    setUp = base.CowWorktreeTest.setUp
    _make_repo = base.CowWorktreeTest._make_repo
    assertMatchesCommit = base.CowWorktreeTest.assertMatchesCommit
    create = base.CowWorktreeTest.create

    def warnings(self, warn: mock.MagicMock) -> str:
        return "\n".join(str(call.args[0]) for call in warn.call_args_list)

    # ------------------------------------------------------------------ as Void uses it

    def test_a_swarm_made_at_once(self):
        # Void makes an agent's worktree at a time for each, all at once, each its own process, as it runs the tool.
        dests = [self.tmp / "wts" / f"agent-{i}" for i in range(6)]
        procs = [subprocess.Popen([sys.executable, str(CLI), f"agent-{i}", str(dest), "--exclude", ".void/test-state.json"],
                                  cwd=self.repo, stdout=subprocess.PIPE, stderr=subprocess.PIPE, encoding="utf-8")
                 for i, dest in enumerate(dests)]
        for proc, dest in zip(procs, dests):
            out, err = proc.communicate(timeout=300)
            self.assertEqual(proc.returncode, 0, err)
            self.assertEqual(os.path.normcase(out.strip().splitlines()[-1]), os.path.normcase(os.path.realpath(dest)))
        for dest in dests:
            self.assertMatchesCommit(dest, "main")
            self.assertEqual((dest / ".env").exists(), clones())
        self.assertEqual(len([line for line in git(self.repo, "worktree", "list", "--porcelain").splitlines()
                              if line.startswith("worktree ")]), 7)
        self.assertEqual([p.name for p in (self.tmp / "wts").iterdir() if p.name.startswith(".cow-worktree-probe")], [])

    def test_from_a_worktree_of_a_worktree(self):
        # An agent's branch is made from its task's worktree, not the repo's own checkout.
        first = self.create("first")
        (first / "node_modules/pkg").mkdir(parents=True, exist_ok=True)
        (first / "node_modules/pkg/first-only.js").write_bytes(b"first's\n")
        second = create_worktree("second", self.tmp / "wts/second", source=first)
        self.assertMatchesCommit(second, "main")
        self.assertEqual((second / "node_modules/pkg/first-only.js").exists(), clones())
        self.assertMatchesCommit(first, "main")

    def test_spaces_and_accents_in_its_paths(self):
        self.repo = self.tmp / "my répo ✓"
        self._make_repo(self.repo)
        wt = self.create("topic", self.tmp / "work trees" / "naïve ✓")
        self.assertMatchesCommit(wt, "main")
        self.assertEqual((wt / ".env").exists(), clones())

    def test_an_excluded_file_deep_inside(self):
        (self.repo / ".void").mkdir()
        (self.repo / ".void/test-state.json").write_bytes(b"{}\n")
        (self.repo / ".void/keep.json").write_bytes(b"{}\n")
        (self.repo / ".git/info/exclude").write_bytes(b".void/\n")
        wt = self.create("topic", exclude=[".void/test-state.json"])
        self.assertMatchesCommit(wt, "main")
        self.assertFalse((wt / ".void/test-state.json").exists())
        self.assertEqual((wt / ".void/keep.json").exists(), clones())

    # ------------------------------------------------------------------ what node_modules holds

    def test_links_in_node_modules(self):
        nm = self.repo / "node_modules"
        (nm / "pkg/cli.js").write_bytes(b"#!/usr/bin/env node\n")
        (nm / ".bin").mkdir()
        links = {".bin/tool": "../pkg/cli.js", "pkg-link": "pkg", "dangling": "nowhere/at/all", "loop-a": "loop-b", "loop-b": "loop-a"}
        links = {name: target.replace("/", os.sep) for name, target in links.items()}
        try:
            for name, target in links.items():
                os.symlink(target, nm / name, target_is_directory=name == "pkg-link")
        except OSError:
            self.skipTest("this account can't make symlinks")
        wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        if clones():
            for name, target in links.items():
                self.assertEqual(os.readlink(wt / "node_modules" / name), target, name)
            self.assertEqual((wt / "node_modules/.bin/tool").read_bytes(), b"#!/usr/bin/env node\n")

    @needs_clones
    def test_hardlinked_files_come_as_their_own(self):
        # pnpm's node_modules: files hardlinked from its store, outside the repo.
        store = self.tmp / "store"
        store.mkdir()
        (store / "blob").write_bytes(b"from the store\n")
        os.link(store / "blob", self.repo / "node_modules/pkg/linked.js")
        wt = self.create("topic")
        clone = wt / "node_modules/pkg/linked.js"
        self.assertEqual(clone.read_bytes(), b"from the store\n")
        clone.write_bytes(b"changed in the clone\n")
        self.assertEqual((store / "blob").read_bytes(), b"from the store\n")
        self.assertEqual((self.repo / "node_modules/pkg/linked.js").read_bytes(), b"from the store\n")

    @needs_clones
    def test_empty_ignored_folders_come_along(self):
        (self.repo / "node_modules/.cache/empty").mkdir(parents=True)
        wt = self.create("topic")
        self.assertTrue((wt / "node_modules/.cache/empty").is_dir())

    @unittest.skipIf(WINDOWS, "POSIX")
    def test_a_fifo_and_a_socket_in_node_modules(self):
        folder = self.repo / "node_modules/pkg"
        os.mkfifo(folder / "fifo")
        sock = socket.socket(socket.AF_UNIX)
        self.addCleanup(sock.close)
        here = os.getcwd()
        os.chdir(folder)  # a socket's path is limited to ~100 bytes: bound where it is
        try:
            sock.bind("sock")
        finally:
            os.chdir(here)
        with mock.patch.object(cow_worktree, "_warn") as warn:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        # Cloning isn't given up for them: the rest of node_modules comes along.
        self.assertEqual((wt / "node_modules/pkg/index.js").exists(), clones(), self.warnings(warn))

    @unittest.skipIf(WINDOWS or os.geteuid() == 0, "POSIX, not as root")
    def test_an_unreadable_file_gives_a_regular_checkout(self):
        secret = self.repo / "node_modules/pkg/secret.js"
        secret.write_bytes(b"secret\n")
        secret.chmod(0)
        self.addCleanup(secret.chmod, 0o644)
        with mock.patch.object(cow_worktree, "_warn") as warn:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        if clones():
            self.assertIn("couldn't clone", self.warnings(warn))
            self.assertFalse((wt / "node_modules").exists())

    # ------------------------------------------------------------------ the branch, and the source's state

    def test_a_branch_that_stops_ignoring_something(self):
        # .env is ignored where the worktree's cloned from, not on the branch it gets: like `git worktree add`, no .env.
        git(self.repo, "checkout", "-q", "-b", "unignored")
        (self.repo / ".gitignore").write_bytes(b"node_modules/\nbuild/\n")
        git(self.repo, "commit", "-qam", "stop ignoring .env")
        git(self.repo, "checkout", "-q", "main")
        wt = self.create("unignored")
        self.assertMatchesCommit(wt, "unignored")
        self.assertFalse((wt / ".env").exists())
        self.assertEqual((wt / "node_modules/pkg/index.js").exists(), clones())

    def test_a_branch_that_tracks_what_the_source_ignores(self):
        git(self.repo, "checkout", "-q", "-b", "tracked-build")
        (self.repo / "build/out.o").write_bytes(b"tracked build output\n")
        git(self.repo, "add", "-f", "build/out.o")
        git(self.repo, "commit", "-qm", "track build/out.o")
        git(self.repo, "checkout", "-q", "main")  # which takes build/ away, its one file tracked on the branch
        (self.repo / "build").mkdir(exist_ok=True)
        (self.repo / "build/out.o").write_bytes(os.urandom(64))  # main's own, ignored
        wt = self.create("tracked-build")
        self.assertMatchesCommit(wt, "tracked-build")

    def test_a_source_in_the_middle_of_a_conflicted_merge(self):
        git(self.repo, "checkout", "-q", "-b", "other")
        (self.repo / "README.md").write_bytes(b"# other\n")
        git(self.repo, "commit", "-qam", "other")
        git(self.repo, "checkout", "-q", "main")
        (self.repo / "README.md").write_bytes(b"# main\n")
        git(self.repo, "commit", "-qam", "main")
        git(self.repo, "merge", "-q", "other", check=False)
        self.assertIn("UU README.md", git(self.repo, "status", "--porcelain"))
        wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")

    @unittest.skipIf(WINDOWS, "POSIX: an old git there is Linux's (Ubuntu 22.04's 2.34)")
    def test_an_old_git_without_git_hook_still_runs_the_hook(self):
        hook = self.repo / ".git/hooks/post-checkout"
        log = self.tmp / "hook.log"
        hook.write_bytes(f'#!/bin/sh\necho "$@" >> "{log}"\nexit 3\n'.encode())
        hook.chmod(0o755)
        with mock.patch.object(cow_worktree, "_git_version", return_value=(2, 34)), \
                mock.patch.object(cow_worktree, "_warn") as warn:
            wt = self.create("topic")
        head = git(self.repo, "rev-parse", "main").strip()
        self.assertEqual(log.read_text(), f"{'0' * 40} {head} 1\n")
        self.assertIn("post-checkout hook exited with status 3", self.warnings(warn))
        self.assertMatchesCommit(wt, "main")

    # ------------------------------------------------------------------ where it's made

    def test_a_worktree_on_another_filesystem(self):
        other = os.environ.get("COW_WORKTREE_OTHER_FS")
        if not other:
            self.skipTest("COW_WORKTREE_OTHER_FS isn't set")
        there = Path(os.path.realpath(tempfile.mkdtemp(prefix="cowwt-other-", dir=other)))
        self.addCleanup(remove, there)
        with mock.patch.object(cow_worktree, "_warn") as warn:
            wt = self.create("topic", there / "topic")
        self.assertMatchesCommit(wt, "main")
        self.assertFalse((wt / ".env").exists())
        self.assertIn("copy-on-write cloning unavailable", self.warnings(warn))

    @unittest.skipUnless(WINDOWS, "Windows")
    @needs_clones
    def test_windows_a_file_open_without_sharing_gives_a_regular_checkout(self):
        locked = self.repo / "node_modules/pkg/locked.js"
        locked.write_bytes(b"in use\n")
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.CreateFileW.restype = ctypes.c_void_p
        k32.CreateFileW.argtypes = (ctypes.c_wchar_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_uint32,
                                    ctypes.c_uint32, ctypes.c_void_p)
        k32.CloseHandle.argtypes = (ctypes.c_void_p,)
        handle = k32.CreateFileW(str(locked), 0x80000000, 0, None, 3, 0, None)  # GENERIC_READ, shared with no one
        self.addCleanup(k32.CloseHandle, handle)
        with mock.patch.object(cow_worktree, "_warn") as warn:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertIn("couldn't clone", self.warnings(warn))
        self.assertFalse((wt / "node_modules").exists())


if __name__ == "__main__":
    unittest.main()
