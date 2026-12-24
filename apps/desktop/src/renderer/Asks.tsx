import type { UIMessage } from "ai";
import clsx from "clsx";
import { UserRound, UsersRound } from "lucide-react";
import { RadioGroup } from "radix-ui";
import { Suspense, useContext, useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { lazyWithPreload } from "react-lazy-with-preload";
import { waitingFor } from "../shared/messages";
import type { EnvRequest, KeyScope, MessagePermission, OutsideUse, PluginRequest, QuestionRequest, RequestAnswer, UserRequest } from "../shared/types";
import { platform } from "./api";
import { OTHER, Options, useAskKeys } from "./AskOptions";
import { AskFoot, AskHead, AskPlace, usePage, type Page } from "./AskPager";
import { SendMessage } from "./ChatMessage";
import { Tip } from "./Tip";
import { backgroundCall, describeCall, inputText, type OnAnswer, type Part } from "./ToolCall";
import "./Asks.css";

// Keep Plugins and its logos off the chat's loading path, as in SettingsModal.
const PluginStep = lazyWithPreload(() => import("./plugins/PluginStep").then((m) => ({ default: m.PluginStep })));
requestIdleCallback(() => void PluginStep.preload());

/** What an agent asked the user and waits on them for (docs/design.md, Asks), and what answers it; `about`, what it's about, where nothing around it says. */
export type Ask = { key: string; about?: string | undefined } & (
  | ((QuestionRequest | MessagePermission | PluginRequest) & { answer: (answer: RequestAnswer) => void })
  | { kind: "approval"; title: string; input?: string | undefined; always: boolean; outside?: OutsideUse | undefined; answer: (answer: RequestAnswer) => void }
  | (Omit<EnvRequest, "kind"> & { kind: "secret"; answer: (answer: RequestAnswer) => void })
  | { kind: "text"; what: string }
);

export type AskOf<K extends Ask["kind"]> = Extract<Ask, { kind: K }>;

/** What's asked, a page each: every question of a request its own. */
const pagesOf = (asks: Ask[]) => asks.flatMap((ask): Page[] => (ask.kind === "questions" ? ask.questions.map((_, question) => ({ ask: ask.key, question })) : [{ ask: ask.key, question: 0 }]));

/**
 * What waits on the user (docs/design.md, Asks), all of it in one box at the chat's end (the user's calls, Dec 22: "dont show all
 * the questions at once, make it shown one after the other"): its questions, what's to be allowed, keys, plugins and messages to
 * send, one at a time, "‹ 1 of 3 ›" in its last row to go between them. Answered, one goes at once, and the one after it shows.
 * Those not shown are kept as they were left: what's picked, what's typed.
 */
export function Asks({ asks }: { asks: Ask[] }) {
  const all = useRef<HTMLDivElement>(null);
  // Those answered: gone at once, before what they answered (a request's end, a message's saving) comes back.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  const left = asks.filter((ask) => !answered.has(ask.key));
  const pages = pagesOf(left);
  useAskKeys(all, pages.length > 0);
  const [page, show] = usePage(pages);
  if (!page) return null;
  const at = pages.findIndex((p) => p.ask === page.ask && p.question === page.question);
  /**
   * The one shown changed: answered or passed over from within, the one now shown has the focus once it's drawn, for its keys
   * (the box, not a button in it, so the key that answered never answers that too).
   */
  const turn = (change: () => void) => {
    const inside = all.current?.contains(document.activeElement);
    change();
    if (inside) requestAnimationFrame(() => all.current?.querySelector<HTMLElement>(":scope > :not([hidden]) > .asks-shown")?.focus({ preventScroll: true }));
  };
  const done = (key: string) => turn(() => setAnswered((was) => new Set([...[...was].filter((k) => asks.some((ask) => ask.key === k)), key])));
  // Its arrows are the shown one's own: the same one, in the one now shown, keeps the focus.
  const go = (by: 1 | -1) => {
    const to = pages[(at + by + pages.length) % pages.length];
    if (to) flushSync(() => show(to));
    all.current?.querySelector<HTMLElement>(`:scope > :not([hidden]) [data-go="${by}"]`)?.focus({ preventScroll: true });
  };
  return (
    <AskPlace.Provider value={pages.length > 1 ? { at, of: pages.length, go } : null}>
      <div ref={all} className="asks" role="group" aria-label="Asks">
        {left.map((ask) => (
          <div key={ask.key} className="asks-page" hidden={ask.key !== page.ask}>
            <Shown ask={ask} question={ask.key === page.ask ? page.question : 0} onShow={(question) => turn(() => show({ ask: ask.key, question }))} onDone={() => done(ask.key)} />
          </div>
        ))}
      </div>
    </AskPlace.Provider>
  );
}

interface ShownProps {
  ask: Ask;
  /** Which of its questions, where it asks several. */
  question: number;
  onShow: (question: number) => void;
  onDone: () => void;
}

function Shown({ ask, question, onShow, onDone }: ShownProps) {
  switch (ask.kind) {
    case "questions":
      return <Questions ask={ask} at={question} onShow={onShow} onDone={onDone} />;
    case "message":
      return <SendMessage request={ask} answer={(send) => { ask.answer(send); onDone(); }} />;
    case "approval":
      return <ApprovalStep ask={ask} onDone={onDone} />;
    case "plugin":
      return <Suspense fallback={null}><PluginStep ask={ask} onDone={onDone} /></Suspense>;
    case "secret":
      return <SecretStep ask={ask} onDone={onDone} />;
    case "text":
      return <TextStep ask={ask} />;
  }
}

interface ShellProps {
  /** What it waits on the user for, over its box: Needs an answer, Permission, Key needed. */
  what: string;
  about?: string | undefined;
  title: ReactNode;
  /** Enter in a field. */
  onSubmit?: () => void;
  /** What answers it, in its last row: the main one last. */
  buttons?: ReactNode;
  children?: ReactNode;
}

/** A step: over its box what it waits for; in it, what it's about, its question or line, what answers it; then its last row. */
export function Shell({ what, about, title, onSubmit, buttons, children }: ShellProps) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit?.();
  };
  return (
    <form className="asks-shown" tabIndex={-1} onSubmit={submit}>
      <AskHead what={what} />
      <div className="asks-box">
        <div className="asks-body">
          {about && <p className="asks-about">{about}</p>}
          <p className="asks-title">{title}</p>
          {children}
        </div>
        <AskFoot>{buttons}</AskFoot>
      </div>
    </form>
  );
}

