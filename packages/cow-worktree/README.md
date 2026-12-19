# cow-worktree

The core of the [Void](../../README.md) monorepo: the copy-on-write worktrees its chats work in.

`create_worktree(branch)`: a git worktree made by **copy-on-write cloning** an existing
worktree instead of checking every file out. You get the tracked files *and* the
gitignored state (`node_modules`, `.env`, build caches) in a fraction of the time
`git worktree add` takes, using almost no extra disk. It clones on macOS (APFS), Linux
(btrfs, XFS) and Windows (ReFS, which Dev Drives are); anywhere else (ext4, NTFS, another
volume) it's a plain `git worktree add`. No dependencies beyond Python 3.9+ and git.

```bash
python3 cow_worktree.py my-feature -v            # new branch off HEAD -> ../<repo>.worktrees/my-feature
python3 cow_worktree.py existing-branch ~/wt/x   # existing local branch, or one that only exists on origin
python3 cow_worktree.py my-feature --base origin/main --exclude dist
python3 cow_worktree.py agent-1 --with-changes   # new branch off HEAD, your uncommitted changes in it too
```

To get a `cow-worktree` command instead, install the package with `pipx install .` (or
`pip install .`) from this directory.

```python
from cow_worktree import create_worktree
path = create_worktree("my-feature")   # remove later with plain `git worktree remove <path>`
```

The result is an ordinary worktree. Tracked files match the branch exactly, the index
is fresh, and the source's uncommitted changes and untracked files are *not* carried
over, unless you ask for them with `--with-changes` (`with_changes=True`): then a new
branch off the source's HEAD starts with them, staged, unstaged and untracked, a snapshot
taken as it's made (Void's agents start so, from their task's worktree). Gitignored files
are carried over as a snapshot.

## Results

These numbers come from synthetic repos shaped like a JS monorepo (`bench/make_repo.py`) on an
M5 MacBook with APFS and Apple git 2.54, measured with `bench/bench.py`.

**Medium: 20k tracked files (320 MB), plus an ignored 40k-file `node_modules` and a `dist/`** (median of 3 runs)

| strategy | time | extra disk | first `git status` | includes node_modules / .env / dist |
|---|---:|---:|---:|:---:|
| `git worktree add` | 1.80 s | 374 MB | 173 ms | no |
| `git worktree add` with `checkout.workers=0` | 1.05 s | 374 MB | 269 ms | no |
| …then `cp -c -R node_modules dist .env` (what most CoW worktree tools do) | 5.53 s | 392 MB | 425 ms | yes |
| **`create_worktree`** | **0.90 s** | **22 MB** | **72 ms** | **yes** |

**Large: 100k tracked files (1.7 GB), plus an ignored 150k-file `node_modules` (1.2 GB) and a `dist/`** (median of 2 runs)

| strategy | time | extra disk | first `git status` | includes node_modules / .env / dist |
|---|---:|---:|---:|:---:|
| `git worktree add` | 12.25 s | 1,881 MB | 471 ms | no |
| `git worktree add` with `checkout.workers=0` | 6.05 s | 1,869 MB | 668 ms | no |
| …then `cp -c -R node_modules dist .env` | 26.41 s | 1,923 MB | 1,163 ms | yes |
| **`create_worktree`** | **4.35 s** | **95 MB** | **185 ms** | **yes** |

Takeaways:
- On disk, the worktree is nearly free: about 20x less extra disk than git uses, and it
  already contains the `node_modules` you would otherwise reinstall.
- It's 2–3x faster than `git worktree add` (1.2–1.4x faster than parallel checkout), even
  though it also brings along the ignored files, which are as big again as the tracked ones.
- In the large repo, the 4.2 s break down as:
  - about 2.5 s of APFS cloning 265k files, which is the floor;
  - about 1.0 s for the Python index transplant (100k entries, two `lstat` each), the obvious
    next thing to speed up with threads or a compiled port;
  - about 0.35 s for reset and clean;
  - about 0.13 s for checkout.
- Per-file cloning (`cp -c`, `copyfile(3)`) is the slow part of existing tools. Cloning
  60k files one at a time takes about 6 s. `clonefile(2)` on a whole directory takes 0.4 s.
- The first `git status` is fast because cloned files keep their mtimes. After a fresh
  checkout, every file has an mtime close to the index's, so git has to re-check those
  "racily clean" entries.

**On Linux** (the medium repo, in Docker on the same Mac, on loopback filesystems, so only the
comparisons count): `create_worktree` took 1.0 s on btrfs and on XFS, `git worktree add` 1.2–1.3 s
(0.5–0.9 s with `checkout.workers=0`); 2–40 MB of extra disk against 360–380 MB; a first
`git status` of 15–19 ms against 140–280 ms. On ext4, which can't clone, it took as long as
`git worktree add`, being that.

