import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, RotateCcw } from "lucide-react";
import { Collapsible } from "radix-ui";
import type { ReactNode } from "react";
import type { Skill, SkillId } from "../../shared/types";
import { api } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { useAppState } from "../queries";
import { MoreMenu } from "../RightClickMenu";
import { useErrorPopup } from "../ui/ErrorPopups";
import "./Settings.css";

function SkillBox({ id, name, about, end, children }: { id: string; name: string; about: string; end?: ReactNode; children: ReactNode }) {
  return (
    <Collapsible.Root className="skill" data-skill={id}>
      <div className="skill-head">
        <Collapsible.Trigger className="skill-trigger">
          <ChevronRight size={12} className="skill-chevron" />
          <span className="skill-name">{name}</span>
        </Collapsible.Trigger>
        {end}
      </div>
      <Collapsible.Content className="skill-body">
        <p className="skill-about">{about}</p>
        {children}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

/** Settings › Skills: what the app has an agent do for its buttons, saved as its box loses focus; then its own system prompt, to read. */
export function SkillsSettings() {
  const confirm = useConfirm();
  const client = useQueryClient();
  const skills = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  // Its team's part comes with the team (signed in to one): read again as that changes, never one from before.
  const team = useAppState()?.cloud.currentTeam ?? null;
  const prompt = useQuery({ queryKey: ["own-system-prompt", team], queryFn: api.ownSystemPrompt });
  const done = { onSuccess: (all: Skill[]) => client.setQueryData(["skills"], all) };
  const save = useMutation({ mutationFn: ({ id, content }: { id: SkillId; content: string }) => api.saveSkill(id, content), ...done });
  const reset = useMutation({ mutationFn: (id: SkillId) => api.resetSkill(id), ...done });
  const askReset = async (skill: Skill) => {
    const ok = await confirm({ title: `Reset “${skill.name}”?`, description: "Your edits will be replaced with the skill's built-in instructions.", action: "Reset skill", danger: true });
    if (ok) reset.mutate(skill.id);
  };
  useErrorPopup(skills.error, "Couldn’t load the skills");
  useErrorPopup(save.error, "Couldn’t save the skill");
  useErrorPopup(reset.error, "Couldn’t reset the skill");

  return (
    <>
      {skills.data?.map((skill) => (
        <SkillBox
          key={skill.id}
          id={skill.id}
          name={skill.name}
          about={skill.description}
          end={skill.custom && (
            <MoreMenu className="icon-button small" entries={[{ label: "Reset skill", icon: <RotateCcw size={14} />, run: () => void askReset(skill), danger: true }]} />
          )}
        >
          <textarea
            // Shown as saved, or as built in again once reset.
            key={skill.content}
            className="skill-editor"
            aria-label={skill.name}
            defaultValue={skill.content}
            spellCheck={false}
            onBlur={(e) => {
              if (e.currentTarget.value !== skill.content) save.mutate({ id: skill.id, content: e.currentTarget.value });
            }}
          />
        </SkillBox>
      ))}
      {prompt.data && (
        <SkillBox id="system-prompt" name="System prompt" about="New tasks start with this prompt, followed by their worktree’s AGENTS.md and CLAUDE.md.">
          <textarea className="skill-editor" aria-label="System prompt" value={prompt.data} readOnly spellCheck={false} />
        </SkillBox>
      )}
    </>
  );
}
