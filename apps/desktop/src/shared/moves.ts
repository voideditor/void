/** A chat a move names: its ID and its name. */
export type MoveBrief = { id: string; title: string };

/**
 * What dropping a session or a tab would do (main/sessionMoves.ts), as the dialog asking first says it (docs/design.md, Moving
 * sessions): `join`, a session moved under another, `moving` its chats (its own first), after the other's tabs; `apart`, a tab
 * a session of its own; `move`, a tab another session's, after its tabs. Its `children` (the tabs it started, and theirs) go
 * with it, still its. Only links change: every chat works where it did.
 */
export type MovePlan =
  | { kind: "join"; projectId: string | null; from: MoveBrief; into: MoveBrief; moving: MoveBrief[] }
  | { kind: "apart" | "move"; projectId: string | null; chat: MoveBrief; from: MoveBrief; into: MoveBrief | null; children: MoveBrief[] };
