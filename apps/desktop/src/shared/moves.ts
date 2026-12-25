/** A chat a move names: its ID and its name. */
export type MoveBrief = { id: string; title: string };

/**
 * What dropping a chat would do (main/sessionMoves.ts), as the dialog asking first says it (docs/design.md, Moving sessions):
 * `move`, it under `into`, after those there; `apart`, out from under `from`, a session of its own. Its `children` (the agents
 * under it, at any depth) go with it, still its. One link changes: every chat works where it did.
 */
export type MovePlan = { kind: "move" | "apart"; projectId: string | null; chat: MoveBrief; from: MoveBrief | null; into: MoveBrief | null; children: MoveBrief[] };
