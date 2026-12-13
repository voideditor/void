#!/usr/bin/env python3
"""Benchmark cow_worktree.create_worktree against `git worktree add`.

    python3 bench/make_repo.py /tmp/somewhere/repo
    python3 bench/bench.py /tmp/somewhere/repo --runs 3 [--json results.json]

Each strategy creates a worktree on a new branch, is timed, has its disk usage
measured (drop in free space on the volume), gets a `git status` timed, and is
then removed. Strategies run round-robin; medians are reported. `--json` writes
the medians in the format the website reads (apps/website/src/data/*.json).
"""
from __future__ import annotations

import argparse
import datetime
import json
import os
import platform
import shutil
import statistics
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from cow_worktree import create_worktree  # noqa: E402

IGNORED = ["node_modules", "dist", ".env"]  # what make_repo.py generates


def run(*args: str, cwd: Path) -> None:
    subprocess.run(args, cwd=cwd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def git_worktree_add(repo: Path, dest: Path, branch: str, *config: str) -> None:
    run("git", *config, "worktree", "add", "-q", "-b", branch, str(dest), cwd=repo)


# Cloning copies where the filesystem can (macOS's cp -c; GNU cp's reflinks), as other tools do.
CP = ["cp", "-c", "-R"] if sys.platform == "darwin" else ["cp", "-a", "--reflink=auto"]


def git_plus_cp(repo: Path, dest: Path, branch: str) -> None:
    git_worktree_add(repo, dest, branch, "-c", "checkout.workers=0")
    run(*CP, *[str(repo / p) for p in IGNORED if (repo / p).exists()], str(dest), cwd=repo)


# id -> (label, how to create a worktree). The ids are what the website keys on.
STRATEGIES = {
    "git": ("git worktree add",
            lambda r, d, b: git_worktree_add(r, d, b)),
    "git-parallel": ("git worktree add, checkout.workers=0",
                     lambda r, d, b: git_worktree_add(r, d, b, "-c", "checkout.workers=0")),
    "git-cp": (f"git worktree add, checkout.workers=0, then {' '.join(CP)} the ignored dirs",
               git_plus_cp),
    "cow": ("create_worktree",
            lambda r, d, b: create_worktree(b, d, source=r)),
}
if sys.platform == "win32":  # which has no cp
    del STRATEGIES["git-cp"]


def free_bytes(path: Path) -> int:
    if hasattr(os, "sync"):
        os.sync()
    time.sleep(0.3)
    return shutil.disk_usage(path).free


def machine_description() -> str:
    if sys.platform == "darwin":
        cpu = subprocess.run(["sysctl", "-n", "machdep.cpu.brand_string"], capture_output=True, text=True).stdout.strip()
        return f"{cpu}, macOS {platform.mac_ver()[0]}"
    return platform.platform()


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("repo", type=Path)
    ap.add_argument("--runs", type=int, default=3)
    ap.add_argument("--json", type=Path, metavar="PATH", help="also write the medians as JSON")
    args = ap.parse_args()
    repo = args.repo.resolve()
    out = repo.parent / "bench-worktrees"
    out.mkdir(exist_ok=True)

    samples: dict[str, dict[str, list[float]]] = {k: {"seconds": [], "status": [], "disk": []} for k in STRATEGIES}
    has_ignored: dict[str, bool] = {}
    for i in range(args.runs):
        for j, (sid, (label, create)) in enumerate(STRATEGIES.items()):
            branch, dest = f"bench-{i}-{j}", out / f"wt-{i}-{j}"
            before = free_bytes(out)
            t0 = time.perf_counter()
            create(repo, dest, branch)
            created = time.perf_counter() - t0
            used = before - free_bytes(out)
            t0 = time.perf_counter()
            status = subprocess.run(["git", "status", "--porcelain"], cwd=dest, capture_output=True, text=True,
                                    check=True).stdout
            status_time = time.perf_counter() - t0
            assert status == "", f"{label}: worktree not clean:\n{status[:500]}"
            has_ignored[sid] = (dest / "node_modules").is_dir()
            samples[sid]["seconds"].append(created)
            samples[sid]["status"].append(status_time)
            samples[sid]["disk"].append(used)
            run("git", "worktree", "remove", "--force", "--force", str(dest), cwd=repo)
            run("git", "branch", "-D", branch, cwd=repo)
            print(f"run {i + 1}/{args.runs}  {label:<45} {created * 1000:7.0f} ms", file=sys.stderr)

    tracked = len(subprocess.run(["git", "ls-files", "-z"], cwd=repo, capture_output=True, check=True).stdout.split(b"\0")) - 1
    results = [{
        "id": sid,
        "strategy": label,
        "seconds": round(statistics.median(samples[sid]["seconds"]), 3),
        "diskMB": round(statistics.median(samples[sid]["disk"]) / 1e6),
        "statusMs": round(statistics.median(samples[sid]["status"]) * 1000),
        "includesIgnored": has_ignored[sid],
    } for sid, (label, _) in STRATEGIES.items()]

    print(f"\n{tracked} tracked files; median of {args.runs} runs\n")
    print("| strategy | time to create | extra disk used | first `git status` | has node_modules etc. |")
    print("|---|---:|---:|---:|:---:|")
    for r in results:
        print(f"| {r['strategy']} | {r['seconds']:.2f} s | {r['diskMB']:,} MB | {r['statusMs']} ms | "
              f"{'yes' if r['includesIgnored'] else 'no'} |")

    if args.json:
        git_version = subprocess.run(["git", "--version"], capture_output=True, text=True).stdout.strip()
        args.json.write_text(json.dumps({
            "date": datetime.date.today().isoformat(),
            "machine": machine_description(),
            "git": git_version.removeprefix("git version "),
            "trackedFiles": tracked,
            "runs": args.runs,
            "results": results,
        }, indent=2) + "\n")
        print(f"\nwrote {args.json}", file=sys.stderr)


if __name__ == "__main__":
    main()
