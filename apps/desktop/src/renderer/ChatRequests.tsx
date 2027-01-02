import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState, type Ref } from "react";
import { flushSync } from "react-dom";
import { placeOf } from "../shared/teams";
import type { TeammateRequest, Thread } from "../shared/types";
import { api } from "./api";
import { AskHead } from "./AskPager";
import { IncomingMessage } from "./ChatMessage";
import { Edited } from "./Edited";
import { DeclinedMessage } from "./DeclinedMessage";
import { onTheWay } from "./looking";
import { MessageText } from "./MessageText";
import { queryClient, stateKey } from "./queries";
import type { Shell } from "./shell";
import { showErrorTill } from "./ui/ErrorPopups";

/** Notifications point to one request. The sidebar shortcut cycles between chats, including other teams. */
export async function openChatRequest(shell: Shell, id?: string) {
  const { teammateRequests } = shell.state;
  const chats = [...new Set(teammateRequests.map((r) => r.chatId))];
  const here = chats.findIndex((chat) => chat === shell.thread?.id);
  const next = chats[here + 1] ?? chats.at(0);
  const request = teammateRequests.find((r) => id ? placeOf(r) === id : r.chatId === next);
  if (!request) return;
  await openFromPopup(shell, request.chatId, request.teamId, () => shell.setRequestToShow({ id: placeOf(request) }));
}

/**
 * A chat opened from outside the page, a popup clicked (main/notify.ts): its team's shown first, out from under Settings and what
 * else is over the page, never behind its column. The chat it takes the place of isn't seen by that (looking.ts).
 */
export const openFromPopup = (shell: Shell, chatId: string, teamId: string | null, alongside?: () => void) =>
  onTheWay(chatId, async () => {
    // What's typed in a field of Settings' is saved as it's left, in the team it's of.
    if (shell.covered && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (teamId && teamId !== shell.state.cloud.currentTeam) {
      await api.switchTeam(teamId);
      await queryClient.invalidateQueries({ queryKey: stateKey });
      // Drawn with that team's chats, which say what the chat's beside, if it's a side chat (shell.ts openThread).
      for (let waited = 0; shell.stateNow.current.cloud.currentTeam !== teamId && waited < 1000; waited += 10) await new Promise((r) => setTimeout(r, 10));
    }
    flushSync(() => {
      shell.setSettingsOpen(false);
      shell.setProjectSettingsFor(null);
      shell.setSearching(false);
      shell.setInviting(false);
      alongside?.();
      shell.openThread(chatId, () => shell.fillSide(false, chatId));
    });
  });

/** Declined messages stay above outstanding requests. Only accepted messages enter the agent's transcript. */
export function ChatRequests({ chat, requests, shell }: { chat: Thread; requests: TeammateRequest[]; shell: Shell }) {
  const { requestToShow, setRequestToShow } = shell;
  const { me, currentTeam } = shell.state.cloud;
  const conversation = chat.conversationId ?? chat.id;
  const { data: declined = [] } = useQuery({
    queryKey: ["declined-messages", chat.id, conversation, currentTeam, me?.id],
    queryFn: () => api.declinedMessages(chat.id, conversation),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!requestToShow || !row.current) return;
    // After ChatPlace has restored the chat's previous scroll position. An arrival alone never moves focus.
    const frame = requestAnimationFrame(() => {
      row.current?.scrollIntoView({ block: "nearest" });
      row.current?.focus({ preventScroll: true });
      // Returning to this tab later should restore the user's place, even if the request is still pending.
      setRequestToShow((current) => current === requestToShow ? undefined : current);
    });
    return () => cancelAnimationFrame(frame);
  }, [requestToShow, setRequestToShow]);
  if (!requests.length && !declined.length) return null;
  // The history read can finish before Realtime removes the same row from the pending inbox.
  const resolved = new Set(declined.map((entry) => entry.id));
  return (
    <div className="steers" aria-label="Chat requests" role="group">
      {declined.map((entry) => <DeclinedMessage key={entry.id} text={entry.text} senderName={entry.senderName ?? "Teammate"} viaChat={entry.viaChat} />)}
      {requests.map((request) => !resolved.has(request.id) && (
        <RequestRow key={placeOf(request)} request={request} ref={requestToShow?.id === placeOf(request) ? row : null} />
      ))}
    </div>
  );
}

