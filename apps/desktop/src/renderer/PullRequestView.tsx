import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { ExternalLink, LoaderCircle, X } from "lucide-react";
import { Tabs } from "radix-ui";
import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { DiffSide, PendingComment, PullRequestComment, PullRequestDetails, PullRequestSummary, ReviewComment } from "../shared/types";
import { api } from "./api";
import { useConnectGitHub, useGitHub } from "./ConnectGitHub";
import { EmptyState } from "./ui/EmptyState";
import { useErrorPopup } from "./ui/ErrorPopups";
import { PageLoading } from "./ui/PageLoading";
import { useLate } from "./ui/useLate";
import { FileDiff } from "./diff/FileDiff";
import { usePrFileMenu } from "./fileMenu";
import { spotsOf, type Notes } from "./diff/Lines";
import { colorAhead, useKnown } from "./diff/read";
import { roomFor, rowsOf, startsOpen, wordsOf, type ChangedFile, type Line } from "./diff/text";
import "./DiffView.css";
import { Kept, useDrawn, useShown } from "./kept";
import { flash, whenDrawn } from "./moved";
import { Near, NearList, NearView } from "./near";
import type { PrPart } from "./sideTabs";
import { ago } from "./time";
import { Markdown } from "./Markdown";
import { PullRequestIcon, pullRequestState } from "./PullRequestIcon";
import { prQuery, prsQuery, readPr, readWithFiles, usePendingComments, useReadChoice, useSubmitReview } from "./queries";
import { RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";
import "./PullRequestView.css";

interface PullRequestViewProps {
  url: string | null;
  /** Its part in front (Conversation, Files changed), as its tab has it; picked, `onPart`. */
  part: PrPart;
  /** A comment in its conversation to go to (openPrLink's). */
  reveal?: { comment: string } | undefined;
  projectId: string | null;
  onChoose: (url: string) => void;
  onPart: (part: PrPart) => void;
}

/**
 * A pull request's tab: choosing one, then the pull request much as GitHub shows it, with comments to write on its lines. GitHub
 * isn't connected (the GitHub CLI reads them): asked for in its place.
 */
export function PullRequestView({ url, part, reveal, projectId, onChoose, onPart }: PullRequestViewProps) {
  const { cli } = useGitHub();
  const connect = useConnectGitHub();
  if (cli && !cli.signedIn) {
    return <EmptyState action={<button type="button" className="button primary" onClick={() => void connect()}>Connect GitHub</button>}>Connect GitHub to see this session’s pull requests</EmptyState>;
  }
  return url ? <PullRequestPage url={url} part={part} reveal={reveal} projectId={projectId} onPart={onPart} /> : <ChoosePullRequest projectId={projectId} onChoose={onChoose} />;
}

/** The newest 30 of a project's pull requests, as the PR tab lists them. */
const newest = (prs: PullRequestSummary[]) => prs.slice(0, 30);

/** A pull request by its number or URL, or one of the project's newest. */
function ChoosePullRequest({ projectId, onChoose }: { projectId: string | null; onChoose: (url: string) => void }) {
  const client = useQueryClient();
  const { data: prs, isLoading: listing } = useQuery({ ...prsQuery(projectId), enabled: projectId !== null, select: newest });
  const [ref, setRef] = useState("");
  const choice = useReadChoice();
  const prefetch = (url: string) => void readPr(url, projectId).catch(() => {});
  const open = useMutation({ mutationFn: () => readWithFiles(ref, projectId) });
  const reading = useLate(open.isPending);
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
        <div className="pr-choose-field">
          <input className="pr-choose-input" aria-label="Pull request" placeholder="PR number or URL" value={ref} spellCheck={false} autoFocus onChange={(e) => { cancel(); setRef(e.target.value); }} />
          {reading && <LoaderCircle size={14} className="spin" aria-label="Loading" />}
        </div>
        <button type="submit" className="button" disabled={!ref.trim() || open.isPending}>Open</button>
      </form>
      {listing && <PageLoading label="Reading the pull requests" />}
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

/** Those gone to: each once, not again as its tab's shown again. */
const revealed = new WeakSet();

function PullRequestPage({ url, part, reveal, projectId, onPart }: Omit<PullRequestViewProps, "url" | "onChoose"> & { url: string }) {
  // Read again as the window's focused, while it's shown: kept out of sight, once it's shown again.
  const { data: pr, error, refetch } = useQuery({ ...prQuery(url, projectId), refetchOnWindowFocus: true, enabled: useShown() });
  // The pull request's read again, as a bot writes over its one comment: at once where the comment's here, else once it is.
  useEffect(() => {
    if (!reveal || revealed.has(reveal)) return;
    revealed.add(reveal);
    const go = () => whenDrawn(`.pr-comment[data-comment="${CSS.escape(reveal.comment)}"]`, (el) => void flash(el, "itself"));
    const here = pr?.conversation.some((c) => c.anchor === reveal.comment);
    if (here) go();
    void refetch().then(() => here || go());
  }, [reveal, pr, refetch]);
  const files = useKnown(pr?.diff ?? "");
  const parts = useDrawn(part);
  useErrorPopup(error, "Couldn’t load the pull request", () => void refetch());
  if (!pr) return error ? null : <PageLoading label="Reading pull request" />;
  const { state, label } = pullRequestState(pr);
  return (
    // Which it is, so a link in it to itself opens on GitHub (shellActions.ts openUrl).
    <div className="pr" data-pull-request={pr.url}>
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
          {/* Its branches in the words' own font, never mono (Mathew's call, Dec 31: "the branches shouldn't be in mono font"), each on --bubble as a branch's chip is. */}
          <span className="pr-branches"><b>{pr.author}</b> · <span className="pr-branch">{pr.headRefName}</span> → <span className="pr-branch">{pr.baseRefName}</span></span>
          {/* Its lines, a side with none left out, the one left where the pair was; none, nothing (docs/design.md, Line counts). */}
          {pr.additions + pr.deletions > 0 && (
            <span className="pr-counts">
              {pr.additions > 0 && <span className="added">+{pr.additions}</span>}
              {pr.additions > 0 && pr.deletions > 0 && " "}
              {pr.deletions > 0 && <span className="removed">−{pr.deletions}</span>}
            </span>
          )}
        </div>
      </header>
      {/* Where a review happens, as on GitHub: the files, with their comments; at first. */}
      <Tabs.Root className="pr-tabs" value={part} onValueChange={(value) => onPart(value === "conversation" ? "conversation" : "files")}>
        <Tabs.List className="tab-bar pr-tab-list">
          <Tabs.Trigger value="conversation" className="tab pr-tab">Conversation <span className="count">{pr.conversation.length}</span></Tabs.Trigger>
          <Tabs.Trigger value="files" className="tab pr-tab">Files changed <span className="count">{files?.length}</span></Tabs.Trigger>
        </Tabs.List>
        {/* Each part kept as it was left while the other's in front: where it's scrolled, its files folded, a comment being written. */}
        <Kept
          ids={parts}
          shown={part}
          view={(shown) => (
            <Tabs.Content value={shown} forceMount className="pr-tab-content">
              {shown === "conversation" ? <Conversation pr={pr} /> : <FilesChanged pr={pr} files={files ?? NO_FILES} projectId={projectId} />}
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

function Comment({ anchor, author, createdAt, body, review, empty }: { anchor?: string | undefined; author: string; createdAt: number; body: string; review?: PullRequestComment["review"]; empty?: string }) {
  return (
    <article className="pr-comment" data-comment={anchor}>
      <div className="pr-comment-head">
        <b>{author}</b>
        {review && <span className={clsx("pr-verdict", review.toLowerCase())}>{VERDICTS[review]}</span>}
        <span className="pr-comment-time">{ago(createdAt)}</span>
      </div>
      {body.trim() ? <Markdown text={body} /> : empty && <p className="empty">{empty}</p>}
    </article>
  );
}

/** Where a comment on a line goes: its file, and the line on its side (GitHub's: a removed line's old number, any other's new one). */
interface Spot {
  path: string;
  line: number;
  side: DiffSide;
}

const spotOf = (path: string, { old, now }: Line): Spot | null => {
  if (now !== null) return { path, line: now, side: "RIGHT" };
  return old === null ? null : { path, line: old, side: "LEFT" };
};
const keyOf = ({ side, line }: Pick<Spot, "side" | "line">) => `${side}:${line}`;

/** Each place a comment can be in a file's diff, by its side and line (keyOf). */
const placesIn = (file: ChangedFile): Set<string> => new Set(file.pieces.flatMap((piece) => rowsOf(file, piece)).flatMap((row) => ("head" in row ? [] : spotsOf(row))));

function byPath<T extends { path: string }>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) map.set(item.path, [...(map.get(item.path) ?? []), item]);
  return map;
}

const NO_FILES: ChangedFile[] = [];
const NO_MENU: MenuEntry[] = [];
const NO_REVIEW_COMMENTS: ReviewComment[] = [];
const NO_PENDING: PendingComment[] = [];

/**
 * Its files' changes, with the comments on their lines; clicking a line's number writes one, pending until the review's submitted.
 * Right-clicked, a file this computer has gets its menu, as in Changes (usePrFileMenu).
 */
function FilesChanged({ pr, files, projectId }: { pr: PullRequestDetails; files: ChangedFile[]; projectId: string | null }) {
  const pending = usePendingComments(pr.url);
  const menuOf = usePrFileMenu(projectId, pr.headRefName);
  const submit = useSubmitReview(pr.url);
  useErrorPopup(submit.error, "Couldn’t submit the review");
  useErrorPopup(pr.diffError, "Couldn’t load the changes");
  const [draft, setDraft] = useState<Spot | null>(null);
  const comments = useMemo(() => byPath(pr.reviewComments), [pr.reviewComments]);
  const pendingByPath = useMemo(() => byPath(pending), [pending]);
  // Files opened or folded by hand, by key; the others open unless they're long.
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const setOpen = useCallback((key: string, open: boolean) => setOpened((current) => ({ ...current, [key]: open })), []);
  // Only what's near the view is drawn, as in Changes; a comment being written is never put away.
  const [near] = useState(() => new NearView((el) => el.querySelector(".pr-comment-editor") !== null));
  useEffect(() => colorAhead(files, startsOpen), [files]);
  const isOpen = (file: ChangedFile) => opened[file.key] ?? startsOpen(file);
  return (
    <div className="pr-files">
      {pending.length > 0 && (
        <div className="pr-review-bar">
          <span className="pr-pending-count">{pending.length} pending {pending.length === 1 ? "comment" : "comments"}</span>
          <button type="button" className="button primary" disabled={submit.isPending} onClick={() => submit.mutate()}>Submit review</button>
        </div>
      )}
      <div className="changes">
        <NearList view={near} items={files} roomOf={(file) => roomFor(file, isOpen(file))} wordsOf={(file) => wordsOf(file, isOpen(file))}>
          {(file) => {
            const { key, path } = file;
            const props = { file, url: pr.url, onDraft: setDraft, draft: draft?.path === path ? draft : null, open: isOpen(file), setOpen, onToggled: near.look, menuOf };
            return <PullRequestFile key={key} {...props} comments={comments.get(path) ?? NO_REVIEW_COMMENTS} pending={pendingByPath.get(path) ?? NO_PENDING} />;
          }}
        </NearList>
      </div>
    </div>
  );
}

interface PullRequestFileProps {
  file: ChangedFile;
  url: string;
  comments: ReviewComment[];
  pending: PendingComment[];
  /** A comment being written on one of its lines. */
  draft: Spot | null;
  onDraft: (spot: Spot | null) => void;
  /** Whether its lines show; and opening or folding a file, by its key. */
  open: boolean;
  setOpen: (key: string, open: boolean) => void;
  onToggled: () => void;
  /** Its menu, where this computer has it. */
  menuOf: (path: string) => MenuEntry[] | null;
}

/** A pull request's file, drawn once it's near the view. */
const PullRequestFile = memo(function PullRequestFile(props: PullRequestFileProps) {
  const { file, open } = props;
  return <Near id={file} room={roomFor(file, open)} words={() => wordsOf(file, open)} path={file.path}>{() => <PullRequestChanges {...props} />}</Near>;
});

function PullRequestChanges({ file, url, comments, pending, draft, onDraft, open, setOpen, onToggled, menuOf }: PullRequestFileProps) {
  const lineClick = useCallback((line: Line) => onDraft(spotOf(file.path, line)), [onDraft, file]);
  const { notes, outdated } = useMemo(() => {
    const places = comments.length + pending.length > 0 ? placesIn(file) : new Set<string>();
    const at = new Map<string, ReactNode[]>();
    const outdated: ReactNode[] = [];
    // A comment goes under its line, or with the outdated ones once its line is gone.
    const place = (key: string | undefined, node: ReactNode) => (key !== undefined && places.has(key) ? at.set(key, [...(at.get(key) ?? []), node]) : outdated.push(node));
    for (const root of comments.filter((c) => c.inReplyTo === undefined || !comments.some((r) => r.id === c.inReplyTo))) {
      const thread = [root, ...comments.filter((c) => c.inReplyTo === root.id)];
      place(root.line === null ? undefined : keyOf({ side: root.side, line: root.line }), <div key={root.id} className="pr-thread">{thread.map((c) => <Comment key={c.id} {...c} />)}</div>);
    }
    for (const comment of pending) place(keyOf(comment), <PendingNote key={comment.id} url={url} comment={comment} />);
    if (draft) places.add(keyOf(draft));
    if (draft) place(keyOf(draft), <CommentEditor key="draft" url={url} spot={draft} onDone={() => onDraft(null)} />);
    const notes: Notes = new Map([...at].map(([key, nodes]): [string, ReactNode] => [key, <div key={key} className="pr-line-comments">{nodes}</div>]));
    return { notes, outdated };
  }, [file, url, comments, pending, draft, onDraft]);
  const footer = outdated.length > 0 && (
    <div className="pr-outdated">
      <p className="pr-outdated-label">Outdated</p>
      {outdated}
    </div>
  );
  const diff = <FileDiff file={file} notes={notes} onLineClick={lineClick} footer={footer} open={open} onOpenChange={(to) => setOpen(file.key, to)} onToggled={onToggled} />;
  // Always in its box, a menu or not, so it isn't drawn anew as the folder's files are read.
  const menu = menuOf(file.path);
  return <RightClickMenu entries={menu ?? NO_MENU} disabled={!menu}><div>{diff}</div></RightClickMenu>;
}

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
