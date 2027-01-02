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
  /** The commit "This turn" shows (useScope); none till one of its chat's turns has changed files. */
  turn: string | undefined;
  onShow: (scope: ChangesScope) => void;
  /** A scope's changes read, as it's reached in the menu: chosen, it shows whole at once. */
  onRead: (scope: ChangesScope) => Promise<unknown>;
  onGoTo: (key: string) => void;
  onOpenPr: (url: string) => void;
  /** A pull request read, as it's reached in the menu: chosen, its tab shows it whole at once. */
  onReadPr: (url: string) => Promise<unknown>;
}

/** Lines added and removed (+N −M), a side with none left out, the one left ending where the pair would (docs/design.md, Line counts). */
const counts = (added: number, removed: number) => (
  <>
    {added > 0 && <span className="added">+{compact.format(added)}</span>}
    {added > 0 && removed > 0 && " "}
    {removed > 0 && <span className="removed">−{compact.format(removed)}</span>}
  </>
);

/**
 * What shows: all its worktree's changes since it was made (at first), those not committed yet, a turn's (always listed, so
 * it's there to come back to; off till there's one), or a commit's; its pull requests (over its commits), each opened beside.
 */
function scopeMenu({ scope, turn, commits, prs, onShow, onRead, onOpenPr, onReadPr }: BarProps, entry: ReturnType<typeof useReadMenu>["entry"]): MenuEntry[] {
  const pulls: MenuEntry[] = prs.length
    ? prs.map((pr) => ({ id: pr.url, label: pr.title, icon: <PullRequestIcon pr={pr} size={14} />, detail: `#${pr.number} · ${ago(pr.createdAt, true)}`, ...entry(pr.url, () => onReadPr(pr.url), () => onOpenPr(pr.url)) }))
    : [{ empty: "No pull requests" }];
  const scoped = (to: ChangesScope) => ({ checked: scope === to, ...entry(to, () => onRead(to), () => onShow(to)) });
  // The three always there by their keys (A, U, T), as a menu's fixed entries are; its pull requests and commits, a list, none.
  return [
    { label: "All changes", key: "a", ...scoped("all") },
    { label: "Uncommitted", key: "u", ...scoped("uncommitted") },
    { label: "This turn", key: "t", ...(turn ? scoped(turn) : { disabled: true, run: () => {} }) },
    "separator",
    { heading: "Pull requests" },
    ...pulls,
    ...(commits.length ? ["separator" as const, { heading: "Commits" }, ...commits.map((c): MenuEntry => ({ id: c.hash, label: c.subject, detail: `${c.short} · ${ago(c.at, true)}`, ...scoped(c.hash) }))] : []),
  ];
}

/** The changes shown, as their picker says: All changes, Uncommitted, This turn, or a commit's subject. */
function scopeName({ scope, turn, commits }: BarProps): string {
  if (scope === "all") return "All changes";
  if (scope === "uncommitted") return "Uncommitted";
  if (scope === turn) return "This turn";
  return commits.find((c) => c.hash === scope)?.subject ?? "A commit";
}

/** How many files changed: not said till they're read. */
function countOf(files: ListedFile[] | undefined): string {
  if (!files) return "Files";
  return files.length === 1 ? "1 file" : `${files.length} files`;
}

/**
 * Over Changes, in one bar, all a list beside them had (docs/design.md, The side column): which changes show (its branch's
 * all told, those not committed, a turn's, or one commit's; its pull requests, each one picked opening as a PR tab), its files
 * (one picked, it's gone to), and the lines what it shows adds and removes, all told, at its right. Nothing beside the changes,
 * so at any width they take all of it, never squeezed; the bar's there from the first frame, its numbers coming as read.
 */
export function ChangesBar(props: BarProps) {
  const { files, onGoTo } = props;
  const { menu, entry, loading } = useReadMenu();
  const listed = files ?? [];
  // Made as it opens: a turn can have hundreds, and this is drawn again with each change to them.
  const fileMenu = (): MenuEntry[] => listed.length
    ? listed.map((f) => ({ id: f.key, label: f.name, icon: <FileIcon name={f.name} size={14} />, detail: <>{f.folder && <span className="review-bar-folder"><bdi>{f.folder}</bdi></span>}<span className="review-bar-lines">{counts(f.added, f.removed)}</span></>, run: () => onGoTo(f.key) }))
    : [{ empty: "No changed files" }];
  const added = listed.reduce((n, f) => n + f.added, 0);
  const removed = listed.reduce((n, f) => n + f.removed, 0);
  return (
    <div className="review-bar">
      <PillMenu label="Changes shown" icon={loading ? <LoaderCircle size={14} className="spin" aria-label="Loading" /> : <GitCommitHorizontal size={14} />} text={scopeName(props)} entries={scopeMenu(props, entry)} {...menu} />
      <PillMenu label="Files" icon={<FileDiff size={14} />} text={countOf(files)} disabled={!files} entries={fileMenu} />
      <span className="review-totals" role="img" aria-label={files ? `${added} lines added, ${removed} removed` : "Reading the changes"}>
        {files && counts(added, removed)}
      </span>
    </div>
  );
}