/**
 * A teammate's request (docs/design.md, Chat requests): over it at the column's left, what it is, as everything waiting on the
 * user is (AskHead); its message where it'll be once it's accepted (theirs at the column's right, their agent's at its left), and
 * under it, at its right edge, Decline and Accept, the ask boxes' buttons, the main one last (the user's call, Dec 26: "revoke
 * nonstandard ui changes"). Edited as it waits (the user's call, Jan 1: "can we write “Edited 6m ago” or whatever"), it stays where
 * it was, its words changed and when said over them. Answered, it's gone at once, as its answer goes; back, with why, if that couldn't be (the user's
 * calls, Dec 23: "chat request doesnt
 * imediatelt disapper", "the orangedot/text for it should go left aligned ... sgould look lie all other orange dot
 * indicators", "the accept/reject butotns are not the same style as all other buttons in the app").
 */
function RequestRow({ request, ref }: { request: TeammateRequest; ref: Ref<HTMLDivElement> }) {
  const [answered, setAnswered] = useState<string | null>(null);
  const justEdited = useJustEdited(request.id);
  const respond = useMutation({
    mutationFn: ({ id, accept }: { id: string; accept: boolean }) => api.respondTeammateMessage(id, accept, placeOf(request)),
    onMutate: ({ id }) => {
      setAnswered(id);
      unanswered.get(placeOf(request))?.();
      unanswered.delete(placeOf(request));
    },
    onError: (err, { id }) => {
      setAnswered((now) => (now === id ? null : now));
      unanswered.set(placeOf(request), showErrorTill("Couldn’t answer this request", err));
    },
    onSettled: async (_, __, { accept }) => {
      await queryClient.invalidateQueries({ queryKey: stateKey });
      if (!accept) await queryClient.invalidateQueries({ queryKey: ["declined-messages", request.chatId] });
    },
  });
  const answer = (accept: boolean) => {
    if (!justEdited()) respond.mutate({ id: request.id, accept });
  };
  if (answered === request.id) return null;
  return (
    <div className="chat-request pending-request" ref={ref} tabIndex={-1} role="group" aria-label={`Chat request from ${request.senderName}${request.viaChat ? " via agent" : ""}`}>
      <AskHead what="Chat request" about={request.edited && <Edited at={request.edited.at} />} />
      <div className="message-row">
        {/* Edited, its words are a message of their own: open, and folded to ten lines if long, whatever was done with those before. */}
        {request.viaChat ? <IncomingMessage key={request.id} viaChat={request.viaChat} sender={request.senderName} text={request.text} defaultOpen hideCopy /> : <MessageText title={null} text={request.text} sender={request.senderName} />}
        {/* Decline and Accept alone: no Copy (the user's call, Dec 24: "chat request shouldnt have copy button too"). */}
        <div className="chat-request-actions">
          <button type="button" className="button" onClick={() => answer(false)}>Decline</button>
          <button type="button" className="button primary" onClick={() => answer(true)}>Accept</button>
        </div>
      </div>
    </div>
  );
}

/** Why each request couldn't be answered, by its place: what closes that, as it's answered again, in this view of it or another. */
const unanswered = new Map<string, () => void>();

/** How long after its words change under the pointer a click is still one meant for those before. */
const CHANGED_MS = 700;

/** Whether the request shown here (`id`) was changed for another just now, so what's clicked wasn't read. */
function useJustEdited(id: string): () => boolean {
  const shown = useRef({ id, since: -CHANGED_MS });
  useLayoutEffect(() => {
    if (shown.current.id !== id) shown.current = { id, since: performance.now() };
  }, [id]);
  return () => performance.now() - shown.current.since < CHANGED_MS;
}
