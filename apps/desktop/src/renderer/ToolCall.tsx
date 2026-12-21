import { getToolName, type DynamicToolUIPart, type FileUIPart, type ToolUIPart } from "ai";
import clsx from "clsx";
import { Blocks, BookOpen, Camera, Circle, CircleCheck, CircleX, FileDiff, FilePen, FileText, GitBranch, Globe, Hourglass, KeyRound, Lightbulb, ListTodo, LoaderCircle } from "lucide-react";
import { MessageCircleQuestion, MessagesSquare, MousePointerClick, ScrollText, Search, SearchCheck, SearchX, Shapes, Sparkles, SquareTerminal, Timer, TriangleAlert, Type, Wrench, type LucideIcon } from "lucide-react";
import { AppWindow, ArrowDownUp, ArrowUpRight, Braces, Keyboard, ListChecks, MousePointer2, Move, Network, Upload, Users, X } from "lucide-react";
import { Collapsible } from "radix-ui";
import { createContext, use, useContext, useState, type CSSProperties, type ReactElement } from "react";
import { reportBody, reportedAs } from "../shared/reports";
import { saidNo } from "../shared/saidNo";
import type { Approval, RequestAnswer, UserRequest, WorkItem } from "../shared/types";
import { AgentReport, chevron, Fold } from "./AppLines";
import { Markdown } from "./Markdown";
import { MenuOn, type MenuEntry } from "./RightClickMenu";
import { ActivityDot, BotIcon } from "./stateIcons";
import { imagesOf, ToolImages, type Pictures } from "./ToolImages";
import { addedUp, callLines, type Lines } from "./toolLines";
import { useHeld, WordsIn, type Held } from "./ui/WordsIn";
import "./ToolCall.css";

export type Part = ToolUIPart | DynamicToolUIPart;
type Input = Record<string, unknown>;
export type OnAnswer = (id: string, answer: RequestAnswer) => void;
export type { Reply } from "./Requests";

export const isRecord = (value: unknown): value is Input => typeof value === "object" && value !== null;
const isString = (value: unknown): value is string => typeof value === "string";
const str = (value: unknown) => (isString(value) ? value : "");
export const inputOf = (part: Part): Input => (isRecord(part.input) ? part.input : {});
export const running = (part: Part) => part.state === "input-streaming" || part.state === "input-available";
// Keep bookkeeping in the log for the spec and board. A tell_user call shows only its message.
const QUIET_TOOLS = new Set(["item_status", "list_items", "set_task_status", "tell_user"]);

/** The first of `keys` the input has: the app's and other agents' tools name the same thing differently. */
const pick = (i: Input, keys: string) => str(keys.split(" ").map((key) => i[key]).find((value) => value !== undefined && value !== null));
const clip = (text: string, max = 40) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};
const short = (text: string) => clip(text, 30);
/** Never use a routing id as a display name, even before a call resolves or after a chat is deleted. */
export const agentLabel = (name: string) => !name || /^[\da-f]{8}-[\da-f-]*$/i.test(name) ? "agent" : name;
const baseName = (path: string) => path.replace(/\/+$/, "").split("/").at(-1) || path;
const site = (url: string) => URL.parse(url)?.host.replace(/^www\./, "") || clip(url);

/** Words a command's program comes after (`sudo`, an `if`'s), and what only sets up for it (`cd`, `export`, `[`). */
const LEADING = new Set("sudo env time nohup exec command builtin noglob if elif then else do while until ! {".split(" "));
const SETUP = new Set("cd pushd popd export unset set source . for done fi esac } [ [[ true false :".split(" "));

