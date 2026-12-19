#!/usr/bin/env python3
"""Claude Code WorktreeCreate / WorktreeRemove hooks backed by cow_worktree.

Claude Code lets a WorktreeCreate hook replace its built-in `git worktree add`
(used by `claude --worktree`, EnterWorktree, subagents with `isolation: worktree`,
background sessions). Add this to .claude/settings.json (or ~/.claude/settings.json):

  {
    "hooks": {
      "WorktreeCreate": [{"hooks": [{"type": "command",
          "command": "python3 /ABSOLUTE/PATH/TO/claude_worktree_hook.py create"}]}],
      "WorktreeRemove": [{"hooks": [{"type": "command",
          "command": "python3 /ABSOLUTE/PATH/TO/claude_worktree_hook.py remove"}]}]
    }
  }

It mirrors Claude Code's defaults: <repo>/.claude/worktrees/<name> on a new branch
`worktree-<name>`, based on the remote's default branch (origin/HEAD), or on HEAD if
there is none. Use `create --base-ref head` to always branch from the current HEAD.
Unlike the default, gitignored files (node_modules, .env, ...) come along for free,
so `.worktreeinclude` isn't needed (Claude Code skips it when this hook is set).

Contract (https://code.claude.com/docs/en/hooks#worktreecreate): JSON on stdin; the
create hook prints the absolute worktree path as the last line of stdout, everything
else goes to stderr; a non-zero exit fails the operation.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cow_worktree import WorktreeError, _git, _git_ok, _utf8_io, _worktrees, create_worktree  # noqa: E402


def _hook_path(main: Path, name: str) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", name):
        raise WorktreeError(f"refusing unexpected worktree name {name!r}")
    dest = main / ".claude" / "worktrees" / name
    if dest.resolve() != dest:
        raise WorktreeError(f"refusing a link in worktree path {dest}")
    return dest


def create(event: dict, base_ref: str) -> Path:
    name = event["name"]
    cwd = event.get("cwd") or "."
    worktrees = _worktrees(Path(cwd))
    main = worktrees[0][0]
    dest = _hook_path(main, name)
    if dest in dict(worktrees):
        return dest  # Claude Code reopens an existing worktree with the same name

    branch = f"worktree-{name}"
    base = None
    if not _git_ok(main, "rev-parse", "--verify", "--quiet", f"refs/heads/{branch}") and base_ref == "fresh":
        # A commit id rather than "origin/main", so the new branch doesn't get origin/main as
        # its upstream (with push.default=upstream, a bare `git push` would push to main).
        base = _git(main, "rev-parse", "--verify", "--quiet", "refs/remotes/origin/HEAD^{commit}",
                    check=False).strip() or None
    return create_worktree(branch, dest, base=base, source=cwd)


def remove(event: dict) -> None:
    # Look up the hook's repository independently of the path being requested for removal.
    worktrees = _worktrees(Path.cwd())
    main = worktrees[0][0]
    requested = Path(event["worktree_path"])
    path = _hook_path(main, requested.name)
    if path != requested:
        raise WorktreeError(f"refusing unexpected worktree path {requested}")
    if not path.exists():
        return
    registered = dict(worktrees)
    if path not in registered:
        raise WorktreeError(f"{path} is not a worktree of {main}; not removing it")
    _git(main, "worktree", "remove", "--force", "--force", str(path))

    # Claude Code never deletes a hook-created worktree's branch, so we do -- but only
    # our own `worktree-<name>` branch, and only if every commit on it is still reachable
    # from some other ref (i.e. deleting it can't lose work).
    branch = registered.get(path)
    if branch == f"refs/heads/worktree-{path.name}":
        unique = _git(main, "rev-list", "-n1", branch, "--not", f"--exclude={branch}", "--all").strip()
        if unique:
            print(f"kept branch {branch[len('refs/heads/'):]}: it has commits no other ref has",
                  file=sys.stderr)
        else:
            _git(main, "branch", "-D", branch[len("refs/heads/"):])


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Claude Code worktree hooks using copy-on-write clones.")
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("create", help="WorktreeCreate hook")
    c.add_argument("--base-ref", choices=["fresh", "head"], default="fresh",
                   help="branch from origin/HEAD (Claude Code's default) or from the current HEAD")
    sub.add_parser("remove", help="WorktreeRemove hook")
    args = ap.parse_args(argv)
    _utf8_io()
    event = json.load(sys.stdin)
    try:
        if args.cmd == "create":
            print(create(event, args.base_ref))
        else:
            remove(event)
    except (WorktreeError, KeyError) as exc:
        print(f"claude_worktree_hook: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
