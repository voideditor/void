import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Collapsible } from "radix-ui";
import { NAMING } from "../../shared/internalPrompts";
import { api } from "../api";
import { useAppState } from "../queries";
import "./Settings.css";

/** One of them: its name, opening to what it's for and its words, to read. */
function PromptBox({ id, name, about, text }: { id: string; name: string; about: string; text: string }) {
  return (
    <Collapsible.Root className="internal-prompt" data-prompt={id}>
      <div className="internal-prompt-head">
        <Collapsible.Trigger className="internal-prompt-trigger">
          <ChevronRight size={12} className="internal-prompt-chevron" />
          <span className="internal-prompt-name">{name}</span>
        </Collapsible.Trigger>
      </div>
      <Collapsible.Content className="internal-prompt-body">
        <p className="internal-prompt-about">{about}</p>
        <textarea className="internal-prompt-text" aria-label={name} value={text} readOnly spellCheck={false} />
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

/**
 * Settings › Internal prompts, each to read, not to change: what titles a new chat, then the system prompt, with the
 * current team's part. Chat title, the app's own words, first: it's there at once, so nothing moves as the other's read.
 */
export function InternalPromptsSettings() {
  const team = useAppState()?.cloud.currentTeam ?? null;
  const prompt = useQuery({ queryKey: ["own-system-prompt", team], queryFn: api.ownSystemPrompt });
  return (
    <>
      <PromptBox id="chat-title" name="Chat title" about="A new chat’s first message goes to the default model with this prompt. Its answer becomes the chat’s title." text={NAMING} />
      {prompt.data && <PromptBox id="system-prompt" name="System prompt" about="New tasks start with this prompt, followed by their worktree’s AGENTS.md and CLAUDE.md." text={prompt.data} />}
    </>
  );
}
