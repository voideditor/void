import { Archive, FilePen, GitPullRequest, type LucideIcon } from "lucide-react";
import { ruleFrom, ruleText, type NewTrigger, type PrRule } from "../shared/triggers";
import { ScheduleIcon, SessionIcon } from "./stateIcons";
import { triggerPhrase } from "./Triggers";

type Fields = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : "");
const q = (name: string) => `“${name}”`;

/** How it stands: done; skipped; never shown (the user had written meanwhile); asked of them; else under way, or failed. */
type Outcome = "done" | "skipped" | "unshown" | "asked" | "doing" | "failed";

/** What a call does, said each way: its verb and what it's to ("Archive “Fix login”"). */
interface Act {
  icon: LucideIcon;
  /** Its icon where what it's about says which (a trigger's: a schedule's or an old pull request one's), in `icon`'s place. */
  iconOf?: (input: Fields, result: Fields) => LucideIcon;
  /** Asked, or failed; under way; done; and skipped. */
  verb: readonly [asks: string, doing: string, done: string, skipped: string];
  what: (input: Fields, result: Fields) => string;
}

/** Another session it's to, where its result says one that isn't this one. */
const other = (result: Fields, how: string) => (text(result.session) && !result.this ? ` ${how} ${q(text(result.session))}` : "");
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
/** A schedule a call gave back. */
const isSchedule = (value: unknown): value is NewTrigger => isObject(value) && "schedule" in value;
const when = (result: Fields) => (isSchedule(result.trigger) ? `: ${triggerPhrase(result.trigger)}` : "");
/** The rule of a pull request trigger a call gave back, a session's from Dec 26 to 31. */
const ruleOf = (result: Fields): PrRule | null => {
  const rule = isObject(result.trigger) ? result.trigger.rule : undefined;
  return isObject(rule) && Array.isArray(rule.branches) ? ruleFrom(rule) : null;
};
/**
 * What a trigger call was about: a schedule, a session's only kind now; from Dec 26 to 31, pull requests too, said so by its own input
 * (pull_requests) or what it gave back, as it was: a line's words and icon only, nothing run again.
 */
const prRuleOf = (input: Fields, result: Fields): PrRule | null => ruleOf(result) ?? (isObject(input.pull_requests) ? ruleFrom(input.pull_requests) : null);
function triggerWords(input: Fields, result: Fields, how: string): string {
  const rule = prRuleOf(input, result);
  if (!rule) return `a schedule${other(result, how)}${when(result)}`;
  return `a pull request trigger${other(result, how)}: ${ruleText(rule)}`;
}
/** A trigger call's icon, as its words: a schedule's repeat, or a pull request's, as a PR bot's trigger has. */
const triggerIcon = (input: Fields, result: Fields): LucideIcon => (prRuleOf(input, result) ? GitPullRequest : ScheduleIcon);

/** Where a session was moved: under one, out of all (null), or, an earlier version's, under this one. */
function movedTo(result: Fields): string {
  if (result.into === null) return "to be its own session";
  return text(result.into) ? `under ${q(text(result.into))}` : "under this session";
}

const START: Act = { icon: SessionIcon, verb: ["Start", "Starting", "Started", "Skipped"], what: (i) => q(text(i.title)) };
const MOVE: Act = { icon: SessionIcon, verb: ["Move", "Moving", "Moved", "Skipped moving"], what: (_, r) => (text(r.session) ? `${q(text(r.session))} ${movedTo(r)}` : "a session") };
const ADD: Act = { icon: ScheduleIcon, iconOf: triggerIcon, verb: ["Add", "Adding", "Added", "Skipped adding"], what: (i, r) => triggerWords(i, r, "to") };
const bot = (name: (i: Fields) => string): Act["what"] => (i) => `the PR bot ${q(name(i))}`;

/** The tools that make and change sessions, triggers and PR bots, and an earlier version's names for them. */
const ACTS: Partial<Record<string, Act>> = {
  start_session: START, propose_session: START,
  move_session: MOVE, propose_session_move: MOVE,
  add_trigger: ADD, propose_trigger: ADD,
  remove_trigger: { icon: ScheduleIcon, iconOf: triggerIcon, verb: ["Remove", "Removing", "Removed", "Skipped removing"], what: (i, r) => triggerWords(i, r, "from") },
  archive_agent: { icon: Archive, verb: ["Archive", "Archiving", "Archived", "Skipped archiving"], what: (i, r) => q(text(r.name) || text(i.agent)) },
  create_pr_bot: { icon: FilePen, verb: ["Add", "Adding", "Added", "Skipped adding"], what: bot((i) => text(i.name)) },
  edit_pr_bot: { icon: FilePen, verb: ["Change", "Changing", "Changed", "Skipped changing"], what: bot((i) => text(i.bot)) },
};
export const isProposal = (name: string): boolean => Object.hasOwn(ACTS, name);

type Standing = { waiting: boolean; failed: boolean };
function outcomeOf(result: Fields, { waiting, failed }: Standing): Outcome {
  if (result.skipped) return "skipped";
  if (result.shown === false) return "unshown";
  if (Object.keys(result).length > 0) return "done";
  if (waiting) return "asked";
  return failed ? "failed" : "doing";
}

/** Its line in its reply (ToolCall; docs/design.md, Asks), said as it went: Started “Fix the login test”; Skipped archiving “Fix login”. */
export function proposalLine(name: string, input: Fields, result: Fields, standing: Standing): [LucideIcon, string] {
  const { icon, iconOf, verb, what } = ACTS[name] ?? START;
  const [asks, doing, done, skipped] = verb;
  const it = what(input, result);
  const said = { done: `${done} ${it}`, skipped: `${skipped} ${it}`, unshown: `Didn’t ask to ${asks.toLowerCase()} ${it}`, asked: `${asks} ${it}?`, doing: `${doing} ${it}`, failed: `${asks} ${it}` };
  return [iconOf?.(input, result) ?? icon, said[outcomeOf(result, standing)]];
}
