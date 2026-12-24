import { useInsertionEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChangesScope, CommitSummary, Message } from "../shared/types";
import type { ChangedFile } from "./diff/text";
import type { NearView } from "./near";

/** Which changes Changes shows (DiffView): all its worktree's since it was made (at first), those not committed, a turn's, or a commit's, as asked for or picked. */

export const isCommit = (scope: ChangesScope) => scope !== "all" && scope !== "uncommitted";

/** A turn that changed files (docs/design.md, A turn's edits): its edits' second checkpoint, a commit on the first; and when it ended. */
export interface Turn {
  commit: string;
  at: number;
}

/** The latest of a chat's turns that changed files, if one has. */
export function latestTurn(messages: Message[] = []): Turn | undefined {
  const reply = messages.filter((m) => m.edits).at(-1);
  return reply?.edits && { commit: reply.edits.to, at: reply.createdAt };
}

/**
 * A commit asked for (a turn's, from the card under its reply: sideTabs' openTurn), by its hash, and when (asked again,
 * shown again); and the turn's file to go to. No commit: what's not committed (a going turn's file, from its line).
 */
export type Asked = { commit?: string | undefined; at: number; turn?: true | undefined; file?: string | undefined };

/** "This turn" picked: whichever turn that is by then (turnOf). */
const TURN = "turn";

/** What Changes shows first: all its worktree's changes since it was made, as every count of its lines counts them (docs/design.md, Line counts). */
export const FIRST: ChangesScope = "all";

const scopeAsked = (asked: Asked | undefined): ChangesScope => (asked?.turn ? TURN : (asked?.commit ?? FIRST));

/** Which turn "This turn" is, by its commit: the one asked for, till a newer one's ended; else its chat's `latest`. */
const turnOf = (asked: Asked | undefined, latest: Turn | undefined) => (asked?.turn && asked.at >= (latest?.at ?? 0) ? asked : latest)?.commit;

/**
 * Which changes show: picked in its bar (all its worktree's since it was made at first, FIRST), or a commit asked for, each
 * time it's asked for; a commit picked that's gone since (amended, say), FIRST again. One asked for stays, on the branch or
 * not (an agent's own). And the commit "This turn" shows (turnOf): on it, a newer turn's as it ends.
 */
export function useScope(commits: CommitSummary[], asked: Asked | undefined, latest: Turn | undefined) {
  const [chosen, setChosen] = useState(() => scopeAsked(asked));
  const [seen, setSeen] = useState(asked?.at);
  if (asked && asked.at !== seen) {
    setSeen(asked.at);
    setChosen(scopeAsked(asked));
  }
  const turn = turnOf(asked, latest);
  const picked = (chosen === TURN ? turn : chosen) ?? FIRST;
  const there = !isCommit(picked) || picked === turn || picked === asked?.commit || commits.some((c) => c.hash === picked);
  return [there ? picked : FIRST, (to: ChangesScope) => setChosen(to === turn ? TURN : to), turn] as const;
}

/** Whether a scope is the one asked for: its changes, once they're read, have the file to go to. */
export const isAsked = (asked: Asked | undefined, scope: ChangesScope): boolean => (asked?.commit ?? FIRST) === scope;

/**
 * The file asked for with its turn, gone to (`goTo`; none, it isn't one of them) once that turn's changes are what shows
 * (`files`: not those shown before while it's read), in the frame they're drawn, once each time it's asked for.
 */
export function useAskedFile(asked: Asked | undefined, files: readonly ChangedFile[] | undefined, near: NearView, goTo: (file: ChangedFile | undefined) => void): void {
  const goneTo = useRef<number>(undefined);
  const shown = asked?.file ? files : undefined;
  // Before the files' own effects draw those in view, which isn't where it's going.
  useInsertionEffect(() => {
    if (shown && goneTo.current !== asked?.at) near.hold();
  }, [asked, shown, near]);
  useLayoutEffect(() => {
    if (!asked || !shown || goneTo.current === asked.at) return;
    goneTo.current = asked.at;
    // The commit done, still before its frame: what it goes to is drawn at once, which can't be in one.
    queueMicrotask(() => goTo(shown.find((file) => file.path === asked.file)));
  }, [asked, shown, goTo]);
}
