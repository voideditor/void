import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { showError } from "../ui/ErrorPopups";
import "../imports/Imports.css";
import "./Settings.css";

/**
 * Settings › Instructions (docs/design.md, Instructions): what every agent's told in every project, before its worktree's
 * AGENTS.md and CLAUDE.md (main/personalInstructions.ts); brought over from other apps' (Your work), or written here. Saved as
 * it's left.
 */
export function InstructionsSettings() {
  const client = useQueryClient();
  const saved = useQuery({ queryKey: ["instructions"], queryFn: () => api.getInstructions() }).data;
  const left = (text: string) => {
    if (text.trim() === (saved ?? "").trim()) return;
    api.setInstructions(text).then(
      (kept) => client.setQueryData(["instructions"], kept),
      (err: unknown) => showError("Couldn’t save your instructions", err),
    );
  };
  return (
    <div className="instructions-setting">
      <p className="setting-about">Every agent gets these, in every project, before the project’s own AGENTS.md.</p>
      {saved !== undefined && (
        <textarea
          key={saved}
          className="skill-text instructions-text"
          aria-label="Instructions for every project"
          placeholder="How you like your agents to work"
          defaultValue={saved}
          spellCheck={false}
          onBlur={(e) => left(e.currentTarget.value)}
        />
      )}
    </div>
  );
}
