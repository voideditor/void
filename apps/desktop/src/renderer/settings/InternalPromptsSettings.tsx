import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Collapsible } from "radix-ui";
import { api } from "../api";
import { useAppState } from "../queries";
import "./Settings.css";

/** The read-only system prompt includes instructions for the current team. */
export function InternalPromptsSettings() {
  const team = useAppState()?.cloud.currentTeam ?? null;
  const prompt = useQuery({ queryKey: ["own-system-prompt", team], queryFn: api.ownSystemPrompt });
  if (!prompt.data) return null;
  return (
    <Collapsible.Root className="internal-prompt" data-prompt="system-prompt">
      <div className="internal-prompt-head">
        <Collapsible.Trigger className="internal-prompt-trigger">
          <ChevronRight size={12} className="internal-prompt-chevron" />
          <span className="internal-prompt-name">System prompt</span>
        </Collapsible.Trigger>
      </div>
      <Collapsible.Content className="internal-prompt-body">
        <p className="internal-prompt-about">New tasks start with this prompt, followed by their worktree’s AGENTS.md and CLAUDE.md.</p>
        <textarea className="internal-prompt-text" aria-label="System prompt" value={prompt.data} readOnly spellCheck={false} />
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
