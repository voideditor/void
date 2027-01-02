import { EditorView, type ViewUpdate } from "@codemirror/view";
import { useQuery } from "@tanstack/react-query";
import { Popover } from "radix-ui";
import { useId, useMemo, useState, type KeyboardEvent, type RefObject } from "react";
import type { AppState, MemoryScope, ProjectSkill } from "../shared/types";
import { usePopupBounds } from "./popups";
import { queryClient, stateKey } from "./queries";
import { knowledgeScope, localScope, skillsQuery } from "./settings/ProjectSettings";
import { isThing, isTyping, skillChip, skillNames } from "./skillChip";

/** Whose skills a project's are, as the app has it now: none for No project, or one out of reach. */
function scopeOf(projectId: string | null | undefined): MemoryScope | null {
  const state = queryClient.getQueryData<AppState>(stateKey);
  const project = state?.projects.find((p) => p.id === projectId);
  return state && project ? knowledgeScope(project, state.cloud) : null;
}

/** The box's words, and whose skills they can call. */
interface Words {
  text: string;
  projectId?: string | null | undefined;
}

/** A / that starts a word, where a skill's name can go. */
const SLASH = String.raw`(?<![^\s(])\/`;
const SLASHED = new RegExp(SLASH);
const NAMED = new RegExp(`${SLASH}([a-z0-9-]*)$`, "i");

/** The project's skills while a word of the text starts with a /: as last read, at once, and read again meanwhile (`reading`: for the first time). */
function useSkills({ text, projectId }: Words) {
  const asked = SLASHED.test(text);
  const scope = useMemo(() => (asked ? scopeOf(projectId) : null), [asked, projectId]);
  const { data, isLoading } = useQuery({ ...skillsQuery(scope ?? localScope("")), enabled: scope !== null, refetchOnWindowFocus: false });
  return { skills: scope ? data : undefined, reading: isLoading };
}

/** What's typed of a skill's name, from the / before it (at `from`) to the caret; null where the caret's in none, or after one that's a thing. */
function typedIn({ state }: EditorView): { from: number; name: string } | null {
  const caret = state.selection.main.from;
  const line = state.doc.lineAt(caret);
  const found = NAMED.exec(line.text.slice(0, caret - line.from));
  if (!found || isThing(state, line.from + found.index)) return null;
  return { from: line.from + found.index, name: (found[1] ?? "").toLowerCase() };
}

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
 * The skills an input box's / offers, its project's (docs/design.md, Skills): a menu over the box while a name's typed, from a /
 * that starts a word. ↑ and ↓ move in it, ↩ or Tab puts the one lit in the box, what it's for to be typed after it; ↩ on one typed
 * in full, alone in the box, sends it; Escape shuts it. Its name put in, it's one thing in the words (`extension`, skillChip.ts).
 * `on` is the box's to hear of its focus by; `typed` and `moved` hear of its words' edits and its caret's moves, `keyDown` its
 * keys (true, taken).
 */
export function useSkillMenu(input: RefObject<EditorView | null>, box: RefObject<HTMLElement | null>, words: Words) {
  const id = useId();
  const [open, setOpen] = useState<{ typed: string; at: number } | null>(null);
  const { skills, reading } = useSkills(words);
  const found = open && skills ? matching(skills, open.typed) : [];
  const at = Math.min(open?.at ?? 0, found.length - 1);
  const shut = () => setOpen(null);
  const light = (next: number) => open && next !== at && setOpen({ ...open, at: next });
  const step = (by: number) => {
    const next = (at + by + found.length) % found.length;
    light(next);
    document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
  };
  const pick = (name: string) => {
    const view = input.current;
    const typed = view && typedIn(view);
    if (!typed) return;
    const called = `/${name} `;
    const caret = view.state.selection.main.from;
    const spaced = view.state.sliceDoc(caret, caret + 1) === " ";
    view.dispatch({ changes: { from: typed.from, to: spaced ? caret + 1 : caret, insert: called }, selection: { anchor: typed.from + called.length }, userEvent: "input.complete", scrollIntoView: true });
    shut();
  };
  const keyDown = (e: KeyboardEvent): boolean => {
    const lit = found[at];
    if (!lit || !alone(e)) return false;
    if (e.key === "Enter" && words.text.trim().toLowerCase() === `/${lit.name}`) {
      shut();
      return false;
    }
    const tab = () => {
      // Not one to get about by: no ring round the box (main.tsx).
      document.documentElement.removeAttribute("data-tabbing");
      pick(lit.name);
    };
    const keys: Partial<Record<string, () => void>> = { ArrowDown: () => step(1), ArrowUp: () => step(-1), Enter: () => pick(lit.name), Tab: tab, Escape: shut };
    const act = keys[e.key];
    if (!act) return false;
    e.preventDefault();
    act();
    return true;
  };
  const on = {
    // Read once as the box is come to, so its first / has them at once.
    onFocus: () => {
      const scope = scopeOf(words.projectId);
      if (scope) void queryClient.prefetchQuery({ ...skillsQuery(scope), staleTime: Infinity });
    },
    onBlur: shut,
  };
  const typed = ({ view, transactions }: ViewUpdate) => {
    const found = transactions.some(isTyping) ? typedIn(view) : null;
    setOpen(found && { typed: found.name, at: 0 });
  };
  /** Its caret moved: out of the name perhaps, or, by ⌫, into one that's text again. */
  const moved = (update: ViewUpdate) => {
    if (update.transactions.some(isTyping)) typed(update);
    else if (open && typedIn(update.view) === null) shut();
  };
  const names = useMemo(() => (reading ? null : new Set(skills?.map((s) => s.name))), [skills, reading]);
  /** The option lit, for a screen reader, told of it on the field. */
  const lit = found.length > 0 ? `${id}-${at}` : null;
  const extension = useMemo(
    () => [skillChip, skillNames.of(names), EditorView.contentAttributes.of(lit ? { "aria-autocomplete": "list", "aria-controls": id, "aria-activedescendant": lit } : {})],
    [names, id, lit],
  );
  return { menu: <SkillList id={id} box={box} skills={found} at={at} onLight={light} onPick={pick} onShut={shut} />, extension, keyDown, on, typed, moved };
}
