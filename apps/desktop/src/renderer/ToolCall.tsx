import { getToolName, type DynamicToolUIPart, type FileUIPart, type ToolUIPart } from "ai";
import clsx from "clsx";
import { Archive, Blocks, BookOpen, Camera, FileDiff, FilePen, FileText, GitBranch, Globe, Hourglass, KeyRound, ListTodo } from "lucide-react";
import { Sparkles, MessageCircleQuestion, MessagesSquare, MousePointerClick, ScrollText, Search, SearchCheck, SearchX, Shapes, SquareTerminal, Timer, TriangleAlert, Type, AppWindow, ArrowDownUp, ArrowUpRight, Braces, Keyboard, ListChecks, MousePointer2, Move, Network, Upload, Users, X, type LucideIcon } from "lucide-react";
import { Collapsible } from "radix-ui";
import { createContext, use, useContext, type ReactNode } from "react";
import { askedOf } from "../shared/messages";
import { reportedAs } from "../shared/reports";
import { saidNo } from "../shared/saidNo";
import type { Approval, RequestAnswer, UserRequest, WorkItem } from "../shared/types";
import { AgentLine, AgentReport, Compacted, Fold, SentToAgent } from "./AppLines";
import { useOpenFile } from "./fileLinks";
import { useOpenChange } from "./TurnEdits";
import { pluginCall, pluginProvider, proposalLabel } from "./plugins/toolName";
import { isProposal, proposalLine } from "./proposalLines";
import { MenuOn, type MenuEntry } from "./RightClickMenu";
import { arrived, runWords, type Said } from "./runWords";
import { BotIcon } from "./stateIcons";
import { PlanSteps, type PlanState } from "./PlanSteps";
import { asideOf, imagesOf, RunBody, ToolImages, ToolLines, viewPictures, type Pictures } from "./ToolImages";
import { addedUp, callLines, type Lines } from "./toolLines";
import { isRecord, isString, outputText, shownOutput, str } from "./ToolOutput";
import { Caret } from "./ui/Caret";
import { VoidBraille } from "./ui/VoidBraille";
import { ActivityAtEnd, useRunOpen } from "./activity";
import "./ToolCall.css";

export type Part = ToolUIPart | DynamicToolUIPart;
type CompactionRow = { type: "compacted"; toolCallId: string; data: unknown };
export type GroupItem = Part | CompactionRow;
type Input = Record<string, unknown>;
export type OnAnswer = (id: string, answer: RequestAnswer) => void;

export { isRecord, outputText };
export const inputOf = (part: Part): Input => (isRecord(part.input) ? part.input : {});
export const running = (part: GroupItem) => part.type !== "compacted" && (part.state === "input-streaming" || part.state === "input-available");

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

/** A variable set from what a command prints (`D=$(mktemp -d)`), its command's words and all: it only sets up, whatever's in it. */
const FROM_OUTPUT = /(?<![\w$])[A-Za-z_]\w*="?\$\([^()]*\)"?/g;

