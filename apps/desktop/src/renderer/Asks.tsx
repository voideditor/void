import type { UIMessage } from "ai";
import { ArrowUpRight, Blocks, Check, Hourglass, KeyRound, MessageCircle, MessageCircleQuestion, Minus, UserRound, UsersRound, type LucideIcon } from "lucide-react";
import { Checkbox, RadioGroup } from "radix-ui";
import { Suspense, useRef, useState, type Dispatch, type FormEvent, type MouseEvent, type ReactNode, type Ref, type SetStateAction } from "react";
import { lazyWithPreload } from "react-lazy-with-preload";
import { waitingFor } from "../shared/messages";
import { isActionQuestion, type EnvRequest, type KeyScope, type MessagePermission, type OutsideUse, type PluginRequest, type Question, type QuestionRequest, type RequestAnswer, type UserRequest } from "../shared/types";
import { platform } from "./api";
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
  | { kind: "approval"; icon: LucideIcon; title: string; input?: string | undefined; always: boolean; outside?: OutsideUse | undefined; answer: (answer: RequestAnswer) => void }
  | (Omit<EnvRequest, "kind"> & { kind: "secret"; answer: (answer: RequestAnswer) => void })
  | { kind: "text"; what: string; send?: (text: string) => void }
);

export type AskOf<K extends Ask["kind"]> = Extract<Ask, { kind: K }>;

/** A step of the sequence: an ask, or one of its questions (`question`, its index). */
type Step = { key: string; ask: Ask; question: number };

const stepsOf = (asks: Ask[]): Step[] =>
  asks.flatMap((ask): Step[] => (ask.kind === "questions" ? ask.questions.map((_, question) => ({ key: `${ask.key}:${question}`, ask, question })) : [{ key: ask.key, ask, question: 0 }]));

/** A null pick means the user skipped this question. An empty or missing pick still needs a decision. */
type Answers = { picked: Partial<Record<string, string[] | null>>; typed: Partial<Record<string, string>> };
type SetAnswers = Dispatch<SetStateAction<Answers>>;

/** Something else, picked: no option's label (those are words), so it's never taken for one. */
const OTHER = "\u0000other";

/** A question's answer: the options picked, then, Something else picked, what's typed in it; none, "". */
const answerOf = ({ picked, typed }: Answers, key: string) => {
  const chosen = picked[key] ?? [];
  const own = chosen.includes(OTHER) ? (typed[key]?.trim() ?? "") : "";
  return [...chosen.filter((label) => label !== OTHER), own].filter(Boolean).join(", ");
};

const clip = (text: string, max = 28) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** A step's button along the top: its icon and a word or two; a question answered but not yet sent, checked. */
function tabOf(step: Step, answers: Answers): [LucideIcon, string] {
  const { ask } = step;
  switch (ask.kind) {
    case "questions": {
      const question = ask.questions[step.question];
      const icon = answerOf(answers, step.key) ? Check : MessageCircleQuestion;
      return [answers.picked[step.key] === null ? Minus : icon, question?.header || clip(question?.question ?? "")];
    }
    case "message":
      return [ArrowUpRight, clip(ask.title)];
    case "approval":
      return [ask.icon, clip(ask.title)];
    case "plugin":
      return [Blocks, clip(ask.server.title)];
    case "secret":
      return [KeyRound, ask.name];
    case "text":
      return [Hourglass, ask.what];
  }
}

/**
 * What an agent asked the user and waits on them for, a step at a time (docs/design.md, Asks): its steps along its top when
 * there's more than one, the one shown, and under it how far along and its buttons. Answered, a step goes at once.
 */
