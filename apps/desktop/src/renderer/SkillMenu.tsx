import { useQuery } from "@tanstack/react-query";
import { Popover } from "radix-ui";
import { useId, useState, type KeyboardEvent, type RefObject, type SyntheticEvent } from "react";
import { skillCall } from "../shared/skillCall";
import type { AppState, MemoryScope, ProjectSkill } from "../shared/types";
import { usePopupBounds } from "./popups";
import { queryClient, stateKey } from "./queries";
import { knowledgeScope, localScope, skillsQuery } from "./settings/ProjectSettings";
import { writeEdit } from "./textUndo";

/** Whose skills a project's are, as the app has it now: none for No project, or one out of reach. */
function scopeOf(projectId: string | null | undefined): MemoryScope | null {
  const state = queryClient.getQueryData<AppState>(stateKey);
  const project = state?.projects.find((p) => p.id === projectId);
  return state && project ? knowledgeScope(project, state.cloud) : null;
}

/** What's typed of a skill's name, from the / the message starts with to the caret; null where the caret's in none. */
const typedIn = ({ value, selectionStart }: HTMLTextAreaElement) => /^\/([a-z0-9-]*)$/i.exec(value.slice(0, selectionStart))?.[1]?.toLowerCase() ?? null;

/** Those with what's typed in their names, the ones that start with it first. */
function matching(skills: ProjectSkill[], typed: string): ProjectSkill[] {
  const found = skills.filter((s) => s.name.includes(typed));
  return [...found.filter((s) => s.name.startsWith(typed)), ...found.filter((s) => !s.name.startsWith(typed))];
}

/** A key by itself: not with another held, nor an input method's. */
const alone = (e: KeyboardEvent) => !(e.nativeEvent.isComposing || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey);

interface ListProps {
  id: string;
  /** Over it, at its left. */
  box: RefObject<HTMLElement | null>;
  skills: ProjectSkill[];
  /** The one lit. */
  at: number;
  onLight: (at: number) => void;
  onPick: (name: string) => void;
  onShut: () => void;
}

/** The menu itself, none with nothing to offer. The box keeps the focus, and Escape, which would stop its reply (keyDown). */
function SkillList({ id, box, skills, at, onLight, onPick, onShut }: ListProps) {
  const bounds = usePopupBounds();
  return (
    <Popover.Root open={skills.length > 0} onOpenChange={(open) => !open && onShut()}>
      <Popover.Anchor virtualRef={box} />
      <Popover.Portal>
        <Popover.Content className="menu skill-menu" role="listbox" id={id} aria-label="Skills" side="top" align="start" sideOffset={6} {...bounds}
          onOpenAutoFocus={(e) => e.preventDefault()} onCloseAutoFocus={(e) => e.preventDefault()} onEscapeKeyDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
          <div className="menu-scroll">
            {skills.map((skill, i) => (
              <div key={skill.id} id={`${id}-${i}`} role="option" aria-selected={i === at} className="menu-item" data-highlighted={i === at ? "" : undefined} onPointerMove={() => onLight(i)} onClick={() => onPick(skill.name)}>
                <span className="label">/{skill.name}</span>
                {skill.description && <span className="menu-value">{skill.description}</span>}
              </div>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * The skills an input box's / offers, its project's (docs/design.md, Skills): a menu over the box while a name's typed at the
 * message's start. ↑ and ↓ move in it, ↩ or Tab puts the one lit in the box, what it's for to be typed after it; ↩ on one typed
 * in full sends it; Escape shuts it. `on` is the box's to hear its field by, `keyDown` the field's keys (true, taken).
 */
export function useSkillMenu(input: RefObject<HTMLTextAreaElement | null>, box: RefObject<HTMLElement | null>, projectId: string | null | undefined) {
  const id = useId();
  const [open, setOpen] = useState<{ scope: MemoryScope; typed: string; at: number } | null>(null);
  // Shown at once as last read, and read again meanwhile: a teammate's change shows a moment after.
  const { data } = useQuery({ ...skillsQuery(open?.scope ?? localScope("")), enabled: open !== null, refetchOnWindowFocus: false });
  const found = open && data ? matching(data, open.typed) : [];
  const at = Math.min(open?.at ?? 0, found.length - 1);
  const shut = () => setOpen(null);
  const light = (next: number) => open && next !== at && setOpen({ ...open, at: next });
  const step = (by: number) => {
    const next = (at + by + found.length) % found.length;
    light(next);
    document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
  };
  const pick = (name: string) => {
    const field = input.current;
    if (!field) return;
    const called = `/${name} `;
    writeEdit(field, { value: called + field.value.slice(field.selectionStart).replace(/^ /, ""), start: called.length, end: called.length });
    shut();
  };
  const keyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    const lit = found[at];
    if (!lit || !alone(e)) return false;
    if (e.key === "Enter" && skillCall(e.currentTarget.value)?.name === lit.name) {
      shut();
      return false;
    }
    const keys: Partial<Record<string, () => void>> = { ArrowDown: () => step(1), ArrowUp: () => step(-1), Enter: () => pick(lit.name), Tab: () => pick(lit.name), Escape: shut };
    const act = keys[e.key];
    if (!act) return false;
    e.preventDefault();
    act();
    return true;
  };
  const on = {
    // Read once as the box is come to, so its first / has them at once.
    onFocus: () => {
      const scope = scopeOf(projectId);
      if (scope) void queryClient.prefetchQuery({ ...skillsQuery(scope), staleTime: Infinity });
    },
    onBlur: shut,
    onChange: ({ target }: SyntheticEvent) => {
      if (target !== input.current) return;
      const typed = typedIn(input.current);
      const scope = typed === null ? null : (open?.scope ?? scopeOf(projectId));
      setOpen(typed !== null && scope ? { scope, typed, at: 0 } : null);
    },
    // Its caret moved out of the name.
    onSelect: ({ target }: SyntheticEvent) => open && target === input.current && typedIn(input.current) === null && shut(),
  };
  /** What tells a screen reader of it, on the field. */
  const aria = found.length > 0 ? ({ "aria-autocomplete": "list", "aria-controls": id, "aria-activedescendant": `${id}-${at}` } as const) : {};
  return { menu: <SkillList id={id} box={box} skills={found} at={at} onLight={light} onPick={pick} onShut={shut} />, keyDown, on, aria };
}
