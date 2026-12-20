import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Trash2 } from "lucide-react";
import { Collapsible } from "radix-ui";
import { useRef, useState, type KeyboardEvent } from "react";
import { skillName } from "../../shared/skillName";
import type { MemoryScope, ProjectSkill, SkillDraft } from "../../shared/types";
import { api } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { MoreMenu } from "../RightClickMenu";
import { useErrorPopup } from "../ui/ErrorPopups";
import "./Settings.css";

/** ↩ in a one-line field: done with it, saved as it's left. */
const enterLeaves = (e: KeyboardEvent<HTMLInputElement>) => e.key === "Enter" && e.currentTarget.blur();

/**
 * One of them: its name and when to use it, opening to those to change and what it says. Any one left, all three saved as
 * they are then (one saved a moment before and not back yet never undoes another). `resets`: shown again as they're kept.
 */
function SkillBox({ skill, opened, resets, onSave, onDelete }: { skill: ProjectSkill; opened: boolean; resets: number; onSave: (draft: SkillDraft) => void; onDelete: () => void }) {
  const name = useRef<HTMLInputElement>(null);
  const about = useRef<HTMLInputElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const left = () => {
    const draft = { name: name.current?.value ?? skill.name, description: about.current?.value ?? skill.description, content: text.current?.value ?? skill.content };
    if (draft.name !== skill.name || draft.description !== skill.description || draft.content !== skill.content) onSave(draft);
  };
  return (
    <Collapsible.Root className="skill" data-skill={skill.name} defaultOpen={opened}>
      <div className="skill-head">
        <Collapsible.Trigger className="skill-trigger">
          <ChevronRight size={12} className="skill-chevron" />
          <span className="skill-name">{skill.name}</span>
          {skill.description && <span className="skill-description">{skill.description}</span>}
        </Collapsible.Trigger>
        <MoreMenu className="icon-button small" entries={[{ label: "Delete skill…", icon: <Trash2 size={14} />, run: onDelete, danger: true }]} />
      </div>
      <Collapsible.Content className="skill-body">
        {/* The name keyed by what's kept too, so one made a skill's (UI review, ui-review) shows as it's kept. */}
        <input ref={name} key={`name ${resets} ${skill.name}`} className="input" aria-label="Name" defaultValue={skill.name} spellCheck={false} onBlur={left} onKeyDown={enterLeaves} />
        <input ref={about} key={`about ${resets}`} className="input" aria-label="When to use it" placeholder="When to use it" defaultValue={skill.description} onBlur={left} onKeyDown={enterLeaves} />
        <textarea ref={text} key={`text ${resets}`} className="skill-text" aria-label="What it says" placeholder="What it says to do" defaultValue={skill.content} spellCheck={false} onBlur={left} />
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

const keyOf = ({ teamId, userId, projectId }: MemoryScope) => ["project-skills", teamId, userId, projectId];

/**
 * Their saves one after another, each from the version the one before left. A teammate's change since: none saved, said
 * so, and they're read again, their boxes showing them as they are now.
 */
function useSkillSaves(scope: MemoryScope) {
  const client = useQueryClient();
  const key = keyOf(scope);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const [opened, setOpened] = useState<string | null>(null);
  const [resets, setResets] = useState(0);
  const [error, setError] = useState<unknown>(null);
  useErrorPopup(error, "Couldn’t save the skill");
  const save = (id: string | null, draft: SkillDraft) => {
    chain.current = chain.current.then(async () => {
      const version = id === null ? null : (client.getQueryData<ProjectSkill[]>(key)?.find((s) => s.id === id)?.version ?? null);
      try {
        const all = await api.saveProjectSkill(scope, draft, id, version);
        client.setQueryData(key, all);
        setOpened(id ?? all.find((s) => s.name === skillName(draft.name))?.id ?? null);
      } catch (err) {
        setError(err);
        await client.invalidateQueries({ queryKey: key });
        setResets((n) => n + 1);
      }
    });
  };
  return { save, opened, resets };
}

function SkillList({ scope }: { scope: MemoryScope }) {
  const client = useQueryClient();
  const key = keyOf(scope);
  // Read again each time they're shown, and as the app's come back to: a teammate's change shows.
  const skills = useQuery({ queryKey: key, queryFn: () => api.projectSkills(scope), staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always" });
  const { save, opened, resets } = useSkillSaves(scope);
  const remove = useMutation({ mutationFn: (id: string) => api.deleteProjectSkill(scope, id), onSuccess: (all: ProjectSkill[]) => client.setQueryData(key, all) });
  const view = useMutation({ mutationFn: () => api.viewSkills(scope) });
  const confirm = useConfirm();
  useErrorPopup(skills.error, "Couldn’t read the skills");
  useErrorPopup(remove.error, "Couldn’t delete the skill");
  useErrorPopup(view.error, "Couldn’t open the skills folder");
  const add = () => {
    const names = new Set(skills.data?.map((s) => s.name));
    let name = "new-skill";
    for (let i = 2; names.has(name); i++) name = `new-skill-${i}`;
    save(null, { name, description: "", content: "" });
  };
  const askDelete = async (skill: ProjectSkill) => {
    const ok = await confirm({ title: `Delete “${skill.name}”?`, description: "No agent of the project gets it then, your teammates’ too.", action: "Delete skill", danger: true });
    if (ok) remove.mutate(skill.id);
  };
  return (
    <>
      {skills.data?.map((skill) => (
        <SkillBox key={skill.id} skill={skill} opened={opened === skill.id} resets={resets} onSave={(draft) => save(skill.id, draft)} onDelete={() => void askDelete(skill)} />
      ))}
      <div className="skill-actions">
        <button type="button" className="button" onClick={add}>
          New skill
        </button>
        <button type="button" className="button ghost" onClick={() => view.mutate()}>
          View skills
        </button>
      </div>
    </>
  );
}

/**
 * Project settings › Skills (docs/design.md, Skills): how to do something in the project, which every agent of it gets
 * (the user's call, Dec 19: "skills canonically are a list of files that every agent gets by default that instruct it on
 * how to do things like ui review"), kept on the team's server as its memories are ("we need skills to be cloud based like
 * memories"), every member's to read and change. A project not on the team's list has none.
 */
export function ProjectSkills({ scope }: { scope: MemoryScope | null }) {
  if (!scope) return <p className="empty">Skills are your team’s, kept for projects on its list with a GitHub repository.</p>;
  return <SkillList scope={scope} />;
}
