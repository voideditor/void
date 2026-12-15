import { FileDiff, GitCommitHorizontal } from "lucide-react";
import type { ChangesScope, CommitSummary, PullRequestSummary } from "../shared/types";
import { FileIcon } from "./FileIcon";
import { compact } from "./LineCounts";
import { PullRequestIcon } from "./PullRequestIcon";
import { PillMenu, type MenuEntry } from "./RightClickMenu";
import { ago } from "./time";

/** A changed file, as the bar lists it: its key (the diff's), name, folder and lines. */
export interface ListedFile {
  key: string;
  name: string;
  folder: string;
  added: number;
  removed: number;
}

interface BarProps {
  files: ListedFile[] | undefined;
  commits: CommitSummary[];
  prs: PullRequestSummary[];
  scope: ChangesScope;
  onShow: (scope: ChangesScope) => void;
  /** A scope's changes read, as it's reached in the menu: chosen, it shows whole at once. */
  onRead: (scope: ChangesScope) => void;
  onGoTo: (key: string) => void;
  onOpenPr: (url: string) => void;
  /** A pull request read, as it's reached in the menu: chosen, its tab shows it whole at once. */
  onReadPr: (url: string) => void;
}

const counts = (added: number, removed: number) => (
  <>
    <span className="added">+{compact.format(added)}</span> <span className="removed">−{compact.format(removed)}</span>
  </>
);

/** What shows: all its branch's changes, those not committed yet, or a commit's; its pull requests (over its commits), each opened beside. */
function scopeMenu({ scope, commits, prs, onShow, onRead, onOpenPr, onReadPr }: Pick<BarProps, "scope" | "commits" | "prs" | "onShow" | "onRead" | "onOpenPr" | "onReadPr">): MenuEntry[] {
  const pulls: MenuEntry[] = prs.length
    ? prs.map((pr) => ({ id: pr.url, label: pr.title, icon: <PullRequestIcon pr={pr} size={14} />, detail: `#${pr.number} · ${ago(pr.createdAt, true)}`, read: () => onReadPr(pr.url), run: () => onOpenPr(pr.url) }))
    : [{ label: "No pull requests", disabled: true, run: () => {} }];
  const scoped = (to: ChangesScope) => ({ checked: scope === to, read: () => onRead(to), run: () => onShow(to) });
  return [
    { label: "All changes", ...scoped("all") },
    { label: "Uncommitted", ...scoped("uncommitted") },
    "separator",
    { heading: "Pull requests" },
    ...pulls,
    ...(commits.length ? ["separator" as const, { heading: "Commits" }, ...commits.map((c): MenuEntry => ({ id: c.hash, label: c.subject, detail: `${c.short} · ${ago(c.at, true)}`, ...scoped(c.hash) }))] : []),
  ];
}

/** The changes shown, as their picker says: All changes, Uncommitted, or a commit's subject. */
function scopeName(scope: ChangesScope, commits: CommitSummary[]): string {
  if (scope === "all") return "All changes";
  if (scope === "uncommitted") return "Uncommitted";
  return commits.find((c) => c.hash === scope)?.subject ?? "A commit";
}

/**
 * Over Changes, in one bar, all a list beside them had (docs/design.md, The side column): which changes show (its branch's
 * all told, those not committed, or one commit's; its pull requests, each one picked opening as a PR tab), its files (one
 * picked, it's gone to), and the lines what it shows adds and removes, all told, at its right. Nothing beside the changes,
 * so at any width they take all of it, never squeezed; the bar's there from the first frame, its numbers coming as read.
 */
export function ChangesBar(props: BarProps) {
  const { files, commits, scope, onGoTo } = props;
  const shown = scopeName(scope, commits);
  const listed = files ?? [];
  const fileMenu: MenuEntry[] = listed.length
    ? listed.map((f) => ({ id: f.key, label: f.name, icon: <FileIcon name={f.name} size={14} />, detail: <>{f.folder && <span className="review-bar-folder">{f.folder}</span>}{counts(f.added, f.removed)}</>, run: () => onGoTo(f.key) }))
    : [{ label: "No changed files", disabled: true, run: () => {} }];
  const added = listed.reduce((n, f) => n + f.added, 0);
  const removed = listed.reduce((n, f) => n + f.removed, 0);
  return (
    <div className="review-bar">
      <PillMenu label="Changes shown" icon={<GitCommitHorizontal size={14} />} text={shown} entries={scopeMenu(props)} />
      <PillMenu label="Files" icon={<FileDiff size={14} />} text={listed.length === 1 ? "1 file" : `${listed.length} files`} entries={fileMenu} />
      <span className="review-totals" role="img" aria-label={files ? `${added} lines added, ${removed} removed` : "Reading the changes"}>
        {files && counts(added, removed)}
      </span>
    </div>
  );
}
