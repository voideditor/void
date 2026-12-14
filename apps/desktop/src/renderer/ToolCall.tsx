import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai";
import clsx from "clsx";
import { Bot, Camera, Check, ChevronRight, Circle, CircleCheck, CircleX, FileDiff, FilePen, FileText, GitBranch, Globe, Hourglass, KeyRound, ListTodo, LoaderCircle } from "lucide-react";
import { MessageCircleQuestion, MessagesSquare, MousePointerClick, ScrollText, Search, Shapes, SquareTerminal, Timer, Type, Wrench, type LucideIcon } from "lucide-react";
import { AppWindow, ArrowDownUp, Braces, Keyboard, ListChecks, MousePointer2, Move, Network, Upload, Users, X } from "lucide-react";
import { Checkbox, Collapsible, RadioGroup } from "radix-ui";
import { useState, type ReactElement, type ReactNode } from "react";
import type { Question, RequestAnswer, UserRequest } from "../shared/types";
import { MenuOn, type MenuEntry } from "./RightClickMenu";
import "./ToolCall.css";

export type Part = ToolUIPart | DynamicToolUIPart;
type Input = Record<string, unknown>;
export type OnAnswer = (id: string, answer: RequestAnswer) => void;
/** Says something to the agent: a secret's card has a line to reply on, in place of Skip. */
export type Reply = (text: string) => Promise<void>;