export function Asks({ asks }: { asks: Ask[] }) {
  // Those answered: gone at once, before what they answered (a request's end, a message's saving) comes back.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  const [shown, setShown] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answers>({ picked: {}, typed: {} });
  const steps = stepsOf(asks.filter((ask) => !answered.has(ask.key)));
  const at = Math.max(0, steps.findIndex((step) => step.key === shown));
  const step = steps[at];
  if (!step) return null;
  const done = () => setAnswered((was) => new Set([...[...was].filter((key) => asks.some((ask) => ask.key === key)), step.ask.key]));
  const count = steps.length > 1 ? `${at + 1} of ${steps.length}` : null;
  const content = <Shown key={step.key} step={step} count={count} answers={answers} setAnswers={setAnswers} onNext={setShown} onDone={done} />;
  if (!count && step.ask.kind === "message") return content;
  return (
    <div className="asks" role="group" aria-label="Asks">
      {steps.length > 1 && (
        <div className="asks-steps" role="tablist">
          {steps.map((s, i) => {
            const [Icon, label] = tabOf(s, answers);
            return (
              <button key={s.key} type="button" role="tab" aria-selected={i === at} aria-description={answers.picked[s.key] === null ? "Skipped" : undefined} className="asks-step" onClick={() => setShown(s.key)}>
                <Icon size={12} />
                <span className="asks-step-label">{label}</span>
              </button>
            );
          })}
        </div>
      )}
      {content}
    </div>
  );
}

interface ShownProps {
  step: Step;
  count: string | null;
  answers: Answers;
  setAnswers: SetAnswers;
  /** Shows the step `key`. */
  onNext: (key: string) => void;
  onDone: () => void;
}

function Shown({ step, count, answers, setAnswers, onNext, onDone }: ShownProps) {
  const { ask } = step;
  switch (ask.kind) {
    case "questions":
      return <QuestionStep ask={ask} index={step.question} count={count} answers={answers} setAnswers={setAnswers} onNext={onNext} onDone={onDone} />;
    case "message":
      return <SendMessage request={ask} answer={(send) => { ask.answer(send); onDone(); }} />;
    case "approval":
      return <ApprovalStep ask={ask} count={count} onDone={onDone} />;
    case "plugin":
      return <Suspense fallback={null}><PluginStep ask={ask} count={count} onDone={onDone} /></Suspense>;
    case "secret":
      return <SecretStep ask={ask} count={count} onDone={onDone} />;
    case "text":
      return <TextStep ask={ask} count={count} onDone={onDone} />;
  }
}

interface ShellProps {
  about?: string | undefined;
  title: ReactNode;
  count: string | null;
  /** Enter in a field. For actions this sends only the typed reply. */
  onSubmit?: () => void;
  buttons?: ReactNode;
  children?: ReactNode;
}

/** A step: what it's about, its question or line, what answers it; under it its buttons at its left (its main one first), how far along at its right. */
export function Shell({ about, title, count, onSubmit, buttons, children }: ShellProps) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit?.();
  };
  return (
    <form className="asks-shown" onSubmit={submit}>
      <div className="asks-body">
        {about && <p className="asks-about">{about}</p>}
        <p className="asks-title">{title}</p>
        {children}
      </div>
      {(count || buttons) && (
        <div className="asks-foot">
          {buttons}
          {count && <span className="asks-count">{count}</span>}
        </div>
      )}
    </form>
  );
}

/** Both layouts return answers by question. Skipped questions have no entry. */
function submission(ask: QuestionRequest, answers: Answers, keys: string[]): Record<string, string> | null {
  const entries = ask.questions.flatMap((q, i) => {
    const answer = answerOf(answers, keys[i] ?? "");
    return answer ? [[q.question, answer] as const] : [];
  });
  return entries.length ? Object.fromEntries(entries) : null;
}