## How it works

0. It clones one of the source's files next to `<dest>` and deletes it again. If that fails
   (another volume, or ext4, NTFS and other filesystems that can't clone), it runs a plain
   `git worktree add` instead, and prints a warning.
1. `git worktree add --no-checkout --detach <dest> <source HEAD>` registers the worktree
   without writing any files.
2. It reads a snapshot of the source worktree's index.
3. It clones the source worktree into `<dest>` with **one `clonefile(2)` per top-level
   entry**. Each call clones a whole directory tree atomically. It descends only into
   directories that contain something to skip: `.git`, other worktrees nested inside
   (like `.claude/worktrees/*`), submodules, and your `exclude`s. Linux and Windows have no
   directory clone, so there it goes file by file: on Linux with `cp -a --reflink=always`
   (`FICLONE`), one per top-level entry; on Windows with `FSCTL_DUPLICATE_EXTENTS_TO_FILE`,
   on threads, re-pointing junctions into the source (pnpm's and npm's links, which are
   absolute) at the same place in the clone.
4. **Python virtualenvs** are re-pointed at the new worktree. A venv records its own absolute
   path: in its scripts' shebangs, its `activate` scripts and `pyvenv.cfg`, and in editable
   installs (`uv sync`, `pip install -e .`), whose `.pth` files, finders and `direct_url.json`
   name the project's folder. In each ignored folder with a `pyvenv.cfg` (found while the clone
   runs), wherever the clone names the source, it's rewritten to name the new worktree: its
   scripts run its own Python, which imports the new worktree's code.
5. **Index transplant.** Clones get new inode numbers and ctimes, so git's stat cache
   doesn't match them. Git would then re-hash every tracked file with its slow,
   collision-detecting SHA-1, which took 3 s for 320 MB here and erased the whole
   speedup. Instead, the source's index is copied, and each entry's cached stat data is
   re-pointed at the clone. This only happens for entries git itself would trust in the
   source: the source file's stat data still matches exactly *after* the clone, and the
   entry isn't "racy". Every other entry gets zeroed stat data, so git hashes just those.
6. `git update-index --refresh` hashes only the entries the transplant couldn't vouch for.
7. `git reset --hard` and `git clean -ffd` undo the source's uncommitted changes and drop
   its untracked files, rewriting only files that actually differ. Ignored files stay.
8. `git checkout [-b] <branch>` writes only the files that differ between the source's
   HEAD and the branch. On another commit, `git clean -ffd` then drops what the source
   ignored and the branch doesn't, which would otherwise show up as untracked.
9. Finally, the `post-checkout` hook runs with the same arguments `git worktree add` would
   pass it.

If a file can't be cloned partway through (one open without sharing, on Windows, say), it
starts over as a regular checkout and prints a warning: never worse than `git worktree add`.

## FAQ

**Is it possible?** Yes. APFS (`clonefile(2)`), btrfs/XFS/bcachefs/ZFS 2.2+ (`FICLONE`
reflinks) and ReFS can make files that share data blocks until either copy is written.
The hard part isn't the cloning. It's convincing git that the clones are clean without
re-reading them, which is step 5 above.

**Is this already what git does?** Partly. Linked worktrees share the object database,
refs and config, so history isn't duplicated. But `git worktree add` inflates and writes
every tracked file, with no reflink/clonefile support. It doesn't copy any
untracked or ignored files, and it doesn't reuse stat data. (`git clone --local`
hardlinks *object files*, which is a different thing; `checkout.workers` parallelizes the writes.)

**Is it a good idea?** CoW clones, yes, with the caveats below. Symlinks, mostly no:
- You can't symlink **tracked files**. Git sees a type change, and an edit through the
  link changes the other worktree, which defeats the isolation that's the point of worktrees.
- Symlinked **`node_modules` / `.venv` / build dirs** become shared mutable state. An
  `npm install` in one worktree changes all of them, branches with different lockfiles
  fight over it, and tools write caches into it (`node_modules/.cache`, `.vite`).
  Node also resolves symlinks to their real path, so module resolution and identity
  happen in the *source* tree (think duplicate React instances, and Jest/webpack/tsc quirks).
- Symlinks are fine for **immutable, content-addressed caches**, which is what the
  pnpm store, uv's cache and the cargo registry already are, so leave those to the package manager.
- Hardlinks are worse still: an in-place write changes both copies.

CoW clones behave like independent real files, so isolation is exact and the sharing is invisible.

## Caveats