export const isRecord = (value: unknown): value is Input => typeof value === "object" && value !== null;
const isString = (value: unknown): value is string => typeof value === "string";
const str = (value: unknown) => (isString(value) ? value : "");
export const inputOf = (part: Part): Input => (isRecord(part.input) ? part.input : {});
export const running = (part: Part) => part.state === "input-streaming" || part.state === "input-available";
/** The first of `keys` the input has: the app's and other agents' tools name the same thing differently. */
const pick = (i: Input, keys: string) => str(keys.split(" ").map((key) => i[key]).find((value) => value !== undefined && value !== null));
const clip = (text: string, max = 40) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};
const short = (text: string) => clip(text, 30);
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
const todosOf = (i: Input) => (Array.isArray(i.todos) ? i.todos : []).filter(isRecord).map((t) => ({ content: str(t.content), status: str(t.status) }));
const plan: Describe = (i) => {
  const todos = todosOf(i);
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
/** The chats listed: whose, in what project, about what; an earlier version's, by its query. */
const chatsListed: Describe = (i) => {
  if (str(i.query)) return step(MessagesSquare, "Look for", `chats about ${clip(str(i.query))}`, `chats about ${str(i.query)}`);
  const what = `${whose(i)}chats${str(i.project) && ` in ${str(i.project)}`}${str(i.title) && ` about ${str(i.title)}`}`;
  return step(MessagesSquare, "List", clip(what, 60), what);
};
const itemStatus: Describe = (i) => {
  const done = i.status === "done" || i.status === "irrelevant";
  return named(done ? CircleCheck : LoaderCircle, `Item ${typeof i.id === "number" ? i.id : str(i.id)} ${done ? "done" : "in progress"}`);
};
/** A preview it started: by its title; to allow, with the command its server runs. */
const preview: Describe = (i) => {
  const line = `Preview: ${str(i.title)}`;
  return { icon: AppWindow, verb: null, what: clip(line, 60), full: isString(i.command) ? `${line}, running ${i.command}` : line };
};
/** A PR reviewer's look at its commit's changes (the Changes tab's icon): some files', or all of them. */
const commitChanges: Describe = (i) => {
  const paths = Array.isArray(i.paths) ? i.paths.map(str).filter(Boolean) : [];
  if (paths.length === 0) return step(FileDiff, "Read", "the commit's changes");
  return step(FileDiff, "Read", `the changes to ${clip(paths.map(baseName).join(", "))}`, `the changes to ${paths.join(", ")}`);
};
/** Codex's gives a patch; Cursor's, the file. */
const patch: Describe = (i) => {
  const files = [...str(i.input).matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => str(m[1]));
  return files.length ? step(FilePen, "Edit", clip(files.map(baseName).join(", ")), files.join(", ")) : edit(i);
};

/** What each tool's calls do: the app's, and Claude Code's, Codex's, OpenCode's and Cursor's (and earlier versions' names). */
const TOOLS: [string, Describe][] = [
  ["bash", (i) => run(i.run_in_background ? "Start" : "Run")(i)],
  ["Bash exec_command shell shell_command run_terminal_cmd run_terminal_command_v2", run("Run")],
  ["read_file Read read read_file_v2", read],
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
  ["agent Task Agent spawn_agent task task_v2", (i) => named(Bot, `Subagent: ${pick(i, "description task_name")}`)],
  ["todo_write TodoWrite todowrite", plan],
  ["ask_user_options ask_user", questions],
  ["ask_user_text wait_for_user", (i) => named(Hourglass, `Waiting for you: ${str(i.awaiting)}`)],
  ["ask_user_env_var request_env_var", (i) => named(KeyRound, `Asked for ${str(i.name)}`)],
  ["item_status", itemStatus],
  ["show_widget", () => named(Shapes, "Visual")],
  ["task_output", on(Timer, "Check", field("id"), short)],
  ["task_stop", on(Timer, "Stop", field("id"), short)],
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
  ["browser_find", on(Search, "Look for", field("query"), clip)],
  ["browser_eval", (i) => step(Braces, "Run", "JavaScript in the page", str(i.code))],
  ["browser_network", (i) => step(Network, "Read", isString(i.request) ? "a response" : "the network requests")],
  ["browser_upload", (i) => step(Upload, "Upload", clip(filesOf(i).map(baseName).join(", ")), `${filesOf(i).join(", ")} to the page`)],
  ["browser_close", () => step(X, "Close", "the tab")],
  ["browser_screenshot", () => step(Camera, "Take", "a screenshot")],
  ["browser_console", () => step(ScrollText, "Read", "the console")],
  ["read_lints", () => step(ScrollText, "Check", "for errors")],
  ["list_chats", chatsListed],
  ["read_chat", () => step(MessagesSquare, "Read", "a chat")],
  ["search_chats", (i) => step(MessagesSquare, "Search for", `"${clip(str(i.query))}" in ${whose(i)}chats`, `"${str(i.query)}" in ${whose(i)}chats`)],
  // An earlier version's team tools: list_chats, search_chats and read_chat read the team's chats now.
  ["list_team_tasks", () => step(Users, "List", "the team's tasks")],
  ["search_team_chats", (i) => step(Users, "Look for", `team chats about ${clip(str(i.query))}`, `team chats about ${str(i.query)}`)],
  ["read_team_chat", () => step(Users, "Read", "a team chat")],
  ["start_branch", (i) => named(GitBranch, `Branch: ${str(i.title)}`)],
  ["start_preview", preview],
  ["list_branches", () => step(GitBranch, "Check", "on the branches")],
  ["wait_for_branches", () => step(Hourglass, "Wait for", "the branches")],
  ["message_branch", on(MessagesSquare, "Message", field("branch"), clip)],
  ["update_plan", () => step(ListTodo, "Update", "the plan")],
];
const tools = new Map(TOOLS.flatMap(([names, describe]) => names.split(" ").map((name) => [name, describe] as const)));

/**
 * A call's icon and line, as far as it's got: "Running npm", "Ran npm" ("Run npm" if it failed); from the table, else in the
 * agent's own words (`title`), else the tool's name. `whole`: all it asks to do ("Run npm test --watch"), for the user to allow.
 */
export function describeCall(part: Part, whole = false): [LucideIcon, string] {
  const name = getToolName(part);
  const { icon, verb, what, full } = tools.get(name)?.(inputOf(part)) ?? named(Bot, part.title || name);
  if (!verb) return [icon, whole ? full : what];
  if (whole) return [icon, `${verb} ${full}`.trim()];
  const [doing, done] = VERBS[verb];
  const said = part.state === "output-available" ? done : verb;
  return [icon, `${running(part) ? doing : said} ${what}`.trim()];
}

/** A checklist an agent keeps; one it got wrong shows as a failed call instead. */
export const isTodo = (part: Part) => tools.get(getToolName(part)) === plan && part.state !== "output-error";

const chevron = <ChevronRight size={12} className="tool-call-chevron" />;

/** Tool calls in a row, as one quiet line, "Ran tools" (a single call, its own); opened, a line each. One waiting for the user shows on its own. */
export function ToolGroup({ calls, waiting, onAnswer, onReply }: { calls: Part[]; waiting: ReadonlyMap<string, UserRequest>; onAnswer: OnAnswer; onReply?: Reply | undefined }) {
  const [open, setOpen] = useState(false);
  // Until it has what it asked for: once it has, it's a line, even before the request's gone.
  const asks = (call: Part) => running(call) && waiting.has(call.toolCallId);
  const quiet = calls.filter((call) => !asks(call));
  const first = quiet.at(0);
  const busy = quiet.some(running);
  return (
    <>
      {quiet.length > 1 ? (
        <Collapsible.Root className="tool-group" open={open} onOpenChange={setOpen}>
          <Collapsible.Trigger className="tool-group-head">
            {busy ? <LoaderCircle size={13} className="spin" /> : <Wrench size={13} />}
            <span className="tool-group-title">{busy ? "Running tools" : "Ran tools"}</span>
            {chevron}
          </Collapsible.Trigger>
          {/* Closed, no body, rather than Radix's hidden one: a long chat has hundreds of groups. */}
          {open && <Collapsible.Content className="tool-group-body">{quiet.map((call) => <ToolCall key={call.toolCallId} part={call} onAnswer={onAnswer} />)}</Collapsible.Content>}
        </Collapsible.Root>
      ) : (
        first && <ToolCall part={first} onAnswer={onAnswer} />
      )}
      {calls.filter(asks).map((call) => <ToolCall key={call.toolCallId} part={call} request={waiting.get(call.toolCallId)} onAnswer={onAnswer} onReply={onReply} />)}
    </>
  );
}

const inputText = (part: Part) => JSON.stringify(part.input ?? {}, null, 2);

/** Its right-click menu: its input to copy, and what came back, or its error. */
function menuOf(part: Part): MenuEntry[] {
  const copy = (label: string, text: string): MenuEntry => ({ label, run: () => void navigator.clipboard.writeText(text) });
  const input = copy("Copy input", inputText(part));
  if (part.state === "output-available") return [input, copy("Copy output", outputText(part.output))];
  return part.state === "output-error" ? [input, copy("Copy error", part.errorText)] : [input];
}

/**
 * A quiet line saying what the call does, which opens only to what came back that reads as itself, or its error; its input
 * and output are copied from its right-click menu. A card while it waits for the user.
 */
export function ToolCall({ part, request, onAnswer, onReply }: { part: Part; request?: UserRequest | undefined; onAnswer: OnAnswer; onReply?: Reply | undefined }) {
  const [Icon, title] = describeCall(part, !!request);
  const body = part.state === "output-error" ? <p className="tool-call-error">{part.errorText}</p> : part.state === "output-available" && shownOutput(part.output);
  const head = (
    <>
      {running(part) && !request ? <LoaderCircle size={13} className="spin" /> : <Icon size={13} />}
      <span className="tool-call-title">{title}</span>
      {body && chevron}
    </>
  );
  return (
    <MenuOn entries={() => menuOf(part)}>
      <Collapsible.Root className={clsx("tool-call", request && "asking", part.state === "output-error" && "failed")}>
        {body ? <Collapsible.Trigger className="tool-call-head">{head}</Collapsible.Trigger> : <div className="tool-call-head">{head}</div>}
        {/* A plugin's tool, asking: what it's to be given, to judge it by. */}
        {request?.kind === "approval" && request.always && <pre className="code tool-call-input">{inputText(part)}</pre>}
        {request && <Answer request={request} onAnswer={onAnswer} onReply={onReply} />}
        {body && <Collapsible.Content className="tool-call-body">{body}</Collapsible.Content>}
      </Collapsible.Root>
    </MenuOn>
  );
}

/** For a tool call that isn't in the reply shown: a subagent's approval. */
export function RequestCard({ request, onAnswer }: { request: UserRequest; onAnswer: OnAnswer }) {
  if (request.kind !== "approval") return null;
  const { icon: Icon, verb } = tools.get(request.tool)?.({}) ?? named(Bot, "");
  const label = request.always ? "A subagent wants to use this:" : `A subagent wants to ${verb?.toLowerCase() ?? request.tool}:`;
  return (
    <div className="tool-call asking">
      <div className="tool-call-head"><Icon size={13} /><span className="tool-call-title">{request.summary}</span></div>
      <Answer request={request} onAnswer={onAnswer} label={label} />
    </div>
  );
}

/** Allow (a plugin's tool, Always allow too) or Deny, the questions' answers, or the secret. */
export function Answer({ request, onAnswer, label = "Allow this?", onReply }: { request: UserRequest; onAnswer: OnAnswer; label?: string; onReply?: Reply | undefined }) {
  const answer = (value: RequestAnswer) => onAnswer(request.id, value);
  if (request.kind === "questions") return <Questions questions={request.questions} onAnswer={answer} />;
  if (request.kind === "env") return <Secret name={request.name} reason={request.reason} onAnswer={answer} onReply={onReply} />;
  return (
    <div className="approval">
      <span className="approval-label">{label}</span>
      <button type="button" className="button primary" onClick={() => answer(true)}>Allow</button>
      {request.always && <button type="button" className="button" onClick={() => answer("always")}>Always allow</button>}
      <button type="button" className="button" onClick={() => answer(false)}>Deny</button>
    </div>
  );
}

/** Each question with its options (one, or several for multiSelect), and a box for an answer of one's own: for one choice, it stands in for the option. */
export function Questions({ questions, onAnswer }: { questions: Question[]; onAnswer: (answer: RequestAnswer) => void }) {
  const [picked, setPicked] = useState<Partial<Record<string, string[]>>>({});
  const [typed, setTyped] = useState<Partial<Record<string, string>>>({});
  const answerTo = (q: Question) => [...(picked[q.question] ?? []), typed[q.question]?.trim() ?? ""].filter(Boolean).join(", ");
  const ready = questions.every(answerTo);
  const pick = (q: Question, labels: string[]) => setPicked((all) => ({ ...all, [q.question]: labels }));
  const type = (q: Question, text: string) => setTyped((all) => ({ ...all, [q.question]: text }));
  return (
    <form
      className="questions"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onAnswer(Object.fromEntries(questions.map((q) => [q.question, answerTo(q)])));
      }}
    >
      {questions.map((q) => {
        const chosen = picked[q.question] ?? [];
        const options = q.options.map((o) => (
          <label key={o.label} className="question-option">
            {q.multiSelect ? (
              <Checkbox.Root className="checkbox" checked={chosen.includes(o.label)} onCheckedChange={(on) => pick(q, on === true ? [...chosen, o.label] : chosen.filter((l) => l !== o.label))}>
                <Checkbox.Indicator><Check size={11} strokeWidth={3} /></Checkbox.Indicator>
              </Checkbox.Root>
            ) : (
              <RadioGroup.Item className="radio" value={o.label}><RadioGroup.Indicator className="radio-dot" /></RadioGroup.Item>
            )}
            <span className="question-option-text">
              <span className="question-option-label">{o.label}</span>
              {o.description && <span className="question-option-description">{o.description}</span>}
            </span>
          </label>
        ));
        const choose = (label: string) => {
          pick(q, [label]);
          type(q, "");
        };
        const other = (text: string) => {
          type(q, text);
          if (!q.multiSelect && text.trim()) pick(q, []);
        };
        return (
          <div key={q.question} className="question" role="group" aria-label={q.question}>
            <p className="question-text"><span className="question-header">{q.header}</span><span>{q.question}</span></p>
            {q.multiSelect ? (
              <div className="question-options">{options}</div>
            ) : (
              <RadioGroup.Root className="question-options" aria-label={q.question} value={chosen.at(0) ?? ""} onValueChange={choose}>{options}</RadioGroup.Root>
            )}
            <input className="question-other" aria-label={`Your own answer to: ${q.question}`} placeholder="Something else…" value={typed[q.question] ?? ""} onChange={(e) => other(e.target.value)} />
          </div>
        );
      })}
      <div className="request-buttons">
        <button type="submit" className="button primary" disabled={!ready}>Submit</button>
        <button type="button" className="button" onClick={() => onAnswer(null)}>Skip</button>
      </div>
    </form>
  );
}