/** "npm" for `cd app && FOO=1 npm test`. */
function programOf(command: string): string {
  for (const step of command.split(/&&|\|\||[;|&\n]/)) {
    const word = step.trim().split(/\s+/).map((w) => w.replace(/^[("']+|[)"']+$/g, "")).find((w) => w && !LEADING.has(w) && !/^[A-Za-z_]\w*=/.test(w));
    if (word && !SETUP.has(word)) return short(baseName(word));
  }
  return short(command);
}

/** Each verb a call's line starts with, asked for: under way, and done. */
const VERBS = {
  Run: ["Running", "Ran"], Start: ["Starting", "Started"], Read: ["Reading", "Read"], Write: ["Writing", "Wrote"], Edit: ["Editing", "Edited"],
  Delete: ["Deleting", "Deleted"], "Search for": ["Searching for", "Searched for"], "Search the web": ["Searching the web", "Searched the web"],
  Search: ["Searching", "Searched"], "Scrape for": ["Scraping for", "Scraped for"],
  "Look for": ["Looking for", "Looked for"], List: ["Listing", "Listed"], Open: ["Opening", "Opened"], "Go to": ["Going to", "Went to"],
  Click: ["Clicking", "Clicked"], "Type into": ["Typing into", "Typed into"], Take: ["Taking", "Took"], Check: ["Checking", "Checked"],
  Stop: ["Stopping", "Stopped"], "Wait for": ["Waiting for", "Waited for"], Message: ["Messaging", "Messaged"], Update: ["Updating", "Updated"],
  "Hover over": ["Hovering over", "Hovered over"], Drag: ["Dragging", "Dragged"], Scroll: ["Scrolling", "Scrolled"], Press: ["Pressing", "Pressed"],
  Type: ["Typing", "Typed"], Set: ["Setting", "Set"], Upload: ["Uploading", "Uploaded"], Close: ["Closing", "Closed"],
} as const;
type Verb = keyof typeof VERBS;

/** A verb and what it's done to: short for the line (`what`), whole for the user to allow (`full`). With no verb, the line. */
type Step = { icon: LucideIcon; verb: Verb | null; what: string; full: string };
type Describe = (i: Input) => Step;
const step = (icon: LucideIcon, verb: Verb, what: string, full = what): Step => ({ icon, verb, what, full });
const named = (icon: LucideIcon, line: string): Step => ({ icon, verb: null, what: clip(line, 60), full: line });
const on = (icon: LucideIcon, verb: Verb, of: (i: Input) => string, cut: (whole: string) => string): Describe => (i) => step(icon, verb, cut(of(i)), of(i));

const file = (i: Input) => pick(i, "path file_path filePath targetFile target_file relativeWorkspacePath targetDirectory target_directory");
const command = (i: Input) => (Array.isArray(i.command) ? str(i.command.at(-1)) : pick(i, "command cmd"));
const pattern = (i: Input) => pick(i, "pattern query globPattern glob_pattern");
const field = (key: string) => (i: Input) => str(i[key]);
const run = (verb: Verb) => on(SquareTerminal, verb, command, programOf);
const read = on(FileText, "Read", file, baseName);
const write = on(FilePen, "Write", file, baseName);
const edit = on(FilePen, "Edit", file, baseName);
const webSearch = (query: string) => step(Search, "Search the web", query && `for ${clip(query)}`, query && `for ${query}`);
/** Where a browser tool acts: an element's ref, or a point in a screenshot ("to_" for where a drag ends). */
const spot = (i: Input, to = "") => str(i[`${to}ref`]) || [i[`${to}x`], i[`${to}y`]].flatMap((v) => (typeof v === "number" ? [Math.round(v)] : [])).join(", ");
const listed = (value: unknown) => (Array.isArray(value) ? value : [value]).map((v) => (isString(v) ? v : JSON.stringify(v))).join(", ");
const waitedFor = (i: Input) => {
  if (isString(i.text)) return `"${clip(i.text)}"`;
  return isString(i.gone) ? `"${clip(i.gone)}" to go` : `${typeof i.seconds === "number" ? i.seconds : 1} s`;
};
const filesOf = (i: Input) => (Array.isArray(i.files) ? i.files.map(str) : []);
const todosOf = (i: Input) => (Array.isArray(i.todos) ? i.todos : []).filter(isRecord)
  .map((t) => ({ content: str(t.content), status: str(t.status) })).filter((t) => t.content.trim());
const plan: Describe = (i) => {
  const todos = todosOf(i);
  if (!todos.length) return step(ListTodo, "Update", "the plan");
  return named(ListTodo, `Plan · ${todos.filter((t) => t.status === "completed").length} of ${todos.length} done`);
};
const questions: Describe = (i) => {
  const all = Array.isArray(i.questions) ? i.questions.filter(isRecord) : [];
  const first = str(all.at(0)?.question) || "Asked you something";
  return named(MessageCircleQuestion, all.length > 1 ? `${first} (+${all.length - 1} more)` : first);
};
/** Whose chats a call lists or searches, in words: everyone's (none said), the user's, the team's, or a teammate's. */
const WHOSE: Partial<Record<string, string>> = { me: "your ", you: "your ", others: "the team's " };
const whose = (i: Input) => (str(i.who).trim() ? (WHOSE[str(i.who).trim().toLowerCase()] ?? `${str(i.who).trim()}'s `) : "");
/** Only whose chats in the line. Keep filters in the full description. */
const chatsListed: Describe = (i) => {
  if (str(i.query)) return step(MessagesSquare, "Look for", `chats about ${clip(str(i.query))}`, `chats about ${str(i.query)}`);
  const what = `${whose(i)}chats${str(i.project) && ` in ${str(i.project)}`}${str(i.title) && ` about ${str(i.title)}`}`;
  return step(MessagesSquare, "Read", clip(`${whose(i)}chats`, 60), what);
};
/** A preview it started: by its title; to allow, with the command its server runs. */
const preview: Describe = (i) => {
  const line = `Preview: ${str(i.title)}`;
  return { icon: AppWindow, verb: null, what: clip(line, 60), full: isString(i.command) ? `${line}, running ${i.command}` : line };
};
/** A PR reviewer's look at its commit's changes (the Changes tab's icon): some files', or all of them. */
const commitChanges: Describe = (i) => {
  const paths = Array.isArray(i.paths) ? i.paths.map(str).filter(Boolean) : [];
  return paths.length === 0 ? step(FileDiff, "Read", "the commit's changes") : step(FileDiff, "Read", `the changes to ${clip(paths.map(baseName).join(", "))}`, `the changes to ${paths.join(", ")}`);
};
/** Codex's gives a patch; Cursor's, the file. */
const patch: Describe = (i) => {
  const files = [...str(i.input).matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => str(m[1]));
  return files.length ? step(FilePen, "Edit", clip(files.map(baseName).join(", ")), files.join(", ")) : edit(i);
};

/** What each tool's calls do: the app's, and Claude Code's, Codex's, OpenCode's and Cursor's (and earlier versions' names). */
const TOOLS: [string, Describe][] = [
  // One in the background: Running command, and (WorkLine) a short preview of it.
  ["bash", (i) => (i.run_in_background ? step(SquareTerminal, "Run", "command", command(i)) : run("Run")(i))],
  ["Bash exec_command shell shell_command run_terminal_cmd run_terminal_command_v2", run("Run")],
  ["read_file Read read read_file_v2", read],
  ["read_attachment", (i) => i.id ? step(FileText, "Read", "attachment") : step(FileText, "List", "attachments")],
  ["write_file Write write", write],
  ["edit_file Edit MultiEdit edit edit_file_v2 search_replace", edit],
  ["str_replace_based_edit_tool", (i) => (new Map([["view", read], ["create", write]]).get(str(i.command)) ?? edit)(i)],
  ["apply_patch", patch],
  ["delete_file", on(FilePen, "Delete", file, baseName)],
  ["list list_dir list_dir_v2", on(Search, "List", file, baseName)],
  ["glob Glob file_search glob_file_search", on(Search, "Look for", pattern, clip)],
  ["grep Grep rg ripgrep_raw_search grep_search codebase_search semantic_search_full", on(Search, "Search for", pattern, clip)],
  ["commit_diff", commitChanges],
  ["WebFetch webfetch web_fetch", on(Globe, "Read", field("url"), site)],
  ["WebSearch", (i) => webSearch(str(i.query))],
  // The provider's search: OpenAI's names no query.
  ["web_search", (i) => webSearch(pick(i, "searchTerm search_term") || pattern(i))],
  ["start_background_agent agent Task Agent spawn_agent task task_v2", (i) => named(Sparkles, `Background agent: ${pick(i, "title description task_name")}`)],
  ["background_agent_report", (i) => {
    const { name, ended } = reportedAs(str(i.title));
    return named(Sparkles, `${clip(name, 60 - ended.length - 1)} ${ended}`);
  }],
  // An earlier version's follow-up to a background agent (message_agent's now).
  ["message_background_agent", (i) => step(Sparkles, "Message", "a background agent", `a background agent: ${str(i.message)}`)],
  ["todo_write TodoWrite todowrite", plan],
  ["ask_user_options ask_user", questions],
  ["ask_user_text wait_for_user", (i) => named(Hourglass, `Waiting for you: ${str(i.awaiting)}`)],
  ["ask_user_env_var request_env_var", (i) => named(KeyRound, `Asked for ${str(i.name)}`)],
  ["show_widget", () => named(Shapes, "Visual")],
  // Its background commands and agents (an earlier version's names too: task_output, task_stop).
  ["check_background task_output", (i) => step(Timer, "Check", "terminal", str(i.id))],
  ["stop_background task_stop", on(Timer, "Stop", field("id"), short)],
  ["run_in_terminal", (i) => step(SquareTerminal, "Run", `${programOf(command(i))} in the terminal`, `${command(i)} in the terminal`)],
  ["read_terminal", () => step(SquareTerminal, "Read", "the terminal")],
  ["exec", () => step(SquareTerminal, "Run", "code")],
  ["browser_open", (i) => step(Globe, "Open", `${site(str(i.url))} in a new tab`, `${str(i.url)} in a new tab`)],
  ["browser_navigate", on(Globe, "Go to", field("url"), site)],
  ["browser_tabs", () => step(Globe, "List", "the browser tabs")],
  ["browser_snapshot", () => step(Globe, "Read", "the page")],
  ["browser_click", (i) => step(MousePointerClick, "Click", spot(i))],
  ["browser_hover", (i) => step(MousePointer2, "Hover over", spot(i))],
  ["browser_drag", (i) => step(Move, "Drag", `${spot(i)} to ${spot(i, "to_")}`)],
  ["browser_scroll", (i) => step(ArrowDownUp, "Scroll", isString(i.ref) ? `to ${i.ref}` : str(i.direction) || "down")],
  ["browser_press", on(Keyboard, "Press", field("keys"), short)],
  ["browser_type", (i) => (isString(i.ref) ? step(Type, "Type into", short(i.ref), i.ref) : step(Type, "Type", `"${clip(str(i.text))}"`, `"${str(i.text)}"`))],
  ["browser_select", (i) => step(ListChecks, "Set", `${str(i.ref)} to ${short(listed(i.value))}`, `${str(i.ref)} to ${listed(i.value)}`)],
  ["browser_wait", (i) => step(Hourglass, "Wait for", waitedFor(i))],
  ["browser_find", on(Search, "Scrape for", field("query"), (query) => query && `<${clip(query)}>`)],
  ["browser_eval", (i) => step(Braces, "Run", "JavaScript on the page", str(i.code))],
  ["browser_network", (i) => step(Network, "Read", isString(i.request) ? "a response" : "the network requests")],
  ["browser_upload", (i) => step(Upload, "Upload", clip(filesOf(i).map(baseName).join(", ")), `${filesOf(i).join(", ")} to the page`)],
  ["browser_close", () => step(X, "Close", "tab")],
  ["browser_screenshot", () => step(Camera, "Take", "a screenshot")],
  ["browser_console", () => step(ScrollText, "Read", "the browser console")],
  ["read_lints", () => step(ScrollText, "Check", "for errors")],
  ["list_chats", chatsListed],
  ["list_memories", () => step(BookOpen, "List", "project memories")],
  ["read_memory", () => step(BookOpen, "Read", "a project memory")],
  ["read_skill", (i) => step(BookOpen, "Read", clip(`the ${str(i.name)} skill`, 60), `the project's ${str(i.name)} skill`)],
  ["read_chat", () => step(MessagesSquare, "Read", "a chat")],
  ["search_chats", (i) => step(MessagesSquare, "Search", clip(`${whose(i)}chats`, 60), `for "${str(i.query)}" in ${whose(i)}chats`)],
  // An earlier version's team tools: list_chats, search_chats and read_chat read the team's chats now.
  ["list_team_tasks", () => step(Users, "List", "the team's sessions")], ["read_team_chat", () => step(Users, "Read", "a team chat")], ["search_team_chats", (i) => step(Users, "Look for", `team chats about ${clip(str(i.query))}`, `team chats about ${str(i.query)}`)],
  // A task's agents (an earlier version's names too: start_branch, list_branches, wait_for_branches, message_branch).
  ["start_agent start_branch", (i) => named(GitBranch, `Agent: ${str(i.title)}`)],
  // Look up reviewers with the magnifier. Run them with the same bot icon as on the board.
  ["list_reviewers", () => step(Search, "Check", "on the review bots")],
  ["set_reviewer_instructions", (i) => named(FilePen, `Saved instructions for ${str(i.reviewer)}`)],
  ["run_reviewers", (i) => step(BotIcon, "Run", Array.isArray(i.reviewers) && i.reviewers.length > 0 ? clip(listed(i.reviewers)) : "the review bots", Array.isArray(i.reviewers) && i.reviewers.length > 0 ? listed(i.reviewers) : "the review bots")],
  // A reviewer's verdict, with its magnifier (as its runs have it).
  ["finish_review", (i) => (str(i.verdict) === "pass" ? named(SearchCheck, `Passed: ${str(i.summary)}`) : named(SearchX, `Failed: ${str(i.summary)}`))],
  ["start_preview", preview],
  ["list_agents list_branches", () => step(GitBranch, "Check", "on the agents")],
  ["wait_for_agents wait_for_branches", () => step(Hourglass, "Wait for", "the agents")],
  ["message_agent message_branch", on(MessagesSquare, "Message", (i) => agentLabel(pick(i, "agent branch")), clip)],
  ["interrupt_agent stop_agent", on(X, "Stop", (i) => agentLabel(str(i.agent)), clip)],
  ["kill_agent", on(X, "Close", (i) => agentLabel(str(i.agent)), clip)],
  // A child's to its parent (an earlier version's message_manager too), and the recap its report opens with.
  ["message_parent message_manager", (i) => step(MessagesSquare, "Message", "parent agent", `its parent: ${str(i.message ?? i.needed)}`)],
  ["wrap_up", (i) => named(ListChecks, `Recap: ${str(i.recap)}`)],
  ["update_plan", () => step(ListTodo, "Update", "the plan")],
];
const tools = new Map(TOOLS.flatMap(([names, describe]) => names.split(" ").map((name) => [name, describe] as const)));

/**
 * A call's icon and line, as far as it's got: "Running npm", "Ran npm" ("Run npm" if it failed); from the table, else in the
 * agent's own words (`title`), else the tool's name. `whole`: all it asks to do ("Run npm test --watch"), for the user to allow.
 */
export function describeCall(part: Part, view: "short" | "whole" | "waiting" = "short", approval?: Approval): [LucideIcon, string] {
  const name = getToolName(part);
  // Approvals show the command the runner will receive, including any co-author trailer.
  const input = approval?.tool === name && ["bash", "run_in_terminal", "start_preview"].includes(name)
    ? { ...inputOf(part), command: approval.summary }
    : inputOf(part);
  const { icon, verb, what, full } = tools.get(name)?.(input) ?? named(Blocks, part.title || name);
  if (!verb) return [icon, view === "whole" ? full : what];
  if (view === "whole") return [icon, `${verb} ${full}`.trim()];
  const [doing, done] = VERBS[verb];
  const said = part.state === "output-available" ? done : verb;
  return [icon, `${running(part) && view !== "waiting" ? doing : said} ${what}`.trim()];
}

/** Skips and denials keep their tool's icon and open to the user's answer. */
export const failedCall = (part: Part) => part.state === "output-error" && !saidNo(part.errorText);

/** A checklist an agent keeps; one it got wrong shows as a failed call instead. */
export const isTodo = (part: Part) => tools.get(getToolName(part)) === plan && part.state !== "output-error";
export const planDone = (part: Part) => todosOf(inputOf(part)).every((t) => t.status === "completed");

export function showsToolCall(part: Part): boolean {
  // Don't show a partial checklist, even inline: the agent may still fail to write it.
  if (isTodo(part)) return part.state === "output-available" && todosOf(inputOf(part)).length > 0;
  return !QUIET_TOOLS.has(getToolName(part));
}

// An ask can reach the transcript before its request arrives. Other tools wait only while the user is asked to allow them.
export const PendingRequests = createContext<readonly UserRequest[]>([]);
const ASK_TOOLS = new Set(["ask_user_options", "ask_user", "ask_user_text", "wait_for_user", "ask_user_env_var", "request_env_var"]);
const needsInput = (part: Part, requests: readonly UserRequest[]) =>
  running(part) && (ASK_TOOLS.has(getToolName(part)) || requests.some((r) => r.id === part.toolCallId));

/** How long a run's line keeps its words, at least, before it says the next (the user's call, Dec 20: "every 1000ms"). */
const LINE_HOLD = 1000;
/** How long its words take to crossfade to the next, and its width to glide (slower than a name's: "too fast" at 200). */
const LINE_FADE = 400;

/** What a run's line shows (docs/design.md, Tool activity): its icon, as CallIcon draws it, and its words. */
type Line = { icon: LucideIcon; words: string; busy: boolean; waiting: boolean; failed: boolean };

/**
 * Tool calls in a row, as one quiet line (a single call, its own); opened, a line each. While its batch goes on (`live`, the
 * going reply's last run), the line says what the call running does, or Thinking between them; once it's done, Ran tools.
 * Its words change at most every LINE_HOLD, each crossfading over the last in LINE_FADE. One waiting for the user keeps
 * its line in the reply. Its question or approval appears separately (Asks).
 */
export function ToolGroup({ calls, opened = false, live = false }: { calls: Part[]; opened?: boolean | undefined; live?: boolean | undefined }) {
  const [open, setOpen] = useState(opened);
  // A single call's line may be a background agent's or command's (lineOf).
  const links = calls.length === 1 ? use(WorkLinks) : null;
  // Only live calls subscribe. Old replies stay untouched as new requests arrive.
  const requests = calls.some(running) ? use(PendingRequests) : [];
  const gallery: FileUIPart[] = [];
  const rows = calls.map((part) => {
    const start = gallery.length;
    if (part.state === "output-available" && isRecord(part.output)) gallery.push(...imagesOf(part.output));
    return { part, waiting: needsInput(part, requests), pictures: { gallery, start, count: gallery.length - start }, lines: callLines(part) };
  });
  const lines = addedUp(rows.map((row) => row.lines));
  // Held while its batch goes on; once it's done (or it's no live reply's), at once.
  const line = useHeld(lineOf(rows, links, live), LINE_HOLD, live);
  const first = rows.at(0);
  if (calls.length <= 1) return first && <ToolCall {...first} line={line} />;
  return (
    <Collapsible.Root className={clsx("tool-group", (gallery.length > 0 || lines) && "with-aside")} open={open} onOpenChange={setOpen}>
      <Collapsible.Trigger className="tool-group-head">
        <HeldLine line={line} className="tool-group-title" />
        {chevron}
      </Collapsible.Trigger>
      <ToolImages gallery={gallery} start={0} count={gallery.length} lines={lines} />
      {/* Closed, no body, rather than Radix's hidden one: a long chat has hundreds of groups. */}
      {open && <Collapsible.Content className="tool-group-body">{rows.map((row) => <ToolCall key={row.part.toolCallId} {...row} />)}</Collapsible.Content>}
    </Collapsible.Root>
  );
}

/**
 * What a run's line says now (the user's call, Dec 20: "just show tool running... and thinking messages"). A single call
 * drawing its own line (a background agent's or command's, a report, a plan), or waiting for the user: its own words. More
 * waiting, so. Else the latest working, as it goes (one whose input's all in, if any is); with none, while its batch goes on
 * (`live`: the going reply's last run), Thinking; once it's done, a single call's own line, more Ran tools.
 */
function lineOf(rows: CallRow[], links: WorkLinksValue | null, live: boolean): Line {
  const [only] = rows;
  const single = only && rows.length === 1 ? only : undefined;
  const work = single && links?.itemOf(single.part.toolCallId);
  if (single && drawsOwn(single, work)) return callLine(single, work);
  if (rows.some((row) => row.waiting)) return { icon: MessageCircleQuestion, words: "Waiting for you", busy: false, waiting: true, failed: false };
  const latest = [...rows].reverse();
  const working = latest.find((row) => row.part.state === "input-available") ?? latest.find((row) => running(row.part));
  // Each with its own icon, never a spinner (the user's call, Dec 20: "just show the icon of the thing").
  const [icon, words]: [LucideIcon, string] = working ? describeCall(working.part) : [Lightbulb, "Thinking"];
  if (working || live) return { icon, words, busy: false, waiting: false, failed: false };
  return single ? callLine(single) : { icon: Wrench, words: "Ran tools", busy: false, waiting: false, failed: false };
}

/** A single call drawing its own line (ToolCall: a background agent's or command's, a report, a plan), or waiting for the user. */
const drawsOwn = (row: CallRow, work?: WorkItem) => !!(work || row.waiting || reportOf(row.part) || isTodo(row.part));

/**
 * A call's own line. A background agent's or command's, or a report, draws its own (ToolCall): only their words count, for
 * the run's line to crossfade from as a second call joins.
 */
function callLine({ part, waiting }: CallRow, work?: WorkItem): Line {
  const [icon, words] = describeCall(part, waiting ? "waiting" : "short");
  const said = work ? workTitle(part, work) : reportOf(part)?.title ?? words;
  return { icon, words: said, busy: running(part) && !waiting, waiting, failed: failedCall(part) };
}

/** A line as useHeld holds it: its icon, and its words, crossfading as they change. */
function HeldLine({ line: { now, before: was, at, faded }, className }: { line: Held<Line>; className: string }) {
  return [
    <LineIcon key={`icon-${at}`} now={now} was={was?.icon === now.icon ? null : was} at={at} />,
    <WordsIn key={`words-${at}`} words={now.words} before={was && was.words !== now.words ? was.words : null} at={at} fade={LINE_FADE} className={className} onFaded={faded} />,
  ];
}

/** A held line's icon: where it changed, the old fading out over the new as their words do (WordsIn). */
function LineIcon({ now, was, at }: { now: Line; was: Line | null; at: number }) {
  const [time] = useState<CSSProperties>(() => ({ "--name-fade": `${LINE_FADE}ms`, "--since": `${Math.round(at - performance.now())}ms` }));
  // The old after the new: laid over it, out of the line's flow, it's never taken for the line's icon.
  return [
    <CallIcon key="now" icon={now.icon} failed={now.failed} busy={now.busy} waiting={now.waiting} className={clsx(was && "icon-in")} style={was ? time : undefined} />,
    was && <CallIcon key="was" icon={was.icon} failed={was.failed} busy={was.busy} waiting={was.waiting} className="icon-out" style={time} />,
  ];
}

/** A line that never changes as it's shown: a call's in an opened run. */
const still = (now: Line): Held<Line> => ({ now, before: null, at: 0, faded: () => {} });

/** A call's input, as it's to be given: a plugin's tool shows it to be allowed (Asks). */
export const inputText = (part: Part) => JSON.stringify(part.input ?? {}, null, 2);

/** Its right-click menu: its input to copy, and what came back, or its error. */
export function menuOf(part: Part): MenuEntry[] {
  const copy = (label: string, text: string): MenuEntry => ({ label, run: () => void navigator.clipboard.writeText(text) });
  const input = copy("Copy input", inputText(part));
  if (part.state === "output-available") return [input, copy("Copy output", outputText(part.output))];
  return part.state === "output-error" ? [input, copy("Copy error", part.errorText)] : [input];
}

/**
 * The chat's background agents and commands, by the call that started each, and opening one's tab in the side column
 * (docs/design.md, A run): its line opens it (ThreadView's, for its chat).
 */
type WorkLinksValue = { itemOf: (toolCallId: string) => WorkItem | undefined; open: (id: string) => void };
export const WorkLinks = createContext<WorkLinksValue | null>(null);

/**
 * A quiet line saying what the call does, which opens only to what came back that reads as itself, or its error; its input
 * and output are copied from its right-click menu. A background agent's or command's opens its tab in the side column (an
 * arrow where a chevron is), turning while it works. A run's single call has its run's line, held (`line`: ToolGroup).
 */
type CallRow = { part: Part; pictures: Pictures; lines: Lines | null; waiting: boolean };

function ToolCall({ line, ...row }: CallRow & { line?: Held<Line> | undefined }) {
  const links = useContext(WorkLinks);
  const { part } = row;
  const report = reportOf(part);
  if (report || isTodo(part)) return <MenuOn entries={() => menuOf(part)}><div className="tool-call">{report ? <AgentReport line={report.title} body={report.body} /> : <TodoList part={part} />}</div></MenuOn>;
  const work = links?.itemOf(part.toolCallId);
  return work && links ? <WorkLine part={part} work={work} onOpen={() => links.open(work.id)} /> : <CallLine {...row} line={line} />;
}

/** A finished agent's report: its line, and what it said. */
const reportOf = (part: Part) => (part.type === "tool-agent_report" && part.state === "output-available" && isRecord(part.output) ? { title: str(inputOf(part).title), body: str(part.output.report) } : null);

/** A failed call keeps its usual text and replaces its icon with a warning. */
export function CallIcon({ icon: Icon, failed, busy, waiting = false, className, style }: { icon: LucideIcon; failed: boolean; busy: boolean; waiting?: boolean; className?: string | undefined; style?: CSSProperties | undefined }) {
  if (failed) return <TriangleAlert size={13} className={clsx("tool-call-warning", className)} style={style} role="img" aria-label="Tool failed" />;
  if (busy && !waiting) return <LoaderCircle size={13} className={clsx("spin", className)} style={style} />;
  return <Icon size={13} className={clsx(waiting && "tool-waiting", className)} style={style} />;
}

/** A call's line, as ToolCall says. */
function CallLine({ part, pictures, lines, waiting, line }: CallRow & { line?: Held<Line> | undefined }) {
  const failed = failedCall(part);
  const no = part.state === "output-error" && saidNo(part.errorText);
  const body = part.state === "output-error" ? <p className={no ? "tool-call-note" : "tool-call-error"}>{no || part.errorText}</p> : part.state === "output-available" && shownOutput(part.output);
  const head = (
    <>
      <HeldLine line={line ?? still(callLine({ part, pictures, lines, waiting }))} className="tool-call-title" />
      {body && chevron}
    </>
  );
  return (
    <MenuOn entries={() => menuOf(part)}>
      <Collapsible.Root className={clsx("tool-call", failed && "failed", (pictures.count > 0 || lines) && "with-aside")}>
        {body ? <Collapsible.Trigger className="tool-call-head">{head}</Collapsible.Trigger> : <div className="tool-call-head">{head}</div>}
        <ToolImages {...pictures} lines={lines} />
        {body && <Collapsible.Content className="tool-call-body">{body}</Collapsible.Content>}
      </Collapsible.Root>
    </MenuOn>
  );
}

/** A one-line command preview for the conversation and the Background tab. */
export const commandPreview = (command: string) => command.replace(/\s+/g, " ").trim();

/** Whether a background agent or command is still at it, its call answered or not. */
const workGoing = (part: Part, work: WorkItem) => running(part) || work.endedAt === null;
/** A background command's words: Running command, Ran command once it's ended; an agent's, its call's. */
const workTitle = (part: Part, work: WorkItem) => (work.kind === "command" ? `${workGoing(part, work) ? "Running" : "Ran"} command` : describeCall(part)[1]);

/**
 * A background agent's or command's line: as any call's, but it opens its tab (A run), and turns while it works; a command's
 * says Running command (Ran command, once it's ended), then a short preview of it.
 */
function WorkLine({ part, work, onOpen }: { part: Part; work: WorkItem; onOpen: () => void }) {
  const [Icon] = describeCall(part);
  const failed = failedCall(part);
  const command = work.kind === "command";
  return (
    <MenuOn entries={() => menuOf(part)}>
      <div className={clsx("tool-call", failed && "failed")} data-work={work.id}>
        <button type="button" className="tool-call-head tool-call-opens" onClick={onOpen}>
          <CallIcon icon={Icon} failed={failed} busy={workGoing(part, work)} />
          <span className="tool-call-title">{workTitle(part, work)}</span>
          {command && <code className="tool-call-preview">{commandPreview(work.title)}</code>}
          <ArrowUpRight size={12} className="tool-call-chevron" />
        </button>
      </div>
    </MenuOn>
  );
}

/** A background agent's tool call to allow, which is in no reply shown: its tool's icon, and what it wants, in words (Asks). */
export function backgroundCall(request: Approval): { icon: LucideIcon; about: string } {
  const { icon, verb } = tools.get(request.tool)?.({}) ?? named(Blocks, "");
  if (request.reviewer) return { icon, about: `Review bot · ${request.reviewer}` };
  return { icon, about: request.always ? "A background agent wants to use this:" : `A background agent wants to ${verb?.toLowerCase() ?? request.tool}:` };
}

/** A checklist an agent keeps: a line saying how far it's got, which opens to its steps. */
export const TodoList = ({ part, open = false, waiting = false }: { part: Part; open?: boolean; waiting?: boolean }) => (
  <Fold className="todo" icon={ListTodo} title={plan(inputOf(part)).what} open={open}><PlanSteps part={part} waiting={waiting} /></Fold>
);

const STEP_ICONS: Partial<Record<string, [LucideIcon, string?]>> = { completed: [CircleCheck], in_progress: [LoaderCircle, "spin"], cancelled: [CircleX] };

export function PlanSteps({ part, waiting }: { part: Part; waiting: boolean }) {
  return (
    <ul className="todo-list">
      {todosOf(inputOf(part)).map((todo, i) => {
        const [Icon, spin] = STEP_ICONS[todo.status] ?? [Circle];
        const paused = waiting && todo.status === "in_progress";
        return (
          <li key={i} className={clsx("todo-step", todo.status)}>
            {paused ? <ActivityDot activity="asking" /> : <Icon size={14} className={clsx(spin)} />}
            <span>{todo.content}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Its text where it has one, else all of it. */
export function outputText(output: unknown): string {
  const o = isRecord(output) ? output : {};
  return [output, o.output, o.content, o.screen, o.report, o.matches, o.transcript].find(isString) ?? JSON.stringify(output, null, 2);
}

const isLink = (value: unknown): value is { url: string; title?: unknown } => isRecord(value) && isString(value.url);

/** What's said after a command's output: it timed out, or the code it exited with, where that isn't 0. */
function exitNote(exitCode: unknown, timedOut: unknown): string | null {
  if (timedOut === true) return "Timed out";
  return typeof exitCode === "number" && exitCode !== 0 ? `Exit code ${exitCode}` : null;
}

/** A command's output as it printed it, its exit code after it where that isn't 0 (timed out, said so); nothing to show, null. */
function commandOutput(printed: string, exitCode: unknown, timedOut: unknown): ReactElement | null {
  const note = exitNote(exitCode, timedOut);
  if (!printed.trim() && !note) return null;
  return (
    <>
      {printed.trim() && <pre className="tool-call-output">{printed.trimEnd()}</pre>}
      {note && <p className="tool-call-note">{note}</p>}
    </>
  );
}

/** What opens under the line. Images and screenshots open from their thumbnails alone. */
function shownOutput(output: unknown): ReactElement | null {
  if (!isRecord(output)) return null;
  return wordsOutput(output) ?? mediaOutput(output);
}

/** A command's output, or a background agent's report: words, as it gave them. */
function wordsOutput(output: Input): ReactElement | null {
  if (isString(output.output) && "exitCode" in output) return commandOutput(output.output, output.exitCode, output.timedOut);
  const body = isString(output.report) ? reportBody(output.report) : "";
  return body.trim() ? <div className="tool-call-report"><Markdown text={body} /></div> : null;
}

/** A file other than an image, a search's links, answers. */
function mediaOutput(output: Input): ReactElement | null {
  const { data, mediaType, sources, answers } = output;
  if (isString(data) && isString(mediaType) && !mediaType.startsWith("image/")) {
    return <p className="tool-call-note">{`${str(output.path ?? output.url)} (${mediaType})`}</p>;
  }
  const links = [output, sources].find((value): value is unknown[] => Array.isArray(value)) ?? [];
  if (links.length > 0 && links.every(isLink)) {
    return <ul className="tool-call-links">{links.map((r, i) => <li key={i}><a className="link" href={r.url} target="_blank" rel="noreferrer">{str(r.title) || r.url}</a></li>)}</ul>;
  }
  if (isRecord(answers)) {
    return <dl className="tool-call-answers">{Object.entries(answers).map(([question, answer]) => <div key={question}><dt>{question}</dt><dd>{str(answer)}</dd></div>)}</dl>;
  }
  return null;
}