- **Needs the same volume, on a filesystem that clones:** APFS; btrfs, XFS (made with
  `reflink=1`, mkfs.xfs's default since 2019), bcachefs, ZFS 2.2+ with block cloning on;
  ReFS or a Dev Drive. ext4 and NTFS can't, so there (and across volumes) it's a plain
  `git worktree add`.
- **Ignored files are a snapshot of the source.** That's what you want for dependencies
  and caches. But anything that records absolute paths either cross-wires or misses:
  - **Python virtualenvs** are re-pointed at the new worktree (step 4), except Windows'
    `Scripts\*.exe` launchers, which can't be rewritten. Those would still run the source's
    Python, so the tool warns about them: recreate that venv. `uv sync` is fast because uv
    clones from its cache.
  - CMake build dirs, which pin their source directory.
  - Some bundler caches. These just miss the cache.

  If a branch's lockfile differs from the source's, you still need to reinstall, but the
  install starts from a full `node_modules`.
- **Directory `clonefile` is "strongly discouraged"** by Apple's man page, which recommends
  `copyfile(3)`. That's the 6 s path. The directory clone is atomic, and if it fails the
  tool falls back to going entry by entry. A huge tree is one long kernel operation.
- **Disk accounting.** `du` counts clones at full size; free space (`df`) is what's real.
  Writing to shared blocks allocates new space, so a nearly full disk can hit `ENOSPC` later.
- **The transplant re-implements git's stat-trust rule, but stricter.** It compares every
  field regardless of `core.checkStat` and `core.trustCtime`, and it never trusts racy or
  size-0 entries. The tests cover stat-preserving edits, racy entries and index v4.
  A split index or sparse checkout falls back to letting git hash everything, which is
  correct but slower. So does Windows, always: Git for Windows records no inode or change
  time, so an edit that kept a file's size and mtime couldn't be told apart. To re-verify everything yourself: `git read-tree HEAD && git status`.
- **Not carried over:** uncommitted or untracked work (same as `git worktree add`), submodule
  checkouts (left uninitialized, same as `git worktree add`), and sparse-checkout settings.
- **If you write your own version,** don't copy the index and run `git reset --hard`. Reset
  rewrites every file whose stat data doesn't match, which is every clone, and un-shares them all.

## Use it from Claude Code

A [`WorktreeCreate` hook](https://code.claude.com/docs/en/hooks#worktreecreate) replaces Claude
Code's built-in `git worktree add`. Per its docs, that covers `claude --worktree`,
`EnterWorktree`, subagents with `isolation: worktree`, and background sessions. Add this to
`.claude/settings.json`:

```json
{
  "hooks": {
    "WorktreeCreate": [{"hooks": [{"type": "command",
        "command": "python3 /ABSOLUTE/PATH/TO/claude_worktree_hook.py create"}]}],
    "WorktreeRemove": [{"hooks": [{"type": "command",
        "command": "python3 /ABSOLUTE/PATH/TO/claude_worktree_hook.py remove"}]}]
  }
}
```

It keeps Claude Code's layout: `.claude/worktrees/<name>` on branch `worktree-<name>`,
based on `origin/HEAD`. Use `create --base-ref head` to branch from your current HEAD.
`.worktreeinclude` isn't needed, because every ignored file comes along. Run the removal
hook from the repository. It only removes registered worktrees directly under the main
checkout's `.claude/worktrees` and refuses links in that path. It deletes the
`worktree-<name>` branch only if that loses no commits.

Notes from the docs:
- Claude Code doesn't remove hook-created worktrees for subagents and workflow agents.
  Clean those up yourself.
- Its periodic sweep skips hook-created worktrees.

Not verified yet: whether the Claude desktop app's per-session worktrees go through this hook.

## Tests and benchmarks

```bash
python3 -m unittest discover -s tests -v       # 47 tests, ~30 s (or `pnpm test` from the repo root)
python3 bench/make_repo.py /tmp/cow-bench/repo  # add --tracked 100000 --ignored 150000 for a big one
python3 bench/bench.py /tmp/cow-bench/repo --runs 3
```

`bench.py --json <file>` also writes the medians as JSON. The website's race replays
`apps/website/src/data/medium.json` and `large.json`, which are in that format; see the root
README for the exact commands to regenerate them.

## Related tools

A quick search found several worktree helpers that CoW-copy selected ignored dirs after a
normal `git worktree add`, or that symlink `node_modules`. I haven't vetted them:
[worktree-boot](https://jsr.io/@kanchingyg/worktree-boot),
[@continuedev/worktree-tools](https://www.pkgstats.com/pkg:@continuedev/worktree-tools),
[wt-cli](https://github.com/bkildow/wt-cli), [vibe](https://gh.r-mj.com/kexi/vibe),
[worktree-setup](https://docs.rs/worktree-setup/).
What's different here: tracked files are cloned too, directories are cloned whole rather
than file by file, and the index is transplanted so git doesn't re-hash anything.