/**
 * A secret typed into a hidden field: it goes to the main process only, which keeps it encrypted. With `onReply`, a line to
 * reply on in place of Skip: the reply goes to the agent, then the call ends with no secret, so the agent has it as it goes on.
 */
function Secret({ name, reason, onAnswer, onReply }: { name: string; reason: string; onAnswer: (answer: RequestAnswer) => void; onReply?: Reply | undefined }) {
  const [value, setValue] = useState("");
  return (
    <div className="secret">
      <p className="secret-reason">{reason}</p>
      <form
        className="secret-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (value) onAnswer({ value });
        }}
      >
        <input type="password" className="secret-input" aria-label={name} placeholder={name} value={value} autoComplete="off" spellCheck={false} onChange={(e) => setValue(e.target.value)} />
        <button type="submit" className="button primary" disabled={!value}>Save</button>
        {!onReply && <button type="button" className="button" onClick={() => onAnswer(null)}>Skip</button>}
      </form>
      <p className="secret-note">Encrypted on your computer. The AI never sees this key.</p>
      {onReply && <ReplyField onSend={(text) => onReply(text).then(() => onAnswer(null))} />}
    </div>
  );
}

/** A line to reply to the agent on, as tall as what's typed: Enter sends it, cleared as it goes, back if it fails. `onCancel`: Escape closes it, as leaving it empty does. */
export function ReplyField({ onSend, autoFocus, onCancel }: { onSend: Reply; autoFocus?: boolean; onCancel?: (() => void) | undefined }) {
  const [text, setText] = useState("");
  return (
    <textarea
      autoFocus={autoFocus}
      className="spec-reply-input"
      aria-label="Reply"
      placeholder="Reply"
      rows={1}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && onCancel) return onCancel();
        if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
        e.preventDefault();
        const typed = text.trim();
        if (!typed) return;
        setText("");
        void onSend(typed).catch(() => setText(typed));
      }}
      onBlur={() => !text.trim() && onCancel?.()}
    />
  );
}

