import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ExternalLink, LoaderCircle, X } from "lucide-react";
import { Tabs } from "radix-ui";
import { memo, useCallback, useMemo, useState, type ReactNode } from "react";
import { getChangeKey, type ChangeData, type FileData } from "react-diff-view";
import type { DiffSide, PendingComment, PullRequestComment, PullRequestDetails, ReviewComment } from "../shared/types";
import { api } from "./api";
import { useConnectGitHub, useGitHub } from "./ConnectGitHub";
import { EmptyState } from "./ui/EmptyState";
import { useErrorPopup } from "./ui/ErrorPopups";
import { boxStyle, ChangedFile, diffFiles, keyOf, startsOpen, useDrawn as useDrawnLines } from "./DiffView";
import { Kept, useDrawn, useShown } from "./kept";
import type { PrPart } from "./sideTabs";
import { ago } from "./time";
import { Markdown } from "./Markdown";
import { PullRequestIcon, pullRequestState } from "./PullRequestIcon";
import { prQuery, readPr, usePendingComments, useReadChoice, useSubmitReview } from "./queries";
import { Tip } from "./Tip";
import "./PullRequestView.css";

interface PullRequestViewProps {
  url: string | null;
  /** Its part in front (Conversation, Files changed), as its tab has it; picked, `onPart`. */
  part: PrPart;
  projectId: string | null;
  onChoose: (url: string) => void;
  onPart: (part: PrPart) => void;
}

/**
 * A pull request's tab: choosing one, then the pull request much as GitHub shows it, with comments to write on its lines. GitHub
 * isn't connected (the GitHub CLI reads them): asked for in its place.
 */
export function PullRequestView({ url, part, projectId, onChoose, onPart }: PullRequestViewProps) {
  const { cli } = useGitHub();
  const connect = useConnectGitHub();
  if (cli && !cli.signedIn) {
    return <EmptyState action={<button type="button" className="button primary" onClick={() => void connect()}>Connect GitHub</button>}>Connect GitHub to see this session’s pull requests</EmptyState>;
  }
  return url ? <PullRequestPage url={url} part={part} projectId={projectId} onPart={onPart} /> : <ChoosePullRequest projectId={projectId} onChoose={onChoose} />;
}

/** The project's newest pull requests (none without a project), as the PR tab lists them: read before it's drawn (Panes.tsx). */
export const prsQuery = (projectId: string | null) => queryOptions({ queryKey: ["prs", projectId], queryFn: () => (projectId === null ? [] : api.listPullRequests(projectId)) });

