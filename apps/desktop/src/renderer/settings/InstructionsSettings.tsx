import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Collapsible } from "radix-ui";
import { api } from "../api";
import { showError } from "../ui/ErrorPopups";
import "./Settings.css";

/**
 * Settings › Instructions (docs/design.md, Instructions): what every agent's told in every project, before its worktree's
 * AGENTS.md and CLAUDE.md (main/personalInstructions.ts); brought over from other apps' (Your work), or written here. A row
 * as Internal prompts' and Skills' are, their first line after its name; opened, what they're for and the words, saved as
 * they're left. Its field only while it's open: one always there held up every click in Settings.
 */
export function InstructionsSettings() {
  const client = useQueryClient();
  const saved = useQuery({ queryKey: ["instructions"], queryFn: () => api.getInstructions() }).data;
  const first = saved?.trim().split("\n", 1)[0] ?? "";
  const left = (text: string) => {
    if (text.trim() === (saved ?? "").trim()) return;
    api.setInstructions(text).then(
      (kept) => client.setQueryData(["instructions"], kept),
      (err: unknown) => showError("Couldn’t save your instructions", err),
    );
  };
  return (
    <Collapsible.Root className="skill" data-instructions>
      <div className="skill-head">
        <Collapsible.Trigger className="skill-trigger">
          <ChevronRight size={12} className="skill-chevron" />
          <span className="skill-name">For every project</span>
          <span className="skill-description">{saved === undefined ? "" : first || "None yet"}</span>
        </Collapsible.Trigger>
      </div>
      <Collapsible.Content className="skill-body">
        <p className="internal-prompt-about">Every agent gets these, in every project, before the project’s own AGENTS.md.</p>
        <textarea
          key={saved}
          className="skill-text"
          aria-label="Instructions for every project"
          placeholder="How you like your agents to work"
          defaultValue={saved}
          spellCheck={false}
          onBlur={(e) => left(e.currentTarget.value)}
        />
      </Collapsible.Content>
    </Collapsible.Root>
  );
}
