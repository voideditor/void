#!/usr/bin/env python3
"""Generate a synthetic git repo for benchmarking worktree creation.

The repo looks roughly like a mid-sized JS/TS monorepo:

  packages/<pkg>/src/<dir>/<file>.ts   tracked, source-like (compressible) text
  node_modules/<pkg>/...                ignored -- the thing you'd normally `npm install`
  dist/                                 ignored build output
  .env                                  ignored secrets file

It also creates a `feature` branch that modifies, adds and deletes ~1% of files,
so checking out an existing, different branch can be benchmarked too.

    python3 bench/make_repo.py /tmp/somewhere/repo --tracked 20000 --ignored 40000
"""
from __future__ import annotations

import argparse
import random
import subprocess
from pathlib import Path

KEYWORDS = (
    "const let function return if else for while import export from default "
    "class extends new this await async try catch throw true false null undefined "
    "interface type implements readonly private public static"
).split()


def make_line_pool(rng: random.Random, n: int = 6000) -> list[str]:
    idents = ["".join(rng.choices("abcdefghijklmnopqrstuvwxyz", k=rng.randint(3, 12))) for _ in range(3000)]
    vocab = KEYWORDS + idents
    pool = []
    for _ in range(n):
        indent = "  " * rng.randint(0, 4)
        body = " ".join(rng.choices(vocab, k=rng.randint(2, 12)))
        pool.append(indent + body + rng.choice([";", " {", "}", ",", " =>", ""]))
    return pool


def text_blob(rng: random.Random, pool: list[str], approx_bytes: int, header: str) -> bytes:
    n_lines = max(1, approx_bytes // 40)
    return (header + "\n" + "\n".join(rng.choices(pool, k=n_lines)) + "\n").encode()


def file_size(rng: random.Random, median: float) -> int:
    # lognormal: lots of small files, a long tail of big ones
    return min(int(rng.lognormvariate(0, 1.0) * median), 2_000_000)


def write_tree(root: Path, prefix: str, n_files: int, median: int, ext: str,
               rng: random.Random, pool: list[str]) -> list[Path]:
    paths = []
    per_dir = 40
    for i in range(n_files):
        d = i // per_dir
        rel = Path(prefix.format(top=d // 25, mid=d % 25)) / f"file{i}{ext}"
        p = root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(text_blob(rng, pool, file_size(rng, median), f"// {rel} #{rng.getrandbits(64):x}"))
        paths.append(rel)
    return paths


def git(repo: Path, *args: str) -> None:
    subprocess.run(["git", "-C", str(repo), *args], check=True)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("dest", type=Path)
    ap.add_argument("--tracked", type=int, default=20_000, help="number of tracked files")
    ap.add_argument("--ignored", type=int, default=40_000, help="number of files in node_modules/")
    ap.add_argument("--tracked-median", type=int, default=6_000, help="median tracked file size (bytes)")
    ap.add_argument("--ignored-median", type=int, default=2_500, help="median node_modules file size (bytes)")
    ap.add_argument("--seed", type=int, default=1)
    args = ap.parse_args()

    rng = random.Random(args.seed)
    pool = make_line_pool(rng)
    repo: Path = args.dest
    if repo.exists():
        raise SystemExit(f"{repo} already exists")
    repo.mkdir(parents=True)
    git(repo, "init", "-q", "-b", "main")
    git(repo, "config", "user.email", "bench@example.com")
    git(repo, "config", "user.name", "bench")
    git(repo, "config", "gc.auto", "0")  # a background auto-gc would race our final repack

    tracked = write_tree(repo, "packages/pkg{top}/src/dir{mid}", args.tracked, args.tracked_median, ".ts", rng, pool)
    (repo / ".gitignore").write_text("node_modules/\ndist/\n.env\n")
    (repo / "package.json").write_text('{"name": "synthetic", "private": true}\n')
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", "initial")

    # A `feature` branch that differs from main in ~1% of files.
    git(repo, "checkout", "-q", "-b", "feature")
    sample = rng.sample(tracked, k=max(3, len(tracked) // 100))
    third = len(sample) // 3
    for rel in sample[:third]:
        (repo / rel).write_bytes(text_blob(rng, pool, 4000, f"// modified {rel}"))
    for rel in sample[third:2 * third]:
        (repo / rel).unlink()
    for i in range(third):
        p = repo / "packages/feature-only" / f"new{i}.ts"
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(text_blob(rng, pool, 4000, f"// new {i}"))
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", "feature work")
    git(repo, "checkout", "-q", "main")

    # Ignored stuff that a fresh `git worktree add` would NOT give you.
    write_tree(repo, "node_modules/dep{top}/lib{mid}", args.ignored, args.ignored_median, ".js", rng, pool)
    write_tree(repo, "dist/chunk{top}/part{mid}", max(1, args.tracked // 20), 20_000, ".js", rng, pool)
    (repo / ".env").write_text("API_KEY=not-a-real-key\n")

    # Real repos are packed; loose objects would make checkout look artificially slow/fast.
    # (Recent Apple git leaves duplicate packs + a multi-pack-index after a plain
    # `repack -ad`; dropping the MIDX and repacking again yields one clean pack.)
    for _ in range(2):
        git(repo, "repack", "-adq", "--no-cruft")
        (repo / ".git/objects/pack/multi-pack-index").unlink(missing_ok=True)
    git(repo, "prune", "--expire=now")
    print(f"created {repo}")


if __name__ == "__main__":
    main()