/** A pull request by its number or URL, or one of the project's newest. */
function ChoosePullRequest({ projectId, onChoose }: { projectId: string | null; onChoose: (url: string) => void }) {
  const client = useQueryClient();
  const prs = useQuery({ ...prsQuery(projectId), enabled: projectId !== null }).data;
  const [ref, setRef] = useState("");
  const choice = useReadChoice();
  const prefetch = (url: string) => void readPr(url, projectId).catch(() => {});
  const open = useMutation({ mutationFn: () => api.getPullRequest(ref, projectId) });
  // A new choice supersedes both a typed lookup and a list pick, even if the first one finishes last.
  const cancel = () => {
    open.reset();
    choice.cancel();
  };
  const choose = (pr: PullRequestDetails) => {
    client.setQueryData(["pr", pr.url], pr);
    onChoose(pr.url);
  };
  useErrorPopup(open.error, "Couldn’t open that pull request");
  return (
    <div className="pr-choose">
      <form
        className="pr-choose-form"
        onSubmit={(e) => {
          e.preventDefault();
          choice.cancel();
          if (ref.trim() && !open.isPending) open.mutate(undefined, { onSuccess: choose });
        }}
      >
        <input className="pr-choose-input" aria-label="Pull request" placeholder="PR number or URL" value={ref} spellCheck={false} autoFocus onChange={(e) => { cancel(); setRef(e.target.value); }} />
        <button type="submit" className="button" disabled={!ref.trim() || open.isPending}>Open</button>
      </form>
      {!!prs?.length && (
        <ul className="pr-list" aria-label="Pull requests">
          {prs.map((pr) => (
            <li key={pr.url}>
              <button
                type="button"
                className="pr-list-item"
                onPointerEnter={() => prefetch(pr.url)}
                onFocus={() => prefetch(pr.url)}
                // Keep the input's focus border until the page replaces it.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  open.reset();
                  choice.pick(pr.url, readPr(pr.url, projectId), () => onChoose(pr.url));
                }}
              >
                {choice.loading === pr.url ? <LoaderCircle size={14} className="spin" aria-label="Loading" /> : <PullRequestIcon pr={pr} />}
                <span className="pr-list-title">{pr.title}</span>
                <span className="pr-list-number">#{pr.number}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PullRequestPage({ url, part, projectId, onPart }: Omit<PullRequestViewProps, "url" | "onChoose"> & { url: string }) {
  // Read again as the window's focused, while it's shown: kept out of sight, once it's shown again.
  const { data: pr, error, refetch } = useQuery({ ...prQuery(url, projectId), refetchOnWindowFocus: true, enabled: useShown() });
  const diff = pr?.diff ?? "";
  const files = useMemo(() => diffFiles(diff), [diff]);
  const parts = useDrawn(part);
  useErrorPopup(error, "Couldn’t load the pull request", () => void refetch());
  if (!pr) return error ? null : <div className="page-loading" role="status" aria-label="Reading pull request"><LoaderCircle size={14} className="spin" /></div>;
  const { state, label } = pullRequestState(pr);
  return (
    <div className="pr">
      <header className="pr-header">
        {/* Its title a link to it on GitHub, as a link looks pointed at; View on GitHub right after it (the user's call, Dec 17). */}
        <h2 className="pr-title">
          <a className="pr-title-link" href={pr.url} target="_blank" rel="noreferrer">
            {pr.title} <span className="pr-number">#{pr.number}</span>
          </a>
          <Tip label="View on GitHub">
            <a className="icon-button pr-github" href={pr.url} target="_blank" rel="noreferrer" aria-label="View on GitHub"><ExternalLink size={13} /></a>
          </Tip>
        </h2>
        <div className="pr-meta">
          <span className={clsx("pr-state", state)}><PullRequestIcon pr={pr} size={13} />{label}</span>
          <span className="pr-branches"><b>{pr.author}</b> · <code>{pr.headRefName}</code> → <code>{pr.baseRefName}</code></span>
          <span className="pr-counts"><span className="added">+{pr.additions}</span> <span className="removed">−{pr.deletions}</span></span>
        </div>
      </header>
      {/* Where a review happens, as on GitHub: the files, with their comments; at first. */}
      <Tabs.Root className="pr-tabs" value={part} onValueChange={(value) => onPart(value === "conversation" ? "conversation" : "files")}>
        <Tabs.List className="tab-bar pr-tab-list">
          <Tabs.Trigger value="conversation" className="tab pr-tab">Conversation <span className="count">{pr.conversation.length}</span></Tabs.Trigger>
          <Tabs.Trigger value="files" className="tab pr-tab">Files changed <span className="count">{files.length}</span></Tabs.Trigger>
        </Tabs.List>
        {/* Each part kept as it was left while the other's in front: where it's scrolled, its files folded, a comment being written. */}
        <Kept
          ids={parts}
          shown={part}
          view={(shown) => (
            <Tabs.Content value={shown} forceMount className="pr-tab-content">
              {shown === "conversation" ? <Conversation pr={pr} /> : <FilesChanged pr={pr} files={files} />}
            </Tabs.Content>
          )}
        />
      </Tabs.Root>
    </div>
  );
}

/** Its description, then its comments and reviews, oldest first. */
function Conversation({ pr }: { pr: PullRequestDetails }) {
  return (
    <div className="pr-conversation">
      <Comment author={pr.author} createdAt={pr.createdAt} body={pr.body} empty="No description provided." />
      {pr.conversation.map((c) => <Comment key={c.id} {...c} />)}
    </div>
  );
}

const VERDICTS: Record<NonNullable<PullRequestComment["review"]>, string> = {
  APPROVED: "approved these changes",
  CHANGES_REQUESTED: "requested changes",
  COMMENTED: "reviewed",
  DISMISSED: "reviewed",
};

function Comment({ author, createdAt, body, review, empty }: { author: string; createdAt: number; body: string; review?: PullRequestComment["review"]; empty?: string }) {
  return (
    <article className="pr-comment">
      <div className="pr-comment-head">
        <b>{author}</b>
        {review && <span className={clsx("pr-verdict", review.toLowerCase())}>{VERDICTS[review]}</span>}
        <span className="pr-comment-time">{ago(createdAt)}</span>
      </div>
      {body.trim() ? <Markdown text={body} /> : empty && <p className="empty">{empty}</p>}
    </article>
  );
}

/** Where a comment on a line goes: its file, the line on its side (GitHub's: a removed line's old number, any other's new one), and its key in the diff. */
interface Spot {
  path: string;
  line: number;
  side: DiffSide;
  key: string;
}

const spotOf = (path: string, change: ChangeData): Spot =>
  change.type === "normal"
    ? { path, line: change.newLineNumber, side: "RIGHT", key: getChangeKey(change) }
    : { path, line: change.lineNumber, side: change.type === "delete" ? "LEFT" : "RIGHT", key: getChangeKey(change) };

/** Each line's key in a file's diff, by its side and number: a line not changed is on both sides. */
function lineKeys(file: FileData): Map<string, string> {
  const keys = new Map<string, string>();
  for (const change of file.hunks.flatMap((hunk) => hunk.changes)) {
    if (change.type === "normal") keys.set(`LEFT:${change.oldLineNumber}`, getChangeKey(change));
    const { side, line } = spotOf("", change);
    keys.set(`${side}:${line}`, getChangeKey(change));
  }
  return keys;
}

function byPath<T extends { path: string }>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) map.set(item.path, [...(map.get(item.path) ?? []), item]);
  return map;
}

const NO_REVIEW_COMMENTS: ReviewComment[] = [];
const NO_PENDING: PendingComment[] = [];

/** Its files' changes, with the comments on their lines; clicking a line's number writes one, pending until the review's submitted. */
function FilesChanged({ pr, files }: { pr: PullRequestDetails; files: FileData[] }) {
  const pending = usePendingComments(pr.url);
  const submit = useSubmitReview(pr.url);
  useErrorPopup(submit.error, "Couldn’t submit the review");
  useErrorPopup(pr.diffError, "Couldn’t load the changes");
  const [draft, setDraft] = useState<Spot | null>(null);
  const comments = useMemo(() => byPath(pr.reviewComments), [pr.reviewComments]);
  const pendingByPath = useMemo(() => byPath(pending), [pending]);
  // Only the files near the view have their lines drawn, as in the Changes tab: a pull request of 100000 lines drew them all.
  const { scroller, drawn, node, drawNow } = useDrawnLines(files, scrolledBy);
  return (
    <div className="pr-files">
      {pending.length > 0 && (
        <div className="pr-review-bar">
          <span className="pr-pending-count">{pending.length} pending {pending.length === 1 ? "comment" : "comments"}</span>
          <button type="button" className="button primary" disabled={submit.isPending} onClick={() => submit.mutate()}>Submit review</button>
        </div>
      )}
      <div className="changes" ref={scroller}>
        {files.map((file) => {
          const path = file.type === "delete" ? file.oldPath : file.newPath;
          const key = keyOf(file);
          const props = { file, path, url: pr.url, onDraft: setDraft, draft: draft?.path === path ? draft : null, node: node(key), lines: drawn(key), onToggled: drawNow };
          return <PullRequestFile key={key} {...props} comments={comments.get(path) ?? NO_REVIEW_COMMENTS} pending={pendingByPath.get(path) ?? NO_PENDING} />;
        })}
      </div>
    </div>
  );
}

interface PullRequestFileProps {
  file: FileData;
  path: string;
  url: string;
  comments: ReviewComment[];
  pending: PendingComment[];
  /** A comment being written on one of its lines. */
  draft: Spot | null;
  onDraft: (spot: Spot | null) => void;
  /** Its box, watched for coming near the view; whether its lines are drawn; and what's near drawn at once as it's opened or folded (useDrawn). */
  node: (el: HTMLElement | null) => void;
  lines: boolean;
  onToggled: () => void;
}

/** What scrolls a pull request's files: its tab's content. */
const scrolledBy = (box: HTMLElement) => box.closest<HTMLElement>(".pr-tab-content") ?? box;

const PullRequestFile = memo(function PullRequestFile({ file, path, url, comments, pending, draft, onDraft, node, lines, onToggled }: PullRequestFileProps) {
  const lineClick = useCallback((change: ChangeData) => onDraft(spotOf(path, change)), [onDraft, path]);
  const { widgets, outdated } = useMemo(() => {
    const keys = lineKeys(file);
    const rows = new Map<string, ReactNode[]>();
    const outdated: ReactNode[] = [];
    // A comment goes under its line, or with the outdated ones once its line is gone.
    const place = (key: string | undefined, node: ReactNode) => (key ? rows.set(key, [...(rows.get(key) ?? []), node]) : outdated.push(node));
    for (const root of comments.filter((c) => c.inReplyTo === undefined || !comments.some((r) => r.id === c.inReplyTo))) {
      const thread = [root, ...comments.filter((c) => c.inReplyTo === root.id)];
      place(root.line === null ? undefined : keys.get(`${root.side}:${root.line}`), <div key={root.id} className="pr-thread">{thread.map((c) => <Comment key={c.id} {...c} />)}</div>);
    }
    for (const comment of pending) place(keys.get(`${comment.side}:${comment.line}`), <PendingNote key={comment.id} url={url} comment={comment} />);
    if (draft) place(draft.key, <CommentEditor key="draft" url={url} spot={draft} onDone={() => onDraft(null)} />);
    const widgets = Object.fromEntries([...rows].map(([key, nodes]) => [key, <div key={key} className="pr-line-comments">{nodes}</div>]));
    return { widgets, outdated };
  }, [file, url, comments, pending, draft, onDraft]);
  const footer = outdated.length > 0 && (
    <div className="pr-outdated">
      <p className="pr-outdated-label">Outdated</p>
      {outdated}
    </div>
  );
  return (
    <div ref={node} className="changed-file-box" style={boxStyle(file, startsOpen(file))}>
      <ChangedFile file={file} widgets={widgets} onLineClick={lineClick} footer={footer} lines={lines} onToggled={onToggled} />
    </div>
  );
});

/** Changes the pull request's pending comments: once changed, those left. */
function usePendingChange(url: string, change: () => Promise<PendingComment[]>, then?: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: (pending) => {
      client.setQueryData(["pending", url], pending);
      then?.();
    },
  });
}

