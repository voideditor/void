import { skipToken, useQuery } from "@tanstack/react-query";
import type { MessageReceipt } from "../shared/teams";
import { api, on } from "./api";
import { queryClient, useAppState } from "./queries";

// Opening a long transcript starts many reads in the same render. Share one bounded request.
type Batch = { userId: string; ids: string[]; rows: Promise<MessageReceipt[]> };
let batch: Batch | undefined;

async function receipt(userId: string, inboxId: string, chatId: string) {
  if (!batch || batch.userId !== userId || batch.ids.length >= 100) {
    const ids: string[] = [];
    const rows = Promise.resolve().then(() => {
      if (batch?.ids === ids) batch = undefined;
      return api.messageReceipts(userId, ids);
    });
    batch = { userId, ids, rows };
  }
  batch.ids.push(inboxId);
  const rows = await batch.rows;
  const row = rows.find((r) => (r.id === inboxId || r.request_id === inboxId) && r.chat_id === chatId);
  // Found by its request's ID, its call goes by the server's from now on (main/sentFate.ts): known by that already.
  if (row && row.id !== inboxId) queryClient.setQueryData(["message-receipt", userId, row.id, chatId], row.status);
  return row?.status ?? null;
}

function finished(status: unknown) {
  return status === "delivered" || status === "declined" || status === "revoked";
}

// Treat Realtime as a signal to read with the current account. An old read may still be returning "pending".
on("cloud:receipt-changed", (userId, id) => {
  const queryKey = id ? ["message-receipt", userId, id] : ["message-receipt", userId];
  const filter = { queryKey, predicate: (query: { state: { data: unknown } }) => !finished(query.state.data) };
  void queryClient.cancelQueries(filter).then(() => queryClient.invalidateQueries(filter));
});

/** How many times a message whose answer was lost is looked for, every 30 s: it can have never been sent. */
const LOOKS = 20;

/** Keep the original tool result intact. Only the transcript follows the recipient's later decision. `unsure`: the server never
 *  said whether it went, so it's looked for till it's found. No `inboxId`, there's none to follow. */
export function useMessageReceipt(inboxId: string | null, chatId: string, unsure = false) {
  const cloud = useAppState()?.cloud;
  const userId = cloud?.me?.id;
  const { data, isLoading } = useQuery({
    queryKey: ["message-receipt", userId, inboxId, chatId],
    queryFn: inboxId !== null && userId && !cloud.cached ? () => receipt(userId, inboxId, chatId) : skipToken,
    staleTime: ({ state }) => finished(state.data) ? Infinity : 0,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: true,
    // A missed notification or a dropped connection must not leave a request pending forever.
    refetchInterval: ({ state }) => state.error || state.data === "pending" || state.data === "accepted" || (unsure && state.data === null && state.dataUpdateCount < LOOKS) ? 30_000 : false,
  });
  if (data === "accepted" || data === "delivered") return "sent";
  if (data === "declined" || data === "revoked") return data;
  return data === "pending" || (isLoading && !unsure) ? "requested" : "unknown";
}
