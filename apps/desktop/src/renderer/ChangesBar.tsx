import { FileDiff, GitCommitHorizontal, LoaderCircle } from "lucide-react";
import type { ChangesScope, CommitSummary, PullRequestSummary } from "../shared/types";
import { FileIcon } from "./FileIcon";
import { compact } from "./LineCounts";
import { PullRequestIcon } from "./PullRequestIcon";
import { useReadMenu } from "./queries";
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
  /** What the changes shown are called where they're no branch's commit's: a turn's, "This turn". */
  scopeLabel?: string | undefined;
  onShow: (scope: ChangesScope) => void;
  /** A scope's changes read, as it's reached in the menu: chosen, it shows whole at once. */
  onRead: (scope: ChangesScope) => Promise<unknown>;
  onGoTo: (key: string) => void;
  onOpenPr: (url: string) => void;
  /** A pull request read, as it's reached in the menu: chosen, its tab shows it whole at once. */
  onReadPr: (url: string) => Promise<unknown>;
}

const counts = (added: number, removed: number) => (
  <>
    <span className="added">+{compact.format(added)}</span> <span className="removed">−{compact.format(removed)}</span>
  </>
);

/** What shows: those not committed yet (at first), all its branch's changes, or a commit's; its pull requests (over its commits), each opened beside. */
function scopeMenu({ scope, commits, prs, onShow, onRead, onOpenPr, onReadPr }: BarProps, entry: ReturnType<typeof useReadMenu>["entry"]): MenuEntry[] {
  const pulls: MenuEntry[] = prs.length
    ? prs.map((pr) => ({ id: pr.url, label: pr.title, icon: <PullRequestIcon pr={pr} size={14} />, detail: `#${pr.number} · ${ago(pr.createdAt, true)}`, ...entry(pr.url, () => onReadPr(pr.url), () => onOpenPr(pr.url)) }))
    : [{ empty: "No pull requests" }];
  const scoped = (to: ChangesScope) => ({ checked: scope === to, ...entry(to, () => onRead(to), () => onShow(to)) });
  return [
    { label: "Uncommitted", ...scoped("uncommitted") },
    { label: "All changes", ...scoped("all") },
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
  const { files, commits, scope, scopeLabel, onGoTo } = props;
  const shown = scopeLabel ?? scopeName(scope, commits);
  const { menu, entry, loading } = useReadMenu();
  const listed = files ?? [];
  const fileMenu: MenuEntry[] = listed.length
    ? listed.map((f) => ({ id: f.key, label: f.name, icon: <FileIcon name={f.name} size={14} />, detail: <>{f.folder && <span className="review-bar-folder"><bdi>{f.folder}</bdi></span>}<span className="review-bar-lines">{counts(f.added, f.removed)}</span></>, run: () => onGoTo(f.key) }))
    : [{ empty: "No changed files" }];
  const added = listed.reduce((n, f) => n + f.added, 0);
  const removed = listed.reduce((n, f) => n + f.removed, 0);
  return (
    <div className="review-bar">
      <PillMenu label="Changes shown" icon={loading ? <LoaderCircle size={14} className="spin" aria-label="Loading" /> : <GitCommitHorizontal size={14} />} text={shown} entries={scopeMenu(props, entry)} {...menu} />
      <PillMenu label="Files" icon={<FileDiff size={14} />} text={listed.length === 1 ? "1 file" : `${listed.length} files`} entries={fileMenu} />
      <span className="review-totals" role="img" aria-label={files ? `${added} lines added, ${removed} removed` : "Reading the changes"}>
        {files && counts(added, removed)}
      </span>
    </div>
  );
}