function PendingNote({ url, comment }: { url: string; comment: PendingComment }) {
  const remove = usePendingChange(url, () => api.removePendingComment(url, comment.id));
  return (
    <div className="pr-comment pending">
      <div className="pr-comment-head">
        <span className="pr-pending-badge">Pending</span>
        <button type="button" className="icon-button pr-comment-delete" aria-label="Delete comment" disabled={remove.isPending} onClick={() => remove.mutate()}><X size={13} /></button>
      </div>
      <Markdown text={comment.body} />
    </div>
  );
}

function CommentEditor({ url, spot, onDone }: { url: string; spot: Spot; onDone: () => void }) {
  const [text, setText] = useState("");
  const add = usePendingChange(url, () => api.addPendingComment(url, { path: spot.path, line: spot.line, side: spot.side, body: text }), onDone);
  useErrorPopup(add.error, "Couldn’t add the comment");
  const save = () => {
    if (text.trim() && !add.isPending) add.mutate();
  };
  return (
    <form
      className="pr-comment-editor"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <textarea
        aria-label="Comment"
        placeholder="Leave a comment"
        rows={3}
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onDone();
          else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            save();
          }
        }}
      />
      <div className="pr-comment-editor-buttons">
        <button type="button" className="button" onClick={onDone}>Cancel</button>
        <button type="submit" className="button primary" disabled={!text.trim() || add.isPending}>Add comment</button>
      </div>
    </form>
  );
}
