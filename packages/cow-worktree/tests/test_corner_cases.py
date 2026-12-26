"""Corner cases for cow_worktree: what a real repo, a swarm of agents, or a machine can throw at it.

Run with the other tests (python3 -m unittest discover -s tests). The repo fixture and the checks are test_cow_worktree's.
Set COW_WORKTREE_OTHER_FS to a folder on another filesystem than the temp folder's to test a worktree made there.
"""
from __future__ import annotations

import ctypes
import errno
import os
import shutil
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
from cow_worktree import WorktreeError, create_worktree  # noqa: E402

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

    def test_the_source_changing_afterwards_leaves_it_as_made(self):
        # The worktree made, its source goes on: written to in place (into blocks the clone shares), cut short, files
        # deleted, the store a hardlink of its is from written to, node_modules reinstalled, another branch checked out, its
        # history gc'd. The worktree keeps what it was made with, and works.
        r = self.repo
        (r / "build/big.bin").write_bytes(os.urandom(3 * 65536 + 1234))
        store = self.tmp / "store"
        store.mkdir()
        (store / "blob").write_bytes(b"from the store\n")
        os.link(store / "blob", r / "node_modules/pkg/linked.js")
        wt = self.create("topic")
        ignored = ["node_modules/pkg/index.js", "node_modules/pkg/linked.js", ".env", "build/big.bin"]
        kept = {rel: (wt / rel).read_bytes() for rel in ignored if (wt / rel).exists()}
        self.assertEqual(len(kept), len(ignored) if clones() else 0)

        with open(r / "build/big.bin", "r+b") as f:
            f.seek(70000)
            f.write(b"written in the source")
        with open(r / "src/app.py", "r+b") as f:
            f.write(b"PRINT")
        with open(r / "README.md", "r+b") as f:
            f.truncate(0)
        (r / "src/util/helpers.py").unlink()
        with open(store / "blob", "r+b") as f:  # the store's file, which the source's linked.js is too
            f.write(b"FROM")
        shutil.rmtree(r / "node_modules")
        (r / "node_modules/pkg").mkdir(parents=True)
        (r / "node_modules/pkg/index.js").write_bytes(b"reinstalled\n")
        git(r, "checkout", "-q", "-f", "feature")
        git(r, "gc", "-q", "--prune=now")

        self.assertMatchesCommit(wt, "main")
        for rel, data in kept.items():
            self.assertEqual((wt / rel).read_bytes(), data, rel)
        (wt / "src/app.py").write_bytes(b"print('topic')\n")
        git(wt, "commit", "-qam", "topic's own change")
        self.assertEqual(git(wt, "status", "--porcelain"), "")
        self.assertEqual(git(wt, "log", "-1", "--format=%s").strip(), "topic's own change")
        self.assertEqual(git(r, "rev-parse", "HEAD"), git(r, "rev-parse", "feature"))  # the source's left as it was

    @needs_clones
    def test_the_source_changing_while_it_is_made(self):
        # Agents go on working in the source as a worktree's made from it: written to just before its files are cloned (the
        # clone gets that) and just after (it doesn't). Either way the worktree's at its commit, as git has it.
        r = self.repo
        clone_tree = cow_worktree._clone_tree

        def around(src, dest, skip):
            (r / "README.md").write_bytes(b"written just before the clone\n")
            (r / "src/new.py").write_bytes(b"new, untracked\n")
            clone_tree(src, dest, skip)
            with open(r / "src/app.py", "r+b") as f:
                f.write(b"WRITTEN AFTER")
            (r / "bin/run.sh").unlink()

        with mock.patch.object(cow_worktree, "_clone_tree", side_effect=around):
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertFalse((wt / "src/new.py").exists())
        self.assertTrue((wt / ".env").exists())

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


    # ------------------------------------------------------------------ the source's changes, brought along (an agent's)

    def work_in_progress(self) -> str:
        """The source mid-change, as a swarm manager's is when it starts an agent: an edit staged and one not, a file
        added and one deleted, new files. Its `git status`."""
        r = self.repo
        (r / "README.md").write_bytes(b"# staged edit\n")
        git(r, "add", "README.md")
        (r / "src/app.py").write_bytes(b"print('unstaged edit')\n")
        (r / "staged_new.txt").write_bytes(b"added\n")
        git(r, "add", "staged_new.txt")
        (r / "src/util/helpers.py").unlink()
        (r / "untracked.txt").write_bytes(b"new, untracked\n")
        (r / "untracked_dir/deep").mkdir(parents=True)
        (r / "untracked_dir/deep/x.py").write_bytes(b"deep\n")
        return git(r, "status", "--porcelain")

    def assertHasTheChanges(self, wt: Path, status: str, ignored: bool) -> None:
        r = self.repo
        self.assertEqual(git(wt, "status", "--porcelain"), status)
        for rel in ["README.md", "src/app.py", "staged_new.txt", "untracked.txt", "untracked_dir/deep/x.py"]:
            self.assertEqual((wt / rel).read_bytes(), (r / rel).read_bytes(), rel)
        self.assertFalse((wt / "src/util/helpers.py").exists())
        self.assertEqual(git(wt, "rev-parse", "HEAD"), git(r, "rev-parse", "HEAD"))
        self.assertEqual(git(wt, "symbolic-ref", "--short", "HEAD").strip(), "agent")
        self.assertEqual(git(r, "status", "--porcelain"), status)  # the source left as it was
        self.assertEqual((wt / ".env").exists(), ignored)

    def test_with_changes_the_source_s_work_in_progress_comes_along(self):
        status = self.work_in_progress()
        wt = self.create("agent", with_changes=True)
        self.assertHasTheChanges(wt, status, ignored=clones())
        # A copy as it was: what the source does next isn't the worktree's.
        (self.repo / "src/app.py").write_bytes(b"print('later, in the source')\n")
        self.assertEqual((wt / "src/app.py").read_bytes(), b"print('unstaged edit')\n")

    def test_with_changes_where_nothing_clones(self):
        status = self.work_in_progress()
        unsupported = cow_worktree.CloneUnsupported(errno.ENOTSUP, "no clones here", str(self.repo))
        with mock.patch.object(cow_worktree, "_check_clonable", side_effect=unsupported), mock.patch.object(cow_worktree, "_warn"):
            wt = self.create("agent", with_changes=True)
        self.assertHasTheChanges(wt, status, ignored=False)

    def test_with_changes_when_a_file_cant_be_cloned(self):
        status = self.work_in_progress()

        def partly(src, dest, skip):
            raise PermissionError(errno.EACCES, "Permission denied", str(self.repo / "node_modules/pkg/locked.js"))

        with mock.patch.object(cow_worktree, "_check_clonable"), \
                mock.patch.object(cow_worktree, "_clone_tree", side_effect=partly), mock.patch.object(cow_worktree, "_warn"):
            wt = self.create("agent", with_changes=True)
        self.assertHasTheChanges(wt, status, ignored=False)

    def test_with_changes_from_the_command_line(self):
        status = self.work_in_progress()
        made = subprocess.run([sys.executable, str(CLI), "agent", str(self.tmp / "wts/agent"), "--with-changes"],
                              cwd=self.repo, capture_output=True, encoding="utf-8")
        self.assertEqual(made.returncode, 0, made.stderr)
        self.assertHasTheChanges(Path(made.stdout.strip().splitlines()[-1]), status, ignored=clones())

    def test_with_changes_including_an_intent_to_add(self):
        (self.repo / "file1.txt").write_bytes(b"staged\n")
        git(self.repo, "add", "file1.txt")
        (self.repo / "file1.txt").write_bytes(b"unstaged\n")
        for name in ("file[1].txt", "note with spaces.txt", "build/ignored.txt"):
            (self.repo / name).write_bytes(b"first\n")
            git(self.repo, "--literal-pathspecs", "add", "-N", "-f", "--", name)
            (self.repo / name).write_bytes(b"edited after add -N\n")
        status = git(self.repo, "status", "--porcelain")
        wt = self.create("agent", with_changes=True)
        self.assertEqual(git(wt, "status", "--porcelain"), status)
        self.assertEqual(git(wt, "show", ":file1.txt"), "staged\n")
        self.assertEqual((wt / "file[1].txt").read_bytes(), b"edited after add -N\n")
        self.assertEqual(git(self.repo, "status", "--porcelain"), status)

    def test_with_changes_only_onto_a_new_branch_off_the_source_s_head(self):
        self.work_in_progress()
        for branch, base in [("feature", None), ("off-feature", "feature")]:
            with self.assertRaisesRegex(WorktreeError, "only come along onto a new branch"):
                create_worktree(branch, self.tmp / "wts" / branch, source=self.repo, base=base, with_changes=True)

    def test_with_changes_from_a_source_with_conflicts(self):
        git(self.repo, "checkout", "-q", "-b", "other")
        (self.repo / "README.md").write_bytes(b"# other\n")
        git(self.repo, "commit", "-qam", "other")
        git(self.repo, "checkout", "-q", "main")
        (self.repo / "README.md").write_bytes(b"# main\n")
        git(self.repo, "commit", "-qam", "main")
        git(self.repo, "merge", "-q", "other", check=False)
        with mock.patch.object(cow_worktree, "_warn") as warn:
            wt = self.create("agent", with_changes=True)
        self.assertIn("unresolved conflicts", self.warnings(warn))
        self.assertMatchesCommit(wt, "main")


if __name__ == "__main__":
    unittest.main()
