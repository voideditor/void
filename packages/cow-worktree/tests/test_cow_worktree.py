"""Correctness tests for cow_worktree.  Run:  python3 -m unittest discover -s tests -v

They run in the temp folder (TMPDIR, or TEMP on Windows). Where its filesystem can't clone
files (ext4, NTFS), the tests that need clones are skipped and the rest check the fallback;
set COW_WORKTREE_EXPECT_CLONES=1 or 0 to fail if it isn't the filesystem you meant to test.
"""
from __future__ import annotations

import errno
import functools
import hashlib
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import cow_worktree  # noqa: E402
from cow_worktree import WorktreeError, create_worktree  # noqa: E402

WINDOWS = sys.platform == "win32"


@functools.lru_cache(maxsize=None)
def clones() -> bool:
    """Whether files can be cloned in the temp folder the tests run in."""
    tmp = Path(os.path.realpath(tempfile.mkdtemp(prefix="cowwt-probe-")))
    try:
        (tmp / "a").mkdir()
        (tmp / "b").mkdir()
        (tmp / "a/f").write_bytes(b"probe\n")
        cow_worktree._check_clonable(tmp / "a", tmp / "b")
        return True
    except cow_worktree.CloneUnsupported:
        return False
    finally:
        shutil.rmtree(tmp, True)


def needs_clones(test):
    @functools.wraps(test)
    def run(self, *args, **kw):
        if not clones():
            self.skipTest("this filesystem can't clone files")
        return test(self, *args, **kw)
    return run


def remove(path: Path) -> None:
    try:
        cow_worktree._remove(cow_worktree._long(str(path)) if WINDOWS else path)  # long paths too
    except OSError:
        pass


def git(cwd, *args, check=True) -> str:
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_CONFIG_GLOBAL="/dev/null", GIT_CONFIG_NOSYSTEM="1",  # isolate from the user's config
               GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@example.com",
               GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@example.com")
    p = subprocess.run(["git", *args], cwd=cwd, env=env, capture_output=True, encoding="utf-8")  # not Windows' code page
    if check and p.returncode != 0:
        raise AssertionError(f"git {args} failed: {p.stderr}")
    return p.stdout


def blob_oid(data: bytes) -> str:
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


class CowWorktreeTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(os.path.realpath(tempfile.mkdtemp(prefix="cowwt-")))
        self.addCleanup(remove, self.tmp)
        # Keep the user's global/system git config out of the code under test as well.
        patcher = mock.patch.dict(os.environ, {"GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1"})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.repo = self.tmp / "repo"
        self._make_repo(self.repo)

    # ------------------------------------------------------------------ fixtures

    def _make_repo(self, repo: Path) -> None:
        files = {
            "README.md": b"# hello\n",
            "src/app.py": b"print('app')\n" * 50,
            "src/util/helpers.py": b"def helper():\n    return 42\n",
            "bin/run.sh": b"#!/bin/sh\necho run\n",
            "empty.txt": b"",
            "dir with space/file name.txt": b"spaces\n",
            "café/naïve.txt": "unicode ✓\n".encode(),
            ".gitignore": b"node_modules/\n.env\nbuild/\n",
        }
        repo.mkdir(parents=True)
        git(repo, "init", "-q", "-b", "main")
        for rel, data in files.items():
            p = repo / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(data)
        (repo / "bin/run.sh").chmod(0o755)
        os.symlink("src/app.py", repo / "app-link")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "initial")

        git(repo, "checkout", "-q", "-b", "feature")
        (repo / "src/app.py").write_bytes(b"print('feature')\n")
        (repo / "src/util/helpers.py").unlink()
        (repo / "new").mkdir()
        (repo / "new/feature.py").write_bytes(b"FEATURE = True\n")
        (repo / "bin/run.sh").chmod(0o644)
        (repo / "app-link").unlink()
        os.symlink("README.md", repo / "app-link")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "feature")
        git(repo, "checkout", "-q", "main")

        # Ignored state that a plain `git worktree add` would not give you.
        (repo / "node_modules/pkg").mkdir(parents=True)
        (repo / "node_modules/pkg/index.js").write_bytes(b"module.exports = 1\n")
        (repo / ".env").write_bytes(b"SECRET=1\n")
        (repo / "build").mkdir()
        (repo / "build/out.o").write_bytes(os.urandom(4096))
        # Refresh the index, as any real workflow would have, a clock tick after the last write
        # (Linux's file times are coarse, Windows' tick every 15.6 ms): a file written in the same
        # tick as the index is "racily clean", which git and the transplant rightly don't trust.
        time.sleep(0.1)
        git(repo, "status")

    # ------------------------------------------------------------------ assertions

    def assertMatchesCommit(self, wt: Path, commit: str) -> None:
        """Independently verify every tracked file against the commit, and that git agrees."""
        records = [r for r in git(wt, "ls-tree", "-r", "-z", commit).split("\0") if r]
        for rec in records:
            meta, path = rec.split("\t", 1)
            mode, _, oid = meta.split()
            p = wt / path
            if mode == "120000":
                if p.is_symlink():
                    data = os.readlink(p).replace(os.sep, "/").encode()  # git writes Windows' with backslashes
                else:  # Git for Windows writes one as a file of its target, unless core.symlinks is on
                    self.assertTrue(WINDOWS, f"{path} isn't a symlink")
                    data = p.read_bytes()
            elif mode == "160000":
                continue
            else:
                self.assertFalse(p.is_symlink(), path)
                data = p.read_bytes()
                if not WINDOWS:  # which has no exec bits
                    self.assertEqual(bool(p.stat().st_mode & 0o100), mode == "100755", f"exec bit of {path}")
            self.assertEqual(blob_oid(data), oid, f"content of {path}")
        self.assertEqual(git(wt, "rev-parse", "HEAD").strip(), git(wt, "rev-parse", commit).strip())
        self.assertEqual(git(wt, "status", "--porcelain", "--untracked-files=all"), "", "worktree not clean")
        self.assertEqual(git(wt, "diff-files", "--name-only"), "", "index stat cache is stale")

    def assertTransplanted(self, logs, reused: int, entries: int = 9) -> None:
        out = "\n".join(logs.output)
        if WINDOWS:  # where the index isn't transplanted, and every file's hashed once
            self.assertIn("built from tree", out)
        else:
            self.assertIn(f"reused cached stat data for {reused} of {entries} entries", out)

    def create(self, branch, path=None, **kw) -> Path:
        dest = create_worktree(branch, path or self.tmp / "wts" / branch, source=self.repo, **kw)
        listed = [os.path.normcase(os.path.realpath(line[len("worktree "):]))  # Windows' with forward slashes
                  for line in git(self.repo, "worktree", "list", "--porcelain").splitlines() if line.startswith("worktree ")]
        self.assertEqual(listed.count(os.path.normcase(str(dest))), 1)
        return dest

    # ------------------------------------------------------------------ tests

    def test_clones_where_expected(self):
        expect = os.environ.get("COW_WORKTREE_EXPECT_CLONES")
        if expect is None:
            self.skipTest("COW_WORKTREE_EXPECT_CLONES isn't set")
        self.assertEqual(clones(), expect == "1", f"cloning in {tempfile.gettempdir()}")

    def test_falls_back_to_a_regular_checkout_where_it_cant_clone(self):
        unsupported = cow_worktree.CloneUnsupported(errno.ENOTSUP, "no clones here", str(self.repo))
        with mock.patch.object(cow_worktree, "_check_clonable", side_effect=unsupported), \
                mock.patch.object(cow_worktree, "_warn") as warn:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertIn("copy-on-write cloning unavailable (no clones here)", warn.call_args.args[0])
        for rel in ["node_modules", ".env", "build"]:
            self.assertFalse((wt / rel).exists(), rel)

    def test_a_file_that_cant_be_cloned_falls_back_leaving_nothing_behind(self):
        def partly(src, dest, skip):
            (dest / "node_modules").mkdir()
            (dest / "node_modules/half.js").write_bytes(b"half\n")
            raise PermissionError(errno.EACCES, "Permission denied", str(self.repo / "node_modules/locked.js"))

        with mock.patch.object(cow_worktree, "_check_clonable"), \
                mock.patch.object(cow_worktree, "_clone_tree", side_effect=partly), \
                mock.patch.object(cow_worktree, "_warn") as warn:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertIn("couldn't clone", warn.call_args.args[0])
        self.assertIn("locked.js", warn.call_args.args[0])
        self.assertFalse((wt / "node_modules").exists())

    @needs_clones
    def test_big_files_clone_whole_and_independent(self):
        data = os.urandom(3 * 65536 + 1234)  # a few clusters, and not a whole number of them
        (self.repo / "build/big.bin").write_bytes(data)
        wt = self.create("topic")
        self.assertEqual((wt / "build/big.bin").read_bytes(), data)
        with open(wt / "build/big.bin", "r+b") as f:
            f.seek(70000)
            f.write(b"changed")
        self.assertEqual((self.repo / "build/big.bin").read_bytes(), data)

    @needs_clones
    def test_new_branch_is_clean_complete_and_keeps_ignored_files(self):
        with self.assertLogs("cow_worktree", "DEBUG") as logs:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertEqual(git(wt, "symbolic-ref", "HEAD").strip(), "refs/heads/topic")
        for rel in ["node_modules/pkg/index.js", ".env", "build/out.o"]:
            self.assertEqual((wt / rel).read_bytes(), (self.repo / rel).read_bytes(), rel)
        # mtimes survive, so mtime-based build caches (make, cargo, tsc --incremental...) stay warm
        self.assertEqual((wt / "src/app.py").stat().st_mtime_ns, (self.repo / "src/app.py").stat().st_mtime_ns)
        # every entry's stat data was reused (except empty.txt: size-0 entries are always
        # re-verified, since git uses size 0 to mark "racily clean" entries), so no file was hashed
        self.assertTransplanted(logs, 8)

    @needs_clones
    def test_clones_are_independent_copies(self):
        wt = self.create("topic")
        (wt / "src/app.py").write_bytes(b"changed in worktree\n")
        (wt / "node_modules/pkg/index.js").write_bytes(b"patched dep\n")
        self.assertEqual((self.repo / "src/app.py").read_bytes(), b"print('app')\n" * 50)
        self.assertEqual((self.repo / "node_modules/pkg/index.js").read_bytes(), b"module.exports = 1\n")
        (self.repo / "README.md").write_bytes(b"changed in source\n")
        self.assertEqual((wt / "README.md").read_bytes(), b"# hello\n")

    def test_uncommitted_and_untracked_source_state_does_not_leak(self):
        r = self.repo
        (r / "README.md").write_bytes(b"unstaged edit\n")
        (r / "src/app.py").write_bytes(b"staged edit\n")
        git(r, "add", "src/app.py")
        (r / "staged_new.txt").write_bytes(b"new\n")
        git(r, "add", "staged_new.txt")
        (r / "intent.txt").write_bytes(b"i-t-a\n")
        git(r, "add", "-N", "intent.txt")
        (r / "untracked.txt").write_bytes(b"junk\n")
        (r / "untracked_dir/deep").mkdir(parents=True)
        (r / "untracked_dir/deep/x").write_bytes(b"junk\n")
        (r / "src/util/helpers.py").unlink()
        (r / "bin/run.sh").chmod(0o644)
        before = git(r, "status", "--porcelain")

        wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        for junk in ["staged_new.txt", "intent.txt", "untracked.txt", "untracked_dir"]:
            self.assertFalse((wt / junk).exists(), junk)
        self.assertEqual((wt / ".env").exists(), clones())
        self.assertEqual(git(r, "status", "--porcelain"), before, "source worktree was modified")

    def test_existing_branch_with_different_content(self):
        wt = self.create("feature")
        self.assertMatchesCommit(wt, "feature")
        self.assertEqual(git(wt, "symbolic-ref", "HEAD").strip(), "refs/heads/feature")
        self.assertFalse((wt / "src/util/helpers.py").exists())
        self.assertEqual((wt / "node_modules/pkg/index.js").exists(), clones())

    def test_new_branch_from_base(self):
        wt = self.create("from-feature", base="feature")
        self.assertMatchesCommit(wt, "feature")
        self.assertEqual(git(wt, "symbolic-ref", "HEAD").strip(), "refs/heads/from-feature")

    def test_branch_checked_out_elsewhere_fails_before_doing_anything(self):
        before = git(self.repo, "worktree", "list", "--porcelain")
        with self.assertRaisesRegex(WorktreeError, "already checked out"):
            create_worktree("main", self.tmp / "wts/main", source=self.repo)
        self.assertFalse((self.tmp / "wts/main").exists())
        self.assertEqual(git(self.repo, "worktree", "list", "--porcelain"), before)

    def test_failure_midway_cleans_up(self):
        before = git(self.repo, "worktree", "list", "--porcelain")
        with mock.patch.object(cow_worktree, "_check_clonable"), \
                mock.patch.object(cow_worktree, "_clone_tree", side_effect=RuntimeError("boom")):
            with self.assertRaisesRegex(RuntimeError, "boom"):
                create_worktree("topic", self.tmp / "wts/topic", source=self.repo)
        self.assertFalse((self.tmp / "wts/topic").exists())
        self.assertEqual(git(self.repo, "worktree", "list", "--porcelain"), before)
        self.assertEqual(git(self.repo, "branch", "--list", "topic"), "")

    def test_nested_worktrees_are_not_cloned(self):
        # Like Claude Code's .claude/worktrees/<name>, or a dest inside the source.
        git(self.repo, "worktree", "add", "-q", ".claude/worktrees/other", "-b", "other")
        wt = self.create("topic", self.repo / ".worktrees/topic")
        self.assertFalse((wt / ".claude/worktrees/other").exists())
        self.assertFalse((wt / ".worktrees").exists())
        self.assertEqual(git(wt, "status", "--porcelain", "--untracked-files=all"), "")

    def test_remote_branch_gets_a_tracking_branch(self):
        clone = self.tmp / "clone"
        git(self.tmp, "clone", "-q", str(self.repo), str(clone))
        self.repo = clone  # create() clones from self.repo
        wt = self.create("feature")
        self.assertMatchesCommit(wt, "origin/feature")
        self.assertEqual(git(wt, "rev-parse", "--abbrev-ref", "feature@{upstream}").strip(), "origin/feature")

    def test_remote_base_sets_upstream(self):
        clone = self.tmp / "clone"
        git(self.tmp, "clone", "-q", str(self.repo), str(clone))
        self.repo = clone
        wt = self.create("mine", base="origin/feature")
        self.assertMatchesCommit(wt, "origin/feature")
        self.assertEqual(git(wt, "rev-parse", "--abbrev-ref", "mine@{upstream}").strip(), "origin/feature")

    def test_a_branch_on_several_remotes_is_ambiguous(self):
        # As `git worktree add <branch>`: refused, unless checkout.defaultRemote chooses one.
        for name, text in (("origin", "from origin\n"), ("upstream", "from upstream\n")):
            bare = self.tmp / f"{name}.git"
            git(self.tmp, "init", "-q", "--bare", "-b", "main", str(bare))
            git(self.repo, "remote", "add", name, str(bare))
            git(self.repo, "push", "-q", name, "main")
            git(self.repo, "checkout", "-q", "-b", f"{name}-only")
            (self.repo / "README.md").write_bytes(text.encode())
            git(self.repo, "commit", "-qam", f"topic on {name}")
            git(self.repo, "push", "-q", name, f"{name}-only:topic")
            git(self.repo, "checkout", "-q", "main")
            git(self.repo, "branch", "-D", f"{name}-only")
        git(self.repo, "fetch", "-q", "--all")
        with self.assertRaisesRegex(WorktreeError, "exists on several remotes"):
            create_worktree("topic", self.tmp / "wts/topic", source=self.repo)
        self.assertFalse((self.tmp / "wts/topic").exists())
        self.assertEqual(git(self.repo, "branch", "--list", "topic"), "")
        git(self.repo, "config", "checkout.defaultRemote", "upstream")
        wt = self.create("topic")
        self.assertMatchesCommit(wt, "upstream/topic")
        self.assertEqual(git(wt, "rev-parse", "--abbrev-ref", "topic@{upstream}").strip(), "upstream/topic")

    @unittest.skipIf(WINDOWS, "a venv's scripts are .exe launchers there (the next test)")
    @needs_clones
    def test_a_cloned_virtualenv_runs_and_imports_the_new_worktrees_code(self):
        repo = self.repo
        (repo / "src/mypkg").mkdir(parents=True)
        (repo / "src/mypkg/__init__.py").write_bytes(b"")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "mypkg")
        link = self.tmp / "link"  # made through a link to the repo, it records that spelling of its path
        os.symlink(repo, link)
        subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(link / ".venv")], check=True)
        venv = repo / ".venv"
        (venv / ".gitignore").write_bytes(b"*\n")  # uv's and Python 3.13's: ignored by nothing else
        site = next(venv.glob("lib/*/site-packages"))
        # An editable install, as uv and pip make them, and a path that only starts like the repo's.
        private = str(repo)[len("/private"):] if sys.platform == "darwin" and str(repo).startswith("/private/") else None
        (site / "_mypkg.pth").write_text(f"{repo}/src\n{repo}-other/src\n" + (f"{private}/src\n" if private else ""))
        (site / "__editable___mypkg_0_1_finder.py").write_text(f"MAPPING: dict[str, str] = {{'mypkg': '{repo}/src/mypkg'}}\n")
        (site / "mypkg-0.1.dist-info").mkdir()
        (site / "mypkg-0.1.dist-info/direct_url.json").write_text(json.dumps({"dir_info": {"editable": True}, "url": f"file://{repo}"}))
        (venv / "bin/mytool").write_text(f"#!{link}/.venv/bin/python\nimport mypkg\nprint(mypkg.__file__)\n")  # a console script
        (venv / "bin/mytool").chmod(0o755)
        before = {p: p.read_bytes() for p in [*site.iterdir(), venv / "bin/mytool", venv / "bin/activate", venv / "pyvenv.cfg"] if p.is_file()}

        with self.assertLogs("cow_worktree", "DEBUG") as logs, mock.patch.object(cow_worktree, "_warn") as warn:
            wt = self.create("topic")
        warn.assert_not_called()
        self.assertMatchesCommit(wt, "main")
        env = {k: v for k, v in os.environ.items() if k not in ("PYTHONPATH", "PYTHONHOME", "VIRTUAL_ENV")}

        def run(*args) -> str:
            return subprocess.run(args, env=env, capture_output=True, encoding="utf-8", check=True).stdout.strip()

        mine = str(wt / "src/mypkg/__init__.py")
        self.assertEqual(run(str(wt / ".venv/bin/python"), "-c", "import mypkg; print(mypkg.__file__)"), mine)
        self.assertEqual(run(str(wt / ".venv/bin/mytool")), mine)
        self.assertEqual(run(str(venv / "bin/mytool")), str(repo / "src/mypkg/__init__.py"))
        site_wt = wt / site.relative_to(repo)
        self.assertEqual((site_wt / "_mypkg.pth").read_text().splitlines(),
                         [f"{wt}/src", f"{repo}-other/src"] + ([f"{wt}/src"] if private else []))
        self.assertIn(f"'mypkg': '{wt}/src/mypkg'", (site_wt / "__editable___mypkg_0_1_finder.py").read_text())
        self.assertEqual(json.loads((site_wt / "mypkg-0.1.dist-info/direct_url.json").read_text())["url"], f"file://{wt}")
        activate = (wt / ".venv/bin/activate").read_text()
        self.assertIn(f"{wt}/.venv", activate)
        self.assertNotIn(str(link), activate)
        for p, data in before.items():  # the source's venv as it was
            self.assertEqual(p.read_bytes(), data, p)
        self.assertIn("virtualenv .venv/: re-pointed", "\n".join(logs.output))

    @needs_clones
    def test_warns_of_a_cloned_virtualenvs_launchers(self):
        (self.repo / ".git/info/exclude").write_bytes(b".venv/\n")
        (self.repo / ".venv/Scripts").mkdir(parents=True)
        (self.repo / ".venv/pyvenv.cfg").write_bytes(b"home = C:\\Python312\n")
        # As pip and uv make them for Windows: an .exe with the venv's Python's path in it, which can't be rewritten.
        python = os.fsencode(self.repo / ".venv/Scripts/python.exe")
        launcher = b"MZ\x90\x00" + bytes(64) + b"#!" + python + b"\r\nPK\x05\x06" + bytes(18)
        (self.repo / ".venv/Scripts/pytest.exe").write_bytes(launcher)
        with mock.patch.object(cow_worktree, "_warn") as warn:
            wt = self.create("topic")
        warn.assert_called_once()
        self.assertIn(".venv/ is a Python virtualenv whose launchers (Scripts/pytest.exe)", warn.call_args.args[0])
        self.assertEqual((wt / ".venv/Scripts/pytest.exe").read_bytes(), launcher)
        with mock.patch.object(cow_worktree, "_warn") as warn:
            wt = self.create("topic2", exclude=[".venv"])
        warn.assert_not_called()
        self.assertFalse((wt / ".venv").exists())

    @needs_clones
    def test_finds_virtualenvs_deeper_in(self):
        (self.repo / ".git/info/exclude").write_bytes(b".venv/\n.direnv/\n")
        venvs = ["services/api/.venv", ".direnv/python-3.12"]  # in a folder; and direnv's, in an ignored folder
        for rel in venvs:
            (self.repo / rel / "lib/python3.12/site-packages").mkdir(parents=True)
            (self.repo / rel / "pyvenv.cfg").write_bytes(b"home = /usr/bin\n")
            (self.repo / rel / "lib/python3.12/site-packages/_mypkg.pth").write_text(os.path.join(self.repo, "src") + "\n")
        wt = self.create("topic")
        for rel in venvs:
            self.assertEqual((wt / rel / "lib/python3.12/site-packages/_mypkg.pth").read_text(), os.path.join(wt, "src") + "\n", rel)

    def test_without_ignored_files(self):
        wt = self.create("topic", include_ignored=False)
        self.assertMatchesCommit(wt, "main")
        for rel in ["node_modules", ".env", "build"]:
            self.assertFalse((wt / rel).exists(), rel)

    @needs_clones
    def test_index_v4(self):
        git(self.repo, "update-index", "--index-version", "4")
        with self.assertLogs("cow_worktree", "DEBUG") as logs:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertTransplanted(logs, 8)

    @needs_clones
    def test_stat_preserving_modification_is_caught(self):
        # Same size, mtime put back: only ctime/inode reveal the edit. (git with
        # core.checkStat=minimal would be fooled; the transplant must not be.)
        p = self.repo / "README.md"
        st = p.stat()
        p.write_bytes(b"# HELLO\n")
        os.utime(p, ns=(st.st_atime_ns, st.st_mtime_ns))
        with self.assertLogs("cow_worktree", "DEBUG") as logs:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertTransplanted(logs, 7)

    @needs_clones
    def test_racy_entries_are_not_trusted(self):
        # Pretend the index was written before the files were last touched: every entry is
        # "racily clean" and must be re-verified by hashing rather than reused.
        index = self.repo / ".git/index"
        os.utime(index, ns=(0, 10**9))
        with self.assertLogs("cow_worktree", "DEBUG") as logs:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertTransplanted(logs, 0)

    @needs_clones
    def test_split_index_falls_back_to_hashing(self):
        git(self.repo, "update-index", "--split-index")
        with self.assertLogs("cow_worktree", "DEBUG") as logs:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertIn("built from tree", "\n".join(logs.output))

    def test_submodules_are_left_uninitialized(self):
        sub = self.tmp / "sub"
        git(self.tmp, "init", "-q", "-b", "main", str(sub))
        (sub / "f.txt").write_text("sub\n")
        git(sub, "add", "-A")
        git(sub, "commit", "-q", "-m", "sub")
        git(self.repo, "-c", "protocol.file.allow=always", "submodule", "add", "-q", str(sub), "vendor/sub")
        git(self.repo, "commit", "-q", "-m", "add submodule")
        wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertEqual(list((wt / "vendor/sub").iterdir()), [])  # same as `git worktree add`

    def test_post_checkout_hook_runs_once_like_git_worktree_add(self):
        hook = self.repo / ".git/hooks/post-checkout"
        log = self.tmp / "hook.log"
        hook.write_bytes(f'#!/bin/sh\necho "$@ $(git rev-parse --show-toplevel)" >> "{log.as_posix()}"\nexit 3\n'.encode())
        hook.chmod(0o755)
        with mock.patch.object(cow_worktree, "_warn") as warn:
            wt = self.create("topic")
        head = git(self.repo, "rev-parse", "main").strip()
        self.assertEqual(log.read_text(), f"{'0' * 40} {head} 1 {wt.as_posix()}\n")
        self.assertIn("post-checkout hook exited with status 3", warn.call_args.args[0])
        self.assertMatchesCommit(wt, "main")  # a failing hook doesn't undo the worktree

    def test_ignores_git_env_vars_from_hooks(self):
        with mock.patch.dict(os.environ, {"GIT_DIR": str(self.repo / ".git"), "GIT_INDEX_FILE": "/nonexistent"}):
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")

    # ------------------------------------------------------------------ Claude Code hook adapter

    HOOK = Path(__file__).resolve().parent.parent / "claude_worktree_hook.py"

    def run_hook(self, cmd: str, event: dict, *extra: str, cwd=None) -> subprocess.CompletedProcess:
        payload = {"session_id": "abc123", "transcript_path": "/dev/null", "cwd": str(cwd or self.repo),
                   "hook_event_name": "WorktreeCreate" if cmd == "create" else "WorktreeRemove", **event}
        return subprocess.run([sys.executable, str(self.HOOK), cmd, *extra], input=json.dumps(payload),
                              capture_output=True, encoding="utf-8", cwd=cwd or self.repo)

    def test_claude_hook_create_reopen_and_remove(self):
        res = self.run_hook("create", {"name": "bold-oak-a3f2"})
        self.assertEqual(res.returncode, 0, res.stderr)
        wt = self.repo / ".claude/worktrees/bold-oak-a3f2"
        self.assertEqual(res.stdout, f"{wt}\n")  # the path and nothing else on stdout
        self.assertMatchesCommit(wt, "main")
        self.assertEqual(git(wt, "symbolic-ref", "HEAD").strip(), "refs/heads/worktree-bold-oak-a3f2")
        self.assertEqual((wt / ".env").exists(), clones())

        again = self.run_hook("create", {"name": "bold-oak-a3f2"})
        self.assertEqual((again.returncode, again.stdout), (0, f"{wt}\n"))

        res = self.run_hook("remove", {"worktree_path": str(wt)})
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertFalse(wt.exists())
        self.assertEqual(git(self.repo, "branch", "--list", "worktree-bold-oak-a3f2"), "")

    def test_claude_hook_remove_keeps_a_branch_with_unique_commits(self):
        wt = Path(self.run_hook("create", {"name": "keep-me"}).stdout.strip())
        (wt / "work.txt").write_text("precious\n")
        git(wt, "add", "work.txt")
        git(wt, "commit", "-q", "-m", "work")
        res = self.run_hook("remove", {"worktree_path": str(wt)})
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertFalse(wt.exists())
        self.assertIn("kept branch worktree-keep-me", res.stderr)
        self.assertNotEqual(git(self.repo, "branch", "--list", "worktree-keep-me"), "")

    def test_claude_hook_branches_from_origin_head_without_tracking_it(self):
        clone = self.tmp / "clone"
        git(self.tmp, "clone", "-q", str(self.repo), str(clone))
        (clone / "local.txt").write_text("unpushed\n")
        git(clone, "add", "local.txt")
        git(clone, "commit", "-q", "-m", "local only")
        wt = Path(self.run_hook("create", {"name": "fresh"}, cwd=clone).stdout.strip())
        self.assertMatchesCommit(wt, "origin/main")
        self.assertEqual(git(wt, "rev-parse", "--abbrev-ref", "@{upstream}", check=False), "")
        head = Path(self.run_hook("create", {"name": "head"}, "--base-ref", "head", cwd=clone).stdout.strip())
        self.assertMatchesCommit(head, "main")

    def test_claude_hook_refuses_bad_input(self):
        res = self.run_hook("create", {"name": "../escape"})
        self.assertEqual(res.returncode, 1)
        self.assertFalse((self.repo / ".claude").exists())
        outside = self.tmp / "not-a-worktree"
        outside.mkdir()
        res = self.run_hook("remove", {"worktree_path": str(outside)})
        self.assertEqual(res.returncode, 1)
        self.assertTrue(outside.exists())

    # ------------------------------------------------------------------ Windows

    @unittest.skipUnless(WINDOWS, "Windows")
    @needs_clones
    def test_windows_junctions_into_the_worktree_point_into_the_clone(self):
        # pnpm's (and npm workspaces') links on Windows: junctions, whose targets are absolute.
        nm = self.repo / "node_modules"
        (nm / ".pnpm/pkg@1/node_modules/pkg").mkdir(parents=True)
        (nm / ".pnpm/pkg@1/node_modules/pkg/index.js").write_bytes(b"pnpm\n")
        cow_worktree._make_junction(str(nm / ".pnpm/pkg@1/node_modules/pkg"), str(nm / "linked"))
        outside = self.tmp / "outside"
        outside.mkdir()
        cow_worktree._make_junction(str(outside), str(nm / "away"))
        wt = self.create("topic")

        def target(p: Path) -> str:
            return os.path.normcase(cow_worktree._short(os.readlink(p)))

        self.assertEqual(target(wt / "node_modules/linked"), os.path.normcase(str(wt / "node_modules/.pnpm/pkg@1/node_modules/pkg")))
        self.assertEqual((wt / "node_modules/linked/index.js").read_bytes(), b"pnpm\n")
        self.assertEqual(target(wt / "node_modules/away"), os.path.normcase(str(outside)))
        (wt / "node_modules/linked/index.js").write_bytes(b"changed\n")
        self.assertEqual((nm / "linked/index.js").read_bytes(), b"pnpm\n")

    @unittest.skipUnless(WINDOWS, "Windows")
    @needs_clones
    def test_windows_long_paths_read_only_files_and_times(self):
        deep = Path("node_modules", *(c * 60 for c in "defgh"))  # 300+ characters in all
        os.makedirs(cow_worktree._long(str(self.repo / deep)))
        Path(cow_worktree._long(str(self.repo / deep / "deep.js"))).write_bytes(b"deep\n")
        ro = self.repo / "node_modules/ro.js"
        ro.write_bytes(b"read-only\n")
        os.utime(ro, ns=(1_600_000_000_123_456_700, 1_600_000_000_987_654_300))
        os.chmod(ro, stat.S_IREAD)
        wt = self.create("topic")
        self.assertEqual(Path(cow_worktree._long(str(wt / deep / "deep.js"))).read_bytes(), b"deep\n")
        self.assertFalse(os.stat(wt / "node_modules/ro.js").st_mode & stat.S_IWRITE)
        self.assertEqual(os.stat(wt / "node_modules/ro.js").st_mtime_ns, 1_600_000_000_987_654_300)
        self.assertEqual((wt / "node_modules/ro.js").read_bytes(), b"read-only\n")

    @unittest.skipUnless(WINDOWS, "Windows")
    def test_windows_removing_never_follows_a_junction(self):
        target = self.tmp / "target"
        target.mkdir()
        (target / "keep.txt").write_bytes(b"keep\n")
        tree = self.tmp / "tree"
        tree.mkdir()
        cow_worktree._make_junction(str(target), str(tree / "j"))
        cow_worktree._remove(tree / "j")
        self.assertFalse(os.path.lexists(tree / "j"))
        cow_worktree._make_junction(str(target), str(tree / "j"))
        (tree / "ro.txt").write_bytes(b"ro\n")
        os.chmod(tree / "ro.txt", stat.S_IREAD)
        cow_worktree._remove(tree)
        self.assertFalse(tree.exists())
        self.assertEqual((target / "keep.txt").read_bytes(), b"keep\n")


if __name__ == "__main__":
    unittest.main()
