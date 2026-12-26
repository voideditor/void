import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type Ref } from "react";
import type { TeammateRequest, Thread } from "../shared/types";
import { api } from "./api";
import { AskHead } from "./AskPager";
import { IncomingMessage } from "./ChatMessage";
import { DeclinedMessage } from "./DeclinedMessage";
import { MessageText } from "./MessageText";
import { queryClient, stateKey } from "./queries";
import type { Shell } from "./shell";
import { showError } from "./ui/ErrorPopups";

/** Notifications point to one request. The sidebar shortcut cycles between chats, including other teams. */
export async function openChatRequest(shell: Shell, id?: string) {
  const { teammateRequests, cloud } = shell.state;
  const chats = [...new Set(teammateRequests.map((r) => r.chatId))];
  const here = chats.findIndex((chat) => chat === shell.thread?.id);
  const next = chats[here + 1] ?? chats.at(0);
  const request = teammateRequests.find((r) => id ? r.id === id : r.chatId === next);
  if (!request) return;
  if (request.teamId !== cloud.currentTeam) {
    await api.switchTeam(request.teamId);
    await queryClient.invalidateQueries({ queryKey: stateKey });
  }
  shell.setSettingsOpen(false);
  shell.setProjectSettingsFor(null);
  shell.setRequestToShow({ id: request.id });
  shell.openThread(request.chatId);
}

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
        <RequestRow key={request.id} request={request} ref={requestToShow?.id === request.id ? row : null} />
      ))}
    </div>
  );
}

/**
 * A teammate's request (docs/design.md, Chat requests): over it at the column's left, what it is, as everything waiting on the
 * user is (AskHead); its message where it'll be once it's accepted (theirs at the column's right, their agent's at its left), and
 * under it, from its left edge, Accept and Decline, the ask boxes' buttons, the main one first as theirs is (Andrew's call, Dec
 * 25: "move them however they are most consistent with everything else"). Answered, it's gone at once, as its answer goes;
 * back, with why, if that couldn't be (the user's calls, Dec 23: "chat request doesnt
 * imediatelt disapper", "the orangedot/text for it should go left aligned ... sgould look lie all other orange dot
 * indicators", "the accept/reject butotns are not the same style as all other buttons in the app").
 */
function RequestRow({ request, ref }: { request: TeammateRequest; ref: Ref<HTMLDivElement> }) {
  const [answered, setAnswered] = useState(false);
  const respond = useMutation({
    mutationFn: (accept: boolean) => api.respondTeammateMessage(request.id, accept),
    onMutate: () => setAnswered(true),
    onError: (err) => {
      setAnswered(false);
      showError("Couldn’t answer this request", err);
    },
    onSettled: async (_, __, accept) => {
      await queryClient.invalidateQueries({ queryKey: stateKey });
      if (!accept) await queryClient.invalidateQueries({ queryKey: ["declined-messages", request.chatId] });
    },
  });
  if (answered) return null;
  return (
    <div className="chat-request pending-request" ref={ref} tabIndex={-1} role="group" aria-label={`Chat request from ${request.senderName}${request.viaChat ? " via agent" : ""}`}>
      <AskHead what="Chat request" />
      <div className="message-row">
        {request.viaChat ? <IncomingMessage viaChat={request.viaChat} sender={request.senderName} text={request.text} defaultOpen hideCopy /> : <MessageText title={null} text={request.text} sender={request.senderName} />}
        {/* Accept and Decline alone: no Copy (the user's call, Dec 24: "chat request shouldnt have copy button too"). */}
        <div className="chat-request-actions">
          <button type="button" className="button primary" onClick={() => respond.mutate(true)}>Accept</button>
          <button type="button" className="button" onClick={() => respond.mutate(false)}>Decline</button>
        </div>
      </div>
    </div>
  );
}