function QuestionStep({ ask, index, count, answers, setAnswers, onNext, onDone }: { ask: AskOf<"questions">; index: number } & Omit<ShownProps, "step">) {
  const keys = ask.questions.map((_, i) => `${ask.key}:${i}`);
  const key = keys[index] ?? "";
  const question = ask.questions[index];
  const send = (result: Answers) => {
    ask.answer(submission(ask, result, keys));
    onDone();
  };
  if (!question) return null;
  const type = (text: string) => setAnswers((all) => ({ ...all, typed: { ...all.typed, [key]: text } }));
  const typed = answers.typed[key] ?? "";
  if (isActionQuestion(ask)) {
    const choose = (label: string) => send({ picked: { [key]: [label] }, typed: answers.typed });
    const buttons = (
      <>
        <div className="question-actions">
          {question.options.map(({ label }, i) => (
            <button key={label} type="button" className={i === 0 ? "button primary" : "button"} onClick={() => choose(label)}>{label}</button>
          ))}
        </div>
        <label className="question-option question-option-other">
          <MessageCircle size={16} aria-hidden />
          <OtherAnswer question={question} value={typed} onType={type} />
        </label>
      </>
    );
    return <Shell about={ask.about} title={question.question} count={count} onSubmit={() => typed.trim() && choose(OTHER)} buttons={buttons} />;
  }
  const pick = (labels: string[]) => setAnswers((all) => ({ ...all, picked: { ...all.picked, [key]: labels } }));
  const ready = !!answerOf(answers, key);
  // Visit the next unanswered question, wrapping around when the user jumped ahead using the tabs.
  const next = [...keys.slice(index + 1), ...keys.slice(0, index)].find((k) => answers.picked[k] !== null && !answerOf(answers, k));
  const go = (skip: boolean) => {
    if (!skip && !ready) return;
    const result = skip ? { picked: { ...answers.picked, [key]: null }, typed: { ...answers.typed, [key]: "" } } : answers;
    if (next) {
      if (skip) setAnswers(result);
      return onNext(next);
    }
    send(result);
  };
  const buttons = (
    <>
      <button type="submit" className="button primary" disabled={!ready}>{next ? "Next" : "Submit"}</button>
      <button type="button" className="button" onClick={() => go(true)}>Skip</button>
    </>
  );
  return (
    <Shell about={ask.about} title={question.question} count={count} onSubmit={() => go(false)} buttons={buttons}>
      <Options question={question} chosen={answers.picked[key] ?? []} pick={pick} typed={typed} type={type} />
    </Shell>
  );
}

/** A reply in either layout. Enter submits the form, never a sibling action button. */
function OtherAnswer({ question, value, onType, onPick, ref }: { question: Question; value: string; onType: (text: string) => void; onPick?: () => void; ref?: Ref<HTMLTextAreaElement> }) {
  return (
    <textarea
      ref={ref}
      rows={1}
      className="question-other question-option-label"
      aria-label={`Your own answer to: ${question.question}`}
      placeholder="Something else…"
      value={value}
      onPointerDown={onPick}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.currentTarget.form?.requestSubmit();
      }}
      onChange={(e) => {
        onType(e.target.value);
        onPick?.();
      }}
    />
  );
}

/**
 * A question's options (one to pick, or several for multiSelect), then Something else, one more of them: its radio (or
 * checkbox), and what's typed in its words' place, no field of its own. Typing in it, or clicking into it, picks it (for one
 * choice, in place of the option picked); picking another option, or unpicking it, clears it.
 */
function Options({ question: q, chosen, pick, typed, type }: { question: Question; chosen: string[]; pick: (labels: string[]) => void; typed: string; type: (text: string) => void }) {
  const typedRef = useRef<HTMLTextAreaElement>(null);
  const toggle = (label: string, on: boolean) => {
    pick(on ? [...chosen, label] : chosen.filter((l) => l !== label));
    if (label === OTHER && !on) type("");
  };
  const choose = (label: string) => {
    pick([label]);
    if (label !== OTHER) type("");
  };
  /** Something else, picked as it's typed in or clicked into. */
  const own = () => !chosen.includes(OTHER) && pick(q.multiSelect ? [...chosen, OTHER] : [OTHER]);
  /** Its radio or checkbox clicked (not reached by the arrow keys): the cursor into its words. */
  const into = (e: MouseEvent) => e.detail > 0 && typedRef.current?.focus();
  const control = (label: string) =>
    q.multiSelect ? (
      <Checkbox.Root className="checkbox" checked={chosen.includes(label)} onCheckedChange={(on) => toggle(label, on === true)} onClick={label === OTHER ? into : undefined}>
        <Checkbox.Indicator><Check size={11} strokeWidth={3} /></Checkbox.Indicator>
      </Checkbox.Root>
    ) : (
      <RadioGroup.Item className="radio" value={label} onClick={label === OTHER ? into : undefined}><RadioGroup.Indicator className="radio-dot" /></RadioGroup.Item>
    );
  const options = [
    ...q.options.map((o) => (
      <label key={o.label} className="question-option">
        {control(o.label)}
        <span className="question-option-text">
          <span className="question-option-label">{o.label}</span>
          {o.description && <span className="question-option-description">{o.description}</span>}
        </span>
      </label>
    )),
    <div
      key={OTHER}
      className="question-option question-option-other"
      onPointerDown={(e) => {
        if (e.button !== 0 || e.target !== e.currentTarget) return;
        e.preventDefault();
        own();
        typedRef.current?.focus();
      }}
    >
      {control(OTHER)}
      <OtherAnswer ref={typedRef} question={q} value={typed} onType={type} onPick={own} />
    </div>,
  ];
  return q.multiSelect ? (
    <div className="question-options" role="group" aria-label={q.question}>{options}</div>
  ) : (
    <RadioGroup.Root className="question-options" aria-label={q.question} value={chosen.at(0) ?? ""} onValueChange={choose}>{options}</RadioGroup.Root>
  );
}

