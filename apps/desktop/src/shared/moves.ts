/** A chat a move names: its ID and its name. */
export type MoveBrief = { id: string; title: string };

/**
 * What dropping a session or a tab would do (main/sessionMoves.ts), as the dialog asking first shows it (docs/design.md,
 * Moving sessions): `join`, a session merged into another, `moving` its chats (its own first), after the other's tabs;
 * `apart`, a tab a session of its own; `move`, a tab another session's, after its tabs. A tab works, in a repository, on its
 * own branch (`own`, taken with it), on a copy made of where it works now (`copy`), or in none (`null`); `branch`, the one
 * it takes or leaves; `staying`, the agents it started, which stay, the session's own chat's.
 */
export type MovePlan =
  | { kind: "join"; projectId: string | null; from: MoveBrief; into: MoveBrief; moving: MoveBrief[]; branch: string | null }
  | { kind: "apart" | "move"; projectId: string | null; chat: MoveBrief; from: MoveBrief; into: MoveBrief | null; worktree: "own" | "copy" | null; branch: string | null; staying: MoveBrief[] };