/** "npm" for `cd app && FOO=1 npm test`. */
function programOf(command: string): string {
  for (const step of command.replace(FROM_OUTPUT, "").split(/&&|\|\||[;|&\n]/)) {
    const word = step.trim().split(/\s+/).map((w) => w.replace(/^[("']+|[)"']+$/g, "")).find((w) => w && !LEADING.has(w) && !/^[A-Za-z_]\w*=/.test(w));
    if (word && !SETUP.has(word)) return short(baseName(word));
  }
  // A setup command on its own still gets only the first word, never its arguments or assigned value.
  return short(command.trim().split(/[\s=]/, 1)[0] ?? "");
}

/**
 * Each verb a call's line starts with, asked for: under way, and done. A file's changed in it, Modify, never Edit (the user's call,
 * Dec 23: "where Edited is used as an action word you should say Modified").
 */
const VERBS = {
  Run: ["Running", "Ran"], Start: ["Starting", "Started"], Read: ["Reading", "Read"], Write: ["Writing", "Wrote"], Modify: ["Modifying", "Modified"],
  Delete: ["Deleting", "Deleted"], "Search for": ["Searching for", "Searched for"], "Search the web": ["Searching the web", "Searched the web"],
  Search: ["Searching", "Searched"], "Scrape for": ["Scraping for", "Scraped for"],
  "Look for": ["Looking for", "Looked for"], List: ["Listing", "Listed"], Open: ["Opening", "Opened"], "Go to": ["Going to", "Went to"],
  Click: ["Clicking", "Clicked"], "Type into": ["Typing into", "Typed into"], Take: ["Taking", "Took"], Check: ["Checking", "Checked"],
  Stop: ["Stopping", "Stopped"], "Wait for": ["Waiting for", "Waited for"], Message: ["Messaging", "Messaged"], Update: ["Updating", "Updated"],
  "Hover over": ["Hovering over", "Hovered over"], Drag: ["Dragging", "Dragged"], Scroll: ["Scrolling", "Scrolled"], Press: ["Pressing", "Pressed"],
  Type: ["Typing", "Typed"], Set: ["Setting", "Set"], Upload: ["Uploading", "Uploaded"], Close: ["Closing", "Closed"], Use: ["Using", "Used"],
  Archive: ["Archiving", "Archived"],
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
const edit = on(FilePen, "Modify", file, baseName);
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
/**
 * A plan's version in the reply that wrote it, what was done first (the user's call, Dec 23: "is there a better way to say
 * this?" of "Plan · 4 of 7 done"): Made a plan, while none of its steps is done (a first one, or one begun again); then
 * Updated the plan. How far it's got is in its steps, opened.
 */
const plan: Describe = (i) => {
  const todos = todosOf(i);
  if (!todos.length) return step(ListTodo, "Update", "the plan");
  // Whole lines, so the plan's line (TodoList, which shows `what`) starts with what was done, never "the plan" alone.
  return named(ListTodo, todos.some((t) => t.status === "completed") ? "Updated the plan" : "Made a plan");
};
/** A question's line, whichever tool asked it: what it asked (the first of several). */
const questions: Describe = (i) => {
  const all = Array.isArray(i.questions) ? i.questions.filter(isRecord) : [];
  const first = str(all.at(0)?.question) || askedOf(i) || "Asked you something";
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
/** A PR bot's look at its pull request's changes, or an earlier version's at its commit's (the Changes tab's icon): some files', or all of them. */
const changesOf = (of: string): Describe => (i) => {
  const paths = Array.isArray(i.paths) ? i.paths.map(str).filter(Boolean) : [];
  return paths.length === 0 ? step(FileDiff, "Read", `the ${of}'s changes`) : step(FileDiff, "Read", `the changes to ${clip(paths.map(baseName).join(", "))}`, `the changes to ${paths.join(", ")}`);
};
/** Codex's gives a patch; Cursor's, the file. */
const patch: Describe = (i) => {
  const files = [...str(i.input).matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => str(m[1]));
  return files.length ? step(FilePen, "Modify", clip(files.map(baseName).join(", ")), files.join(", ")) : edit(i);
};

/** What each tool's calls do: the app's, and Claude Code's, Codex's, OpenCode's and Cursor's (and earlier versions' names). */
const TOOLS: [string, Describe][] = [
  ["bash Bash exec_command shell shell_command run_terminal_cmd run_terminal_command_v2", run("Run")],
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
  ["commit_diff", changesOf("commit")], ["pr_diff", changesOf("pull request")],
  ["WebFetch webfetch web_fetch", on(Globe, "Read", field("url"), site)],
  ["WebSearch", (i) => webSearch(str(i.query))],
  // The provider's search: OpenAI's names no query.
  ["web_search", (i) => webSearch(pick(i, "searchTerm search_term") || pattern(i))],
  ["start_background_agent agent Task Agent spawn_agent task task_v2", (i) => named(Sparkles, `Background agent: ${pick(i, "title description task_name")}`)],
  ["background_agent_report", (i) => {
    const { name, ended } = reportedAs(str(i.title));
    return named(Sparkles, `${clip(name, 60 - ended.length - 1)} ${ended}`);
  }],
  // An earlier version's follow-up to a background agent (send_message's now).
  ["message_background_agent", (i) => step(Sparkles, "Message", "a background agent", `a background agent: ${str(i.message)}`)],
  ["todo_write TodoWrite todowrite", plan],
  ["ask_user_options ask_user ask_user_text wait_for_user", questions],
  ["ask_user_env_var request_env_var", (i) => named(KeyRound, `Asked for ${str(i.name)}`)],
  ["use_plugin", (i) => {
    const provider = pluginProvider(str(i.name));
    // Its tools looked up, or what one takes: none of them run.
    if (!str(i.tool) || !i.input) return step(Blocks, "Read", clip(`${provider}'s tools`), `${provider}'s tools`);
    return step(Blocks, "Use", clip(provider), `${provider}: ${str(i.tool)}`);
  }],
  ["show_widget", () => named(Shapes, "Visual")],
  // Its background commands and agents (an earlier version's names too: task_output, task_stop).
  ["check_background task_output", (i) => step(Timer, "Check", "terminal", str(i.id))],
  ["stop_background task_stop", on(Timer, "Stop", field("id"), short)],
  // Finished as it was asked; still going, it's a line of the Background tab's (WorkLine).
  ["watch_checks", () => step(ListChecks, "Read", "the checks")],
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
  ["list_memories", (i) => (str(i.query) ? step(BookOpen, "Look for", `project memories about ${clip(str(i.query))}`, `project memories about ${str(i.query)}`) : step(BookOpen, "Read", "project memories"))],
  // An earlier version's, one at a time.
  ["read_memory", () => step(BookOpen, "Read", "a project memory")],
  ["create_memory", (i) => step(BookOpen, "Write", `a project memory: ${clip(str(i.name))}`, `a project memory: ${str(i.name)}`)],
  ["update_memory", () => step(BookOpen, "Update", "a project memory")],
  ["delete_memory", () => step(BookOpen, "Delete", "a project memory")],
  ["read_skill", (i) => step(BookOpen, "Read", clip(`the ${str(i.name)} skill`, 60), `the project's ${str(i.name)} skill`)],
  ["read_chat", () => step(MessagesSquare, "Read", "a chat")],
  ["search_chats", (i) => step(MessagesSquare, "Search", clip(`${whose(i)}chats`, 60), `for "${str(i.query)}" in ${whose(i)}chats`)],
  // An earlier version's team tools: list_chats, search_chats and read_chat read the team's chats now.
  ["list_team_tasks", () => step(Users, "List", "the team's sessions")], ["read_team_chat", () => step(Users, "Read", "a team chat")], ["search_team_chats", (i) => step(Users, "Look for", `team chats about ${clip(str(i.query))}`, `team chats about ${str(i.query)}`)],
  // An earlier version's session under its own (start_session's now), and a task's agents (names of theirs too: start_branch, list_branches, wait_for_branches, message_branch).
  ["start_agent start_branch", (i) => named(GitBranch, `Agent: ${str(i.title)}`)],
  // The project's PR bots: looked up (an earlier version's, run and written by the agent).
  // An earlier version's: a change to one, or a new one.
  ["propose_pr_bot_edit", (i) => named(FilePen, str(i.bot) ? `Proposed a change to ${str(i.bot)}` : `Proposed the PR bot ${str(i.name)}`)],
  ["list_pr_bots list_reviewers", () => step(Search, "Check", "on the PR bots")],
  ["set_reviewer_instructions", (i) => named(FilePen, `Saved instructions for ${str(i.reviewer)}`)],
  ["run_reviewers", (i) => step(BotIcon, "Run", Array.isArray(i.reviewers) && i.reviewers.length > 0 ? clip(listed(i.reviewers)) : "the PR bots", Array.isArray(i.reviewers) && i.reviewers.length > 0 ? listed(i.reviewers) : "the PR bots")],
  // A PR bot's: what it learns, and its verdict, with its magnifier (as its runs have it).
  ["save_learning", (i) => step(BookOpen, "Write", "a learning", `a learning: ${str(i.learning)}`)], ["delete_learning", () => step(BookOpen, "Delete", "a learning")],
  ["finish_review", (i) => (str(i.verdict) === "pass" ? named(SearchCheck, `Passed: ${str(i.summary)}`) : named(SearchX, `Failed: ${str(i.summary)}`))],
  // Archiving itself; an earlier version's bots.
  ["archive_self", () => step(Archive, "Archive", "this session")],
  ["set_bot_instructions", (i) => step(FilePen, "Write", `${str(i.bot)}’s instructions`)],
  ["start_preview", preview],
  ["list_agents list_branches", () => step(GitBranch, "Check", "on the agents")],
  ["wait_for_agents wait_for_branches", () => step(Hourglass, "Wait for", "the agents")],
  ["send_message message_agent message_branch", on(MessagesSquare, "Message", (i) => agentLabel(pick(i, "agent to branch")), clip)],
  ["interrupt_agent stop_agent", on(X, "Stop", (i) => agentLabel(str(i.agent)), clip)],
  ["kill_agent", on(X, "Close", (i) => agentLabel(str(i.agent)), clip)],
  // A child's to its parent (an earlier version's message_manager too), and the recap its report opens with.
  ["message_parent message_manager", (i) => step(MessagesSquare, "Message", "parent agent", `its parent: ${str(i.message ?? i.needed)}`)],
  ["wrap_up", (i) => named(ListChecks, `Recap: ${str(i.recap)}`)],
  ["update_plan", () => step(ListTodo, "Update", "the plan")],
];
const tools = new Map(TOOLS.flatMap(([names, describe]) => names.split(" ").map((name) => [name, describe] as const)));

/** How a call's words are asked for (describeCall). */
type View = "short" | "whole" | "waiting" | "doing";

/** What check_message found, on its line. */
const MESSAGE_IS: Partial<Record<string, string>> = { requested: "still waiting", sent: "sent", declined: "declined", revoked: "revoked" };

function otherCall(name: string, part: Part, view: View): Step {
  const result = part.state === "output-available" && isRecord(part.output) ? part.output : {};
  if (isProposal(name)) return named(...proposalLine(name, inputOf(part), result, { waiting: view === "waiting", failed: part.state === "output-error" }));
  // What it found, once it's found: never in the activity line, which says what it does ("Checking on a message").
  if (name === "check_message") return step(MessagesSquare, "Check", ["on a message", view !== "doing" && MESSAGE_IS[str(result.status)]].filter(Boolean).join(": "));
  const requested = str(inputOf(part).name);
  if (name === "connect_plugin" || name === "propose_plugin") return running(part) && view !== "waiting" ? step(Blocks, "Check", `for ${clip(pluginProvider(requested))}`) : named(Blocks, proposalLabel(requested, result));
  const plugin = pluginCall(name, part.title);
  if (!plugin) return named(Blocks, part.title || name);
  return view === "whole" ? named(Blocks, plugin.action) : step(Blocks, "Use", clip(plugin.provider));
}

/** The file a call reads, writes or edits, as its input names it; "" for any other (a patch's several, a deletion, a search). */
function fileOf(part: Part): string {
  const verb = stepOf(part, "whole").verb;
  return verb === "Read" || verb === "Write" || verb === "Modify" ? file(inputOf(part)) : "";
}

/**
 * What an approval shows in its call's input's place, as main gives it: the command the runner will receive (any co-author
 * trailer too), and the files uploaded, as they are on disk (each link followed).
 */
const ASKED: Partial<Record<string, (summary: string) => Input>> = {
  bash: (command) => ({ command }), run_in_terminal: (command) => ({ command }), start_preview: (command) => ({ command }),
  browser_upload: (files) => ({ files: [files] }),
};

/** A call's step: from the table, else in the agent's own words (`title`), else the tool's name. */
function stepOf(part: Part, view: View, approval?: Approval): Step {
  const name = getToolName(part);
  const asked = approval?.tool === name ? ASKED[name]?.(approval.summary) : undefined;
  return tools.get(name)?.({ ...inputOf(part), ...asked }) ?? otherCall(name, part, view);
}

/**
 * A call's icon and line, as far as it's got: "Running npm", "Ran npm" ("Run npm" if it failed); from the table, else in the
 * agent's own words (`title`), else the tool's name. `whole`: all it asks to do ("Run npm test --watch"), for the user to allow.
 * `doing`: what it does as it's under way ("Running npm"), whether it still is or not (a reply's activity line, ActivityLine).
 */
export function describeCall(part: Part, view: View = "short", approval?: Approval): [LucideIcon, string] {
  const { icon, verb, what, full } = stepOf(part, view, approval);
  if (!verb) return [icon, view === "whole" ? full : what];
  if (view === "whole") return [icon, `${verb} ${full}`.trim()];
  const [doing, done] = VERBS[verb];
  const said = part.state === "output-available" ? done : verb;
  return [icon, `${view === "doing" || (running(part) && view !== "waiting") ? doing : said} ${what}`.trim()];
}

/** Skips and denials keep their tool's icon and open to the user's answer. */
export const failedCall = (part: Part) => part.state === "output-error" && !saidNo(part.errorText);

/** A checklist an agent keeps; one it got wrong shows as a failed call instead. */
export const isTodo = (part: Part) => tools.get(getToolName(part)) === plan && part.state !== "output-error";
/** Nothing left in it: every step done, or cancelled. */
export const planDone = (part: Part) => todosOf(inputOf(part)).every((t) => t.status === "completed" || t.status === "cancelled");

export function showsToolCall(part: Part): boolean {
  // Don't show a partial checklist, even inline: the agent may still fail to write it.
  if (isTodo(part)) return part.state === "output-available" && todosOf(inputOf(part)).length > 0;
  return getToolName(part) !== "set_task_status";
}

// An ask can reach the transcript before its request arrives. Other tools wait only while the user is asked to allow them.
export const PendingRequests = createContext<readonly UserRequest[]>([]);
/**
 * What a quit left the chat asking that's answered, by its call, its reply to go on once the rest is (main/keptAsks.ts): an
 * allowed call, a key, a message, which run as it does. Its line waits with the rest, never reads as running or sending.
 */
export const AnsweredAsks = createContext<ReadonlyMap<string, UserRequest>>(new Map());
const NONE_ANSWERED: ReadonlyMap<string, UserRequest> = new Map();
// connect_plugin checks the registry first and may never ask. Wait only once its card arrives.
const ASK_TOOLS = new Set(["ask_user_options", "ask_user", "ask_user_text", "wait_for_user", "ask_user_env_var", "request_env_var"]);
const needsInput = (part: Part, requests: readonly UserRequest[], answered: ReadonlyMap<string, UserRequest>) =>
  running(part) && (ASK_TOOLS.has(getToolName(part)) || requests.some((r) => r.id === part.toolCallId) || answered.has(part.toolCallId));

/** A line in an opened run: a call's, or a compaction's. */
export const groupLine = (row: CallRow | CompactionRow) => ("part" in row ? <ToolCall key={row.part.toolCallId} {...row} /> : <Compacted key={row.toolCallId} data={row.data} />);

/** A run's rows, and what's beside its line: its pictures, and the lines its calls changed; waiting for the user, or busy. */
export function useRows(calls: GroupItem[]) {
  // Only live calls subscribe. Old replies stay untouched as new requests arrive.
  const active = calls.some(running);
  const requests = active ? use(PendingRequests) : [];
  const answered = active ? use(AnsweredAsks) : NONE_ANSWERED;
  const gallery: FileUIPart[] = [];
  const rows = calls.map((part) => {
    if (part.type === "compacted") return { ...part, waiting: false, lines: null };
    const start = gallery.length;
    if (part.state === "output-available" && isRecord(part.output)) gallery.push(...imagesOf(part.output));
    return { part, waiting: needsInput(part, requests, answered), pictures: { gallery, start, count: gallery.length - start }, lines: callLines(part) };
  });
  const waiting = rows.some((row) => row.waiting);
  return { rows, gallery, lines: addedUp(rows.map((row) => row.lines)), waiting, busy: !waiting && active };
}

/**
 * What a finished run's calls did, for its line (runWords): each done but what arrived (reports, compactions); its plan as its
 * own line says it (Made a plan, Updated the plan), never left out of its words.
 */
const doneOf = (calls: GroupItem[]): Said[] => calls.flatMap((part) => {
  if (part.type === "compacted" || arrived(part) || part.state !== "output-available") return [];
  const todo = isTodo(part);
  return [{ ...stepOf(part, "short"), name: getToolName(part), words: todo ? plan(inputOf(part)).what : describeCall(part)[1], plan: todo }];
});

/**
 * A run of calls in a reply, as one line, what they did ("Modified ToolCall.css, ran 2 commands"); opened, a line each. Done,
 * a single call shows its own line. `id`: its first's.
 */
export function ToolGroup({ id, calls }: { id: string; calls: GroupItem[] }) {
  const [open, setOpen] = useRunOpen(id);
  const { rows, gallery, lines, waiting, busy } = useRows(calls);
  if (calls.length <= 1 && !busy) return rows[0] && groupLine(rows[0]);
  const words = busy ? "Running tools" : runWords(doneOf(calls))[1];
  return (
    <Collapsible.Root className={clsx("tool-group", asideOf(open, gallery))} open={open} onOpenChange={setOpen}>
      <Collapsible.Trigger className="tool-group-head">
        <span className="tool-group-title">{waiting ? "Waiting for you" : words}</span>
        <CallState failed={false} busy={busy} waiting={waiting} />
        <ToolLines lines={lines} />
        <Caret />
      </Collapsible.Trigger>
      <RunBody open={open} gallery={gallery}>{() => rows.map(groupLine)}</RunBody>
    </Collapsible.Root>
  );
}

/** A call's input, as it's to be given: a plugin's tool shows it to be allowed (Asks). */
export const inputText = (part: Part) => JSON.stringify(part.input ?? {}, null, 2);

/** What a call to allow would save, to read first, where it's words: a bot's instructions, which it follows on its own from then on. */
export const wordsToAllow = (part: Part): string | undefined => (getToolName(part) === "set_bot_instructions" ? str(inputOf(part).instructions) || undefined : undefined);

/** Its right-click menu: its input to copy (I), and what came back (O), or its error (E): a menu's fixed entries each have a key (Menu). */
export function menuOf(part: Part): MenuEntry[] {
  const copy = (label: string, key: string, text: string): MenuEntry => ({ label, key, run: () => void navigator.clipboard.writeText(text) });
  const input = copy("Copy input", "i", inputText(part));
  if (part.state === "output-available") return [input, copy("Copy output", "o", outputText(part.output))];
  return part.state === "output-error" ? [input, copy("Copy error", "e", part.errorText)] : [input];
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
 * arrow where a chevron is).
 */
type CallRow = { part: Part; pictures: Pictures; lines: Lines | null; waiting: boolean };

function ToolCall(row: CallRow) {
  const links = useContext(WorkLinks);
  const { part } = row;
  if (getToolName(part) === "message_background_agent") return <SentToAgent part={part} parent={false} background />;
  if (part.type === "tool-background_message") {
    const { id, name, text } = inputOf(part);
    return <div className="tool-call tool-call-report"><AgentLine id={str(id)} name={str(name)} text={str(text)} /></div>;
  }
  const report = reportOf(part);
  if (report || isTodo(part)) return <MenuOn entries={() => menuOf(part)}><div className={clsx("tool-call", report && "tool-call-report")}>{report ? <AgentReport line={report.title} body={report.body} /> : <TodoList part={part} />}</div></MenuOn>;
  const work = links?.itemOf(part.toolCallId);
  return work && links ? <WorkLine part={part} work={work} onOpen={() => links.open(work.id)} /> : <CallLine {...row} />;
}

/** A finished agent's report: its line, and what it said. */
function reportOf(part: Part) {
  if (part.type !== "tool-agent_report" && part.type !== "tool-background_agent_report") return null;
  return part.state === "output-available" && isRecord(part.output) ? { title: str(inputOf(part).title), body: str(part.output.report) } : null;
}

/**
 * How a call is, after its words, never an icon before them (the user's call, Dec 22: "Remove the icon to the left of Edited...
 * etc those colapsible lines"): failed, a warning; going, the braille spinner, unless the reply's activity line says so
 * (ActivityAtEnd), which alone has it; else nothing. Waiting on the user, nothing here: what waits says so (Asks).
 */
export function CallState({ failed, busy, waiting = false }: { failed: boolean; busy: boolean; waiting?: boolean }) {
  if (failed) return <TriangleAlert size={13} className="tool-call-warning" role="img" aria-label="Tool failed" />;
  if (busy && !waiting && !use(ActivityAtEnd)) return <VoidBraille small />;
  return null;
}

/** A call's line, as ToolCall says. */
function CallLine({ part, pictures, lines, waiting }: CallRow) {
  const failed = failedCall(part);
  const words = describeCall(part, waiting ? "waiting" : "short")[1];
  const no = part.state === "output-error" && saidNo(part.errorText);
  const body = part.state === "output-error" ? <p className={no ? "tool-call-note" : "tool-call-error"}>{no || part.errorText}</p> : part.state === "output-available" && shownOutput(part.output);
  const head = (
    <>
      <span className="tool-call-title">{words}</span>
      <CallState failed={failed} busy={false} waiting={waiting} />
      <ToolLines lines={lines} />
      {body && <Caret />}
    </>
  );
  return (
    <MenuOn entries={() => menuOf(part)}>
      <Collapsible.Root className={clsx("tool-call", failed && "failed", pictures.count > 0 && "with-aside")}>
        {body ? <Collapsible.Trigger className="tool-call-head">{head}</Collapsible.Trigger> : <OpensFile part={part} pictures={pictures} changed={!!lines && lines.added + lines.removed > 0}>{head}</OpensFile>}
        <ToolImages {...pictures} />
        {body && <Collapsible.Content className="tool-call-body">{body}</Collapsible.Content>}
      </Collapsible.Root>
    </MenuOn>
  );
}

/**
 * A line with nothing under it: one whose call came back with pictures (a picture read, a screenshot) opens its first, bigger over
 * the window, as its thumbnail under it does (the user's call, Dec 31: "with images you have to be able to ... click"); one that
 * reads, writes or edits a file opens it beside the chat, clicked anywhere on it, as a reply's link to it does (the user's call,
 * Dec 22: "the edited X files dropdown thing the rows don't appear clickable ... when I click one IT should open that file"), a
 * picture, a recording or a PDF in the system's app for it (fileLinks.tsx isMedia); one that changed it, its lines added and
 * removed after it (`changed`), on its change, in Changes (Dec 23: "when there's +- change it should take you to the diff thing
 * not the raw file"). Else it's words.
 */
function OpensFile({ part, pictures, changed, children }: { part: Part; pictures: Pictures; changed: boolean; children: ReactNode }) {
  const openFile = useOpenFile();
  const openChange = useOpenChange();
  const open = changed && openChange ? openChange : openFile;
  const path = fileOf(part);
  if (pictures.count > 0) return <button type="button" className="tool-call-head tool-call-opens" data-opens="picture" onClick={(e) => viewPictures(e.currentTarget, pictures)}>{children}</button>;
  if (!open || !path) return <div className="tool-call-head">{children}</div>;
  return <button type="button" className="tool-call-head tool-call-opens" data-file={path} data-opens={open === openChange ? "change" : "file"} onClick={() => open(path)}>{children}</button>;
}

/** The same short command name in the conversation and the Background tab. */
export const commandPreview = programOf;

/** Detached work opens in Background, its arrow after its words. */
function WorkLine({ part, work, onOpen }: { part: Part; work: WorkItem; onOpen: () => void }) {
  const failed = failedCall(part);
  const command = work.kind === "command";
  const verb = work.endedAt === null ? "Running" : "Ran";
  const title = command ? `${verb} ${commandPreview(work.title)}` : describeCall(part)[1];
  return (
    <MenuOn entries={() => menuOf(part)}>
      <div className={clsx("tool-call", failed && "failed")} data-work={work.id}>
        <button type="button" className="tool-call-head tool-call-opens tool-call-button" onClick={onOpen}>
          <span className="tool-call-title">{title}</span>
          <CallState failed={failed} busy={false} />
          <ArrowUpRight size={12} className="tool-call-away" />
        </button>
      </div>
    </MenuOn>
  );
}

/** A background agent's tool call to allow, which is in no reply shown: its tool's icon, and what it wants, in words (Asks). */
export function backgroundCall(request: Approval): { icon: LucideIcon; about: string } {
  const { icon, verb } = tools.get(request.tool)?.({}) ?? named(Blocks, "");
  return { icon, about: request.always ? "A background agent wants to use this:" : `A background agent wants to ${verb?.toLowerCase() ?? request.tool}:` };
}

/**
 * A checklist an agent keeps, as a reply wrote it (an earlier version of the plan, or one whose turn is over): a line saying how
 * far it's got, which opens to its steps as they were, its current one a circled dot, none turning.
 */
export const TodoList = ({ part, open = false }: { part: Part; open?: boolean }) => (
  <Fold className="todo" title={plan(inputOf(part)).what} open={open}><PlanSteps todos={todosOf(inputOf(part))} state={null} /></Fold>
);

/**
 * The chat's current plan (ChatPlan), while its turn runs: its line, Plan alone, never how far it's got (its steps say that), and
 * its steps always shown under it, nothing to fold (the user's calls, Dec 22: "Plan 4 of 7 done shouldnt be collapsible", "dont
 * say plan5 of 8 done leave that off just say plan"), its current step as its reply is (`state`: working, or waiting on the user).
 */
export const PlanBox = ({ part, state }: { part: Part; state: PlanState }) => (
  <div className="todo plan-box">
    <div className="tool-call-head"><span className="tool-call-title">Plan</span></div>
    <PlanSteps todos={todosOf(inputOf(part))} state={state} />
  </div>
);
