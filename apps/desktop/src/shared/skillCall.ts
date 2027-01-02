import type { ProjectSkill } from "./types";

/** A skill called in a message: its name, and where its `/name` is. */
export interface SkillCall {
  name: string;
  from: number;
  to: number;
}

/**
 * The skills a message calls, first to last (docs/design.md, Skills): each `/name` that starts a word, anywhere in it. Not part of
 * a path (/usr/bin, src/ui-review), a file (/notes.md) or a longer name. `isSkill`, the names there are; without it, any's one.
 */
export function skillCalls(text: string, isSkill: (name: string) => boolean = () => true): SkillCall[] {
  const calls = Array.from(text.matchAll(/(?<![^\s(])\/([a-z0-9-]+)(?![\w/-]|[.:@]\w)/gi), ({ 0: call, 1: name = "", index }) => ({ name: name.toLowerCase(), from: index, to: index + call.length }));
  return calls.filter(({ name }) => isSkill(name));
}

/**
 * What a skill says, with what it's called with put in as Claude Code puts it: $ARGUMENTS, all of it; $ARGUMENTS[0] or $0, its
 * first word (or more, "in quotes"), $1 the next; one it wasn't given, left as written; \$0, a plain $0.
 */
function withArguments(content: string, args: string): string {
  const each = Array.from(args.matchAll(/"([^"]*)"|'([^']*)'|\S+/g), ([whole, double, single]) => double ?? single ?? whole);
  return content.replace(/(\\*)\$(?:ARGUMENTS(?:\[(\d+)\])?|(\d+)(?!\w))/g, (whole: string, slashes: string, indexed?: string, short?: string) => {
    if (slashes.length === 1) return whole.slice(1);
    const at = indexed ?? short;
    const given = at === undefined ? args : each[Number(at)];
    return given === undefined ? whole : slashes + given;
  });
}

/**
 * The user's words as the agent gets them: what each skill called in them says before them, with what's typed after it, up to
 * the next one called, put in; none called, as typed. So every agent's told alike, and never with a /name first: Claude Code
 * takes that as a command of its own, and tells the model there's none so named (or runs its own: /review).
 */
export function withSkills(text: string, skills: ProjectSkill[]): string {
  const calls = skillCalls(text, (name) => skills.some((s) => s.name === name));
  const said = calls.map(({ name, to }, i) => {
    // None where a comma, a full stop or a bracket ends it: "with /ui-review, then ...".
    const args = /^[\s:]([^]*)/.exec(text.slice(to, calls[i + 1]?.from))?.[1]?.trim() ?? "";
    const content = skills.find((s) => s.name === name)?.content ?? "";
    return `The user called the project's ${name} skill. Follow it:\n<skill name="${name}">\n${withArguments(content, args)}\n</skill>`;
  });
  // One called twice for the same thing is told once.
  return [...new Set(said), text].join("\n\n");
}
