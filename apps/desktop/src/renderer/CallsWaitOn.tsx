import { useMemo, type ReactNode } from "react";
import type { KeptAsk, UserRequest } from "../shared/types";
import { AnsweredAsks, PendingRequests } from "./ToolCall";

/**
 * What a chat's calls wait on, for their lines (ToolCall.tsx needsInput): what the user's asked for now (PendingRequests), and what
 * a quit left it asking that's answered, by its call, its reply to go on once the rest is (AnsweredAsks, main/keptAsks.ts).
 */
export function CallsWaitOn({ requests, asking, children }: { requests: readonly UserRequest[]; asking: KeptAsk[] | undefined; children: ReactNode }) {
  const answered = useMemo(() => new Map((asking ?? []).flatMap((a) => (a.answered ? [[a.request.id, a.request] as const] : []))), [asking]);
  return (
    <PendingRequests.Provider value={requests}>
      <AnsweredAsks.Provider value={answered}>{children}</AnsweredAsks.Provider>
    </PendingRequests.Provider>
  );
}