/** A tool call to allow: all of what it does (a plugin's, its input too); Allow, Always allow (a plugin's), Deny. */
function ApprovalStep({ ask, count, onDone }: { ask: AskOf<"approval">; count: string | null; onDone: () => void }) {
  const answer = (value: RequestAnswer) => {
    ask.answer(value);
    onDone();
  };
  const buttons = (
    <>
      <button type="submit" className="button primary">Allow</button>
      {ask.always && <button type="button" className="button" onClick={() => answer("always")}>Always allow</button>}
      <button type="button" className="button" onClick={() => answer(false)}>Deny</button>
    </>
  );
  return (
    <Shell about={ask.about} title={ask.outside ? <OutsideTitle {...ask.outside} /> : ask.title} count={count} onSubmit={() => answer(true)} buttons={buttons}>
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
function SecretStep({ ask, count, onDone }: { ask: AskOf<"secret">; count: string | null; onDone: () => void }) {
  const [value, setValue] = useState("");
  const team = ask.team?.trim();
  const [scope, setScope] = useState<KeyScope>(team ? ask.scope : "local");
  const answer = (given: RequestAnswer) => {
    ask.answer(given);
    onDone();
  };
  const save = () => value && answer({ value, scope });
  const buttons = (
    <>
      {scope === "shared" ? (
        <button type="button" className="button primary" disabled={!value} onClick={save}>Share</button>
      ) : (
        <button type="submit" className="button primary" disabled={!value}>Save</button>
      )}
      <button type="button" className="button" onClick={() => answer(null)}>Skip</button>
    </>
  );
  // Enter in the password field can save locally. Sharing requires activating Share.
  return (
    <Shell about={ask.about} title={ask.reason} count={count} onSubmit={() => scope === "local" && save()} buttons={buttons}>
      <input type="password" className="secret-input" aria-label={ask.name} placeholder={ask.name} value={value} autoComplete="off" spellCheck={false} onChange={(e) => setValue(e.target.value)} />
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

/** Answer here with Enter. An earlier version's question has no line of its own: the chat's input box answers it. */
function TextStep({ ask, count, onDone }: { ask: AskOf<"text">; count: string | null; onDone: () => void }) {
  const { send } = ask;
  return (
    <Shell about={ask.about} title={ask.what} count={count}>
      {send && (
        <textarea
          className="reply-field"
          aria-label="Reply"
          placeholder="Reply"
          rows={1}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            const typed = e.currentTarget.value.trim();
            if (!typed) return;
            send(typed);
            onDone();
          }}
        />
      )}
    </Shell>
  );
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
    case "text":
      return { kind: "text", key, about: request.reviewer ?? "Waiting for you", what: request.what, send: answer };
    case "env":
      return { ...request, kind: "secret", key, about: request.reviewer, answer };
    case "approval": {
      const always = request.always === true;
      const { outside } = request;
      if (!part) return { kind: "approval", key, ...backgroundCall(request), title: request.action ?? request.summary, input: request.input, always, outside, answer };
      const [icon, title] = describeCall(part, "whole", request);
      const input = request.input ?? (always ? inputText(part) : undefined);
      return { kind: "approval", key, icon, title: request.action ?? title, input, always, outside, answer };
    }
  }
}

/** Waiting for you: an earlier version's last reply ended with ask_user_text and nothing has been said since. */
export function waitingAsk(log: UIMessage[], replying: boolean): Ask[] {
  const waiting = replying ? null : waitingFor(log);
  return waiting ? [{ kind: "text", about: "Waiting for you", ...waiting }] : [];
}
