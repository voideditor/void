import { isToolUIPart, type UIMessage } from "ai";
import { useMemo } from "react";
import { useConnectGitHub, useGitHub } from "./ConnectGitHub";
import { outputText } from "./ToolCall";
import { GitHubMark } from "./ui/GitHubMark";

/** What a reply's tools said for want of GitHub: the CLI signed out, or git with nothing to sign in to GitHub with. */
const NO_GITHUB = /gh auth login|not logged in(?:to)? any GitHub hosts|could not read Username for 'https:\/\/github\.com'|Authentication failed for 'https:\/\/github\.com|HTTP 401: Bad credentials/i;

/** What a part says it did: a tool call's output or error; nothing else's. */
function said(part: UIMessage["parts"][number]): string {
  if (!isToolUIPart(part)) return "";
  if (part.state === "output-error") return part.errorText;
  return part.state === "output-available" ? outputText(part.output) : "";
}

/** The last reply's tool calls failed for want of GitHub (an agent's own push, or its GitHub CLI's call). */
function wantedGitHub(messages: UIMessage[]): boolean {
  return !!messages.filter((m) => m.role === "assistant").at(-1)?.parts.some((part) => NO_GITHUB.test(said(part)));
}

/**
 * In a chat, under a reply whose push or GitHub CLI call failed for want of GitHub: Connect GitHub, then the agent's told to
 * try again. Only such a chat reads GitHub (every chat kept drawn has this).
 */
export function GitHubWanted({ messages, onConnected }: { messages: UIMessage[]; onConnected: () => void }) {
  const wanted = useMemo(() => wantedGitHub(messages), [messages]);
  return wanted ? <GitHubCard onConnected={onConnected} /> : null;
}

function GitHubCard({ onConnected }: { onConnected: () => void }) {
  const { connected } = useGitHub();
  const connect = useConnectGitHub();
  if (connected) return null;
  return (
    <div className="notice" role="group" aria-label="GitHub isn’t connected">
      <GitHubMark size={16} />
      <div className="notice-words">
        <p className="notice-title">GitHub isn’t connected</p>
        <p className="notice-detail">We need to connect so we can push your changes.</p>
      </div>
      <button type="button" className="button primary" onClick={() => void connect().then((done) => done && onConnected())}>Connect GitHub</button>
    </div>
  );
}

/** What an agent's told once GitHub's connected from its chat. */
export const TRY_AGAIN = "GitHub’s connected now. Try that again.";
