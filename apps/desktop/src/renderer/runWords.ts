import { FileDiff, FilePen, FileText, Globe, MessagesSquare, Search, SquareTerminal, Wrench, type LucideIcon } from "lucide-react";

/**
 * A done call in a run (ToolCall's describeCall): its tool, its table's icon, verb and what it's done to (`what` short,
 * `full` whole), and its line's words; `plan`, a checklist's (its words its line's: Made a plan, Updated the plan).
 */
export type Said = { name: string; icon: LucideIcon; verb: string | null; what: string; full: string; words: string; plan?: boolean };

/** What came into a reply rather than its agent's own doing: a compaction, a report or message from another agent (groupReports). */
const ARRIVED = new Set(["compacted", "tool-background_message", "tool-agent_report", "tool-background_agent_report"]);
export const arrived = (item: { type: string }) => ARRIVED.has(item.type);

/**
 * A kind of call a run's line says: which calls (`is`), its icon, and what several say (`many`), counted by the files (or
 * pages) they're on where `files`, else one by one; `lead` where it's the line's first. `say`: its words whatever its calls.
 */
type Kind = { is: (said: Said) => boolean; icon?: LucideIcon; files?: boolean; many: (n: number, lead: boolean) => string; say?: (calls: Said[]) => string };
const times = (n: number) => (n === 2 ? "twice" : `${n} times`);
const verbIs = (said: Said, ...verbs: string[]) => verbs.includes(said.verb ?? "");
// Every other call, by its own icon: a plugin's, a memory's, an agent's.
const OTHER: Kind = { is: (s) => !s.plan, many: (n, lead) => `used ${n} ${lead ? "" : "other "}tool${n === 1 ? "" : "s"}` };
/**
 * The plan, as its line says it, the latest it was: least telling, last ("Ran 2 commands, updated the plan"); alone, the line's
 * words, never Ran tools.
 */
const PLAN: Kind = { is: (s) => s.plan === true, many: () => "updated the plan", say: (calls) => calls.at(-1)?.words ?? "Updated the plan" };

/** Most telling first: a run's line says them in this order, its icon its first's (the user's call, Dec 22). */
const KINDS: Kind[] = [
  { is: (s) => s.icon === FilePen && verbIs(s, "Write", "Modify", "Delete"), icon: FilePen, files: true, many: (n) => `modified ${n} files` },
  { is: (s) => s.icon === SquareTerminal && verbIs(s, "Run"), icon: SquareTerminal, many: (n) => `ran ${n} commands` },
  { is: (s) => s.name.startsWith("browser_"), icon: Globe, many: () => "used the browser" },
  { is: (s) => s.icon === Globe && verbIs(s, "Read"), icon: Globe, files: true, many: (n) => `read ${n} pages` },
  { is: (s) => verbIs(s, "Search the web"), icon: Search, many: (n) => `searched the web ${times(n)}` },
  { is: (s) => s.icon === FileDiff && verbIs(s, "Read"), icon: FileDiff, many: () => "read the changes" },
  { is: (s) => s.icon === FileText && verbIs(s, "Read"), icon: FileText, files: true, many: (n) => `read ${n} files` },
  { is: (s) => s.icon === Search && verbIs(s, "Search for", "Look for", "List"), icon: Search, many: (n) => `searched ${times(n)}` },
  { is: (s) => s.name === "check_message", icon: MessagesSquare, many: () => "checked on messages", say: ([one, more]) => (one && !more ? one.words : "checked on messages") },
  { is: (s) => s.icon === MessagesSquare, icon: MessagesSquare, many: () => "looked through chats" },
  OTHER,
  PLAN,
];

const capital = (text: string, lead: boolean) => (lead ? text.charAt(0).toUpperCase() : text.charAt(0).toLowerCase()) + text.slice(1);

/**
 * One kind's part of the line: where its calls all did the same, its call's own words, how often after them (a file, said
 * once: Modified ToolCall.css; else Ran node twice); else how many.
 */
function clause(kind: Kind, calls: Said[], lead: boolean, alone: boolean): string {
  if (kind.say) return capital(kind.say(calls), lead);
  const things = new Set(kind.files ? calls.flatMap((s) => s.full.split(", ").filter(Boolean)) : calls.map((s) => s.words));
  const [one] = calls;
  // A line with no verb ("Preview: Settings page") reads as a run's only part, never after another.
  if (!one || things.size > 1 || (one.verb === null && !alone)) return capital(kind.many(kind.files ? things.size : calls.length, lead), lead);
  return capital(kind.files || one.verb === null || calls.length === 1 ? one.words : `${one.words} ${times(calls.length)}`, lead);
}

/**
 * A finished run's line: what its calls did, most telling first, with that one's icon ("Modified ToolCall.css, ran 2
 * commands", the user's call, Dec 22), its plan last. Nothing done to say (every call failed, or only reports came in): Ran tools.
 */
export function runWords(said: Said[]): [LucideIcon, string] {
  const byKind = new Map<Kind, Said[]>();
  for (const s of said) {
    const kind = KINDS.find((k) => k.is(s)) ?? OTHER;
    byKind.set(kind, [...(byKind.get(kind) ?? []), s]);
  }
  const kinds = KINDS.filter((kind) => byKind.has(kind));
  const [first] = kinds;
  if (!first) return [Wrench, "Ran tools"];
  const words = kinds.map((kind, i) => clause(kind, byKind.get(kind) ?? [], i === 0, kinds.length === 1)).join(", ");
  return [first.icon ?? byKind.get(first)?.[0]?.icon ?? Wrench, words];
}