/** A line that opens to what's under it: a checklist's steps (the one pinned under the chat open at first), what a compacted chat was. */
export function Fold({ className, icon: Icon, title, open = false, body, children }: { className: string; icon: LucideIcon; title: string; open?: boolean; body?: string; children: ReactNode }) {
  return (
    <Collapsible.Root className={className} defaultOpen={open}>
      <Collapsible.Trigger className="tool-call-head">
        <Icon size={13} />
        <span className="tool-call-title">{title}</span>
        {chevron}
      </Collapsible.Trigger>
      <Collapsible.Content className={body}>{children}</Collapsible.Content>
    </Collapsible.Root>
  );
}

/** A checklist an agent keeps: a line saying how far it's got, which opens to its steps. */
export const TodoList = ({ part, pinned = false }: { part: Part; pinned?: boolean }) => (
  <Fold className="todo" icon={ListTodo} title={plan(inputOf(part)).what} open={pinned}><PlanSteps part={part} /></Fold>
);

const STEP_ICONS: Partial<Record<string, [LucideIcon, string?]>> = { completed: [CircleCheck], in_progress: [LoaderCircle, "spin"], cancelled: [CircleX] };

export function PlanSteps({ part }: { part: Part }) {
  return (
    <ul className="todo-list">
      {todosOf(inputOf(part)).map((todo, i) => {
        const [Icon, spin] = STEP_ICONS[todo.status] ?? [Circle];
        return <li key={i} className={clsx("todo-step", todo.status)}><Icon size={14} className={clsx(spin)} /><span>{todo.content}</span></li>;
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

/** What reads as itself in a call's output, opened: a file it read (an image; else by its name), a search's links, answers, a screenshot. */
function shownOutput(output: unknown): ReactElement | null {
  if (!isRecord(output)) return null;
  const { data, mediaType, sources, answers, image } = output;
  if (isString(data) && isString(mediaType)) {
    if (mediaType.startsWith("image/")) return <img className="tool-call-image" alt={str(output.path) || "Image"} src={`data:${mediaType};base64,${data}`} />;
    return <p className="tool-call-note">{`${str(output.path ?? output.url)} (${mediaType})`}</p>;
  }
  const links = [output, sources].find((value): value is unknown[] => Array.isArray(value)) ?? [];
  if (links.length > 0 && links.every(isLink)) {
    return <ul className="tool-call-links">{links.map((r, i) => <li key={i}><a className="link" href={r.url} target="_blank" rel="noreferrer">{str(r.title) || r.url}</a></li>)}</ul>;
  }
  if (isRecord(answers)) {
    return <dl className="tool-call-answers">{Object.entries(answers).map(([question, answer]) => <div key={question}><dt>{question}</dt><dd>{str(answer)}</dd></div>)}</dl>;
  }
  return isString(image) ? <img className="tool-call-image" alt="Screenshot" src={`data:${str(mediaType) || "image/png"};base64,${image}`} /> : null;
}
