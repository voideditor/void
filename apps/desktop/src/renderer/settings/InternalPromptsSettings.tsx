import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Collapsible } from "radix-ui";
import type { ReactNode } from "react";
import { INTERNAL_PROMPTS } from "../../shared/internalPrompts";
import { api } from "../api";
import { useAppState } from "../queries";
import "./Settings.css";

/** One of them: its name, opening to what it's for and its words, to read. */
function PromptBox({ id, name, about, children }: { id: string; name: string; about: string; children: ReactNode }) {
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
        {children}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

/**
 * Settings › Internal prompts: what the app has an agent follow at set moments (internalPrompts.ts), then its own system
 * prompt, each to read, not to change (the user's call, Dec 19: "the user will never want to change these prompts really,
 * they should not really be in settings ... For now you can put them in Internal prompts"; Settings › Skills, to change,
 * till then).
 */
export function InternalPromptsSettings() {
  // Its team's part comes with the team (signed in to one): read again as that changes, never one from before.
  const team = useAppState()?.cloud.currentTeam ?? null;
  const prompt = useQuery({ queryKey: ["own-system-prompt", team], queryFn: api.ownSystemPrompt });
  return (
    <>
      {INTERNAL_PROMPTS.map((internal) => (
        <PromptBox key={internal.id} id={internal.id} name={internal.name} about={internal.about}>
          <textarea className="internal-prompt-text" aria-label={internal.name} value={internal.text} readOnly spellCheck={false} />
        </PromptBox>
      ))}
      {prompt.data && (
        <PromptBox id="system-prompt" name="System prompt" about="New tasks start with this prompt, followed by their worktree’s AGENTS.md and CLAUDE.md.">
          <textarea className="internal-prompt-text" aria-label="System prompt" value={prompt.data} readOnly spellCheck={false} />
        </PromptBox>
      )}
    </>
  );
}