/** A question's answer as it's given: the options picked, and what's typed in Something else. */
type Given = { picked: string[]; typed: string };
const NOTHING: Given = { picked: [], typed: "" };

/** A question's answer: the options picked, then, Something else picked, what's typed in it; none, "". */
const answerOf = ({ picked, typed }: Given) => {
  const own = picked.includes(OTHER) ? typed.trim() : "";
  return [...picked.filter((label) => label !== OTHER), own].filter(Boolean).join(", ");
};

/** Every layout returns answers by question. Those skipped, or left with none, have no entry. */
function submission(ask: QuestionRequest, given: Given[]): Record<string, string> | null {
  const entries = ask.questions.flatMap((q, i) => {
    const answer = answerOf(given[i] ?? NOTHING);
    return answer ? [[q.question, answer] as const] : [];
  });
  return entries.length ? Object.fromEntries(entries) : null;
}

interface QuestionsProps {
  ask: AskOf<"questions">;
  /** The question shown. */
  at: number;
  onShow: (question: number) => void;
  onDone: () => void;
}

/**
 * A request's question (`at`), a row a choice, a take-an-action question's too (the user's call, Dec 22: "items should be
 * displayed in however is most natural, typically 1 item per row"). Clicked, one's picked; its one button says Skip till
 * something is, then Select ("Done -> select"; never Done or Next), which shows the next question neither answered nor skipped,
 * going round to the first, and with none left sends all that's answered. Skip passes the one shown over.
 */
function Questions({ ask, at, onShow, onDone }: QuestionsProps) {
  const place = useContext(AskPlace);
  const [given, setGiven] = useState<Given[]>(() => ask.questions.map(() => NOTHING));
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(() => new Set());
  const question = ask.questions[at];
  const answered = !!answerOf(given[at] ?? NOTHING);
  const settle = (skip: boolean) => {
    const passed = skip ? new Set([...skipped, at]) : skipped;
    const next = ask.questions.map((_, i) => (at + 1 + i) % ask.questions.length).find((i) => i !== at && !passed.has(i) && !answerOf(given[i] ?? NOTHING));
    setSkipped(passed);
    if (next !== undefined) return onShow(next);
    ask.answer(submission(ask, given));
    onDone();
  };
  const change = (to: (was: Given) => Given) => setGiven((all) => all.map((one, i) => (i === at ? to(one) : one)));
  if (!question) return null;
  const mine = given[at] ?? NOTHING;
  // Answered in their own words alone (no options), it's sent.
  const done = question.options.length ? "Select" : "Send";
  const button = <button type="button" className={clsx("button asks-done", answered && "primary")} onClick={() => settle(!answered)}>{answered ? done : "Skip"}</button>;
  // A row's all it is (words alone, nothing else asked with it: no ‹ 1 of 3 ›): its button at that row's right, not a row of its
  // own (the user's call, Dec 23: "if its a 1 row thing skip/submit button should go at the riht of the row in that case, not a
  // new row").
  const inline = question.options.length === 0 && !place;
  // Enter in Something else: Select. With nothing given, nothing: only Skip skips.
  return (
    <Shell what="Needs an answer" about={ask.about} title={question.question} onSubmit={() => answered && settle(false)} buttons={inline ? undefined : button}>
      <Options key={at} question={question} chosen={mine.picked} pick={(to) => change((was) => ({ ...was, picked: to(was.picked) }))} typed={mine.typed} type={(typed) => change((was) => ({ ...was, typed }))} end={inline ? button : undefined} />
    </Shell>
  );
}

