/** A chat a move names: its ID and its name. */
export type MoveBrief = { id: string; title: string };

/**
 * What dropping a session or a tab would do (main/sessionMoves.ts), as the dialog asking first shows it (docs/design.md,
 * Moving sessions): `join`, a session merged into another, `moving` its chats (its own first), after the other's tabs;
 * `apart`, a tab a session of its own; `move`, a tab another session's, after its tabs. Only links change: every chat works
 * where it did. `staying`, the agents a tab started, which stay, the session's own chat's; `beside`, where a tab keeps
 * working, if another session's chats work there too (its folder's name, and those sessions).
 */
export type MovePlan =
  | { kind: "join"; projectId: string | null; from: MoveBrief; into: MoveBrief; moving: MoveBrief[] }
  | { kind: "apart" | "move"; projectId: string | null; chat: MoveBrief; from: MoveBrief; into: MoveBrief | null; staying: MoveBrief[]; beside: { folder: string; sessions: MoveBrief[] } | null };