/** A tool call to allow: all of what it does (a plugin's, its input too); Deny, Always allow (a plugin's), and Allow. */
function ApprovalStep({ ask, onDone }: { ask: AskOf<"approval">; onDone: () => void }) {
  const answer = (value: RequestAnswer) => {
    ask.answer(value);
    onDone();
  };
  const buttons = (
    <>
      <button type="button" className="button" onClick={() => answer(false)}>Deny</button>
      {ask.always && <button type="button" className="button" onClick={() => answer("always")}>Always allow</button>}
      <button type="submit" className="button primary">Allow</button>
    </>
  );
  return (
    <Shell what="Permission" about={ask.about} title={ask.outside ? <OutsideTitle {...ask.outside} /> : ask.title} onSubmit={() => answer(true)} buttons={buttons}>
      {ask.input !== undefined && <pre className="code asks-input">{ask.input}</pre>}
    </Shell>
  );
}

/**
 * A use of a file outside the chat's worktree (docs/design.md, Asks): what's done, the file's path on one line, cut short
 * at its start where there isn't room (its folder's start gives way, so its end shows beside the file's name, down to the
 * least of it, then the name) and whole in a tooltip while it is, then where it is. Its folder's words, left to right
 * (bdi) in a box cut at its left.
 */
function OutsideTitle({ verb, path }: OutsideUse) {
  // Its name after its last separator: on Windows, \ is one too.
  const name = path.slice(Math.max(path.lastIndexOf("/"), platform === "win32" ? path.lastIndexOf("\\") : -1) + 1);
  return (
    <span className="asks-outside">
      {`${verb} `}
      <Tip cut label={path}>
        <span className="asks-outside-path">
          <span className="label asks-outside-folder">
            <bdi dir="ltr">{path.slice(0, path.length - name.length)}</bdi>
          </span>
          <span className="label">{name}</span>
        </span>
      </Tip>
      {", outside this worktree"}
    </span>
  );
}

/** The agent suggests a scope. Only the user can confirm sharing with the team named by the app. */
function SecretStep({ ask, onDone }: { ask: AskOf<"secret">; onDone: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const team = ask.team?.trim();
  const [scope, setScope] = useState<KeyScope>(team ? ask.scope : "local");
  const answer = (given: RequestAnswer) => {
    ask.answer(given);
    onDone();
  };
  // With nothing in its field, Save and Share take you to it.
  const save = () => (value ? answer({ value, scope }) : field.current?.focus());
  const buttons = (
    <>
      <button type="button" className="button" onClick={() => answer(null)}>Skip</button>
      {scope === "shared" ? <button type="button" className="button primary" onClick={save}>Share</button> : <button type="submit" className="button primary">Save</button>}
    </>
  );
  // Enter in the password field can save locally. Sharing requires activating Share.
  return (
    <Shell what="Key needed" about={ask.about} title={ask.reason} onSubmit={() => scope === "local" && save()} buttons={buttons}>
      <input ref={field} type="password" className="secret-input" aria-label={ask.name} placeholder={ask.name} value={value} autoComplete="off" spellCheck={false} onChange={(e) => setValue(e.target.value)} />
      {team && (
        <RadioGroup.Root className="segmented" orientation="horizontal" aria-label="Key access" value={scope} onValueChange={(next) => setScope(next === "shared" ? "shared" : "local")}>
          <RadioGroup.Item className="tab" value="local"><UserRound size={14} aria-hidden />Local</RadioGroup.Item>
          <Tip label={team}>
            <RadioGroup.Item className="tab" value="shared" aria-description={team}><UsersRound size={14} aria-hidden />Shared</RadioGroup.Item>
          </Tip>
        </RadioGroup.Root>
      )}
    </Shell>
  );
}

/** An earlier version's question, with no line of its own: shown as it was asked, the chat's input box answers it. */
function TextStep({ ask }: { ask: AskOf<"text"> }) {
  return <Shell what="Needs an answer" about={ask.about} title={ask.what} />;
}

/** A request of main's as an ask. For a plugin tool show the actual action and input from its server, even when called through use_plugin. */
export function requestAsk(request: UserRequest, part: Part | undefined, onAnswer: OnAnswer): Ask {
  const answer = (value: RequestAnswer) => onAnswer(request.id, value);
  const { id: key } = request;
  switch (request.kind) {
    case "message":
    case "plugin":
    case "questions":
      return { ...request, key, about: request.reviewer, answer };
    case "env":
      return { ...request, kind: "secret", key, about: request.reviewer, answer };
    case "approval": {
      const always = request.always === true;
      const { outside } = request;
      if (!part) return { kind: "approval", key, about: backgroundCall(request).about, title: request.action ?? request.summary, input: request.input, always, outside, answer };
      const [, title] = describeCall(part, "whole", request);
      const input = request.input ?? (always ? inputText(part) : undefined);
      return { kind: "approval", key, title: request.action ?? title, input, always, outside, answer };
    }
  }
}

/** An earlier version's last reply ended with ask_user_text and nothing has been said since: its question. */
export function waitingAsk(log: UIMessage[], replying: boolean): Ask[] {
  const waiting = replying ? null : waitingFor(log);
  return waiting ? [{ kind: "text", ...waiting }] : [];
}
