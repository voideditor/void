import type { UIMessage } from "ai";
import { ArrowUpRight, Check, Hourglass, KeyRound, MessageCircle, MessageCircleQuestion, Minus, UserRound, UsersRound, type LucideIcon } from "lucide-react";
import { Checkbox, RadioGroup } from "radix-ui";
import { useRef, useState, type Dispatch, type FormEvent, type MouseEvent, type ReactNode, type Ref, type SetStateAction } from "react";
import { waitingFor, type Item } from "../shared/specState";
import { isActionQuestion, isConfirmation, type EnvRequest, type KeyScope, type MessagePermission, type Question, type QuestionRequest, type RequestAnswer, type UserRequest } from "../shared/types";
import { SendMessage } from "./ChatMessage";
import { useConnectGitHub, WHY } from "./ConnectGitHub";
import { Markdown } from "./Markdown";
import { ReplyField, type Reply } from "./Requests";
import { Tip } from "./Tip";
import { backgroundCall, describeCall, inputText, isRecord, type OnAnswer, type Part } from "./ToolCall";
import "./Asks.css";

/** What an agent asked the user and waits on them for (docs/design.md, Asks), and what answers it; `about`, what it's about, where nothing around it says. */
export type Ask = { key: string; about?: string | undefined } & (
  | ((QuestionRequest | MessagePermission) & { answer: (answer: RequestAnswer) => void })
  | { kind: "approval"; icon: LucideIcon; title: string; input?: string | undefined; always: boolean; answer: (answer: RequestAnswer) => void }
  | (Omit<EnvRequest, "kind"> & { kind: "secret"; answer: (answer: RequestAnswer) => void })
  | { kind: "text"; what: string; message?: string | undefined; send?: Reply | undefined }
);

type AskOf<K extends Ask["kind"]> = Extract<Ask, { kind: K }>;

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
function Shell({ about, title, count, onSubmit, buttons, children }: ShellProps) {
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

/** Only an explicit choice confirms an action, even if the user types the same words in Something else. */
function submission(ask: QuestionRequest, answers: Answers, keys: string[]): RequestAnswer {
  const picked = answers.picked[keys[0] ?? ""]?.[0];
  if (isConfirmation(ask) && picked && picked !== OTHER) return picked === ask.questions[0]?.options[0]?.label;
  const entries = ask.questions.flatMap((q, i) => {
    const answer = answerOf(answers, keys[i] ?? "");
    return answer ? [[q.question, answer] as const] : [];
  });
  return entries.length ? Object.fromEntries(entries) : null;
}

/** Both layouts submit through the same permission checks. Only a button click or an explicit option pick can confirm. */
function QuestionStep({ ask, index, count, answers, setAnswers, onNext, onDone }: { ask: AskOf<"questions">; index: number } & Omit<ShownProps, "step">) {
  const connect = useConnectGitHub();
  const [connecting, setConnecting] = useState(false);
  const keys = ask.questions.map((_, i) => `${ask.key}:${i}`);
  const key = keys[index] ?? "";
  const question = ask.questions[index];
  const send = async (result: Answers) => {
    if (connecting) return;
    const value = submission(ask, result, keys);
    if (value === true && (ask.confirm === "create_pr" || ask.confirm === "merge_pr")) {
      setConnecting(true);
      const connected = await connect(ask.confirm === "create_pr" ? WHY.createPr : WHY.mergePr, "cli");
      setConnecting(false);
      if (!connected) return;
    }
    ask.answer(value);
    onDone();
  };
  if (!question) return null;
  const type = (text: string) => setAnswers((all) => ({ ...all, typed: { ...all.typed, [key]: text } }));
  const typed = answers.typed[key] ?? "";
  if (isActionQuestion(ask)) {
    const choose = (label: string) => void send({ picked: { [key]: [label] }, typed: answers.typed });
    const buttons = (
      <>
        <div className="question-actions">
          {question.options.map(({ label }, i) => (
            <button key={label} type="button" className={i === 0 ? "button primary" : "button"} disabled={connecting} onClick={() => choose(label)}>{label}</button>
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
    void send(result);
  };
  const buttons = (
    <>
      <button type="submit" className="button primary" disabled={!ready || connecting}>{next ? "Next" : "Submit"}</button>
      <button type="button" className="button" disabled={connecting} onClick={() => go(true)}>Skip</button>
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
    <Shell about={ask.about} title={ask.title} count={count} onSubmit={() => answer(true)} buttons={buttons}>
      {ask.input !== undefined && <pre className="code asks-input">{ask.input}</pre>}
    </Shell>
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

/** What it waits for, in their own words: its few words, all of it (a spec's), and a line to reply on; none where the input box answers it. */
function TextStep({ ask, count, onDone }: { ask: AskOf<"text">; count: string | null; onDone: () => void }) {
  const { send } = ask;
  return (
    <Shell about={ask.about} title={ask.what} count={count}>
      {ask.message && <Markdown text={ask.message} />}
      {send && <ReplyField onSend={(text) => send(text).then(onDone)} />}
    </Shell>
  );
}

/** A request of main's as an ask: questions, a secret, or a tool call to allow, with all of what it does (a background agent's, in words). */
export function requestAsk(request: UserRequest, part: Part | undefined, onAnswer: OnAnswer): Ask {
  const answer = (value: RequestAnswer) => onAnswer(request.id, value);
  const { id: key } = request;
  switch (request.kind) {
    case "message":
    case "questions":
      return { ...request, key, about: request.reviewer, answer };
    case "env":
      return { ...request, kind: "secret", key, about: request.reviewer, answer };
    case "approval": {
      const always = request.always === true;
      if (!part) return { kind: "approval", key, ...backgroundCall(request), title: request.summary, always, answer };
      // A command can include Void attribution added after the model supplied its arguments.
      const command = request.tool === "bash" || request.tool === "run_in_terminal" ? request.summary : undefined;
      const [icon, title] = describeCall(part, "whole", command);
      return { kind: "approval", key, icon, title, input: always ? inputText(part) : undefined, always, answer };
    }
  }
}

/** What a spec's agent asked about an item and waits on (ask_user_options, ask_user_text), answered with a message about it (`send`). */
export function specAsks(item: Item, send: Reply, about?: string): Ask[] {
  return item.awaiting.flatMap((f): Ask[] => {
    if (f.kind === "options") {
      const said = (value: RequestAnswer) => {
        if (!isRecord(value)) return "Skipped.";
        const given: Record<string, string> = value;
        return f.questions.map(({ question }) => `${question} ${given[question] ?? "[skipped]"}`).join("\n");
      };
      return [{ kind: "questions", key: f.key, about, layout: f.layout, questions: f.questions, answer: (value) => void send(said(value)).catch(() => {}) }];
    }
    return f.kind === "ask" ? [{ kind: "text", key: f.key, about, what: f.what, message: f.message, send }] : [];
  });
}

/**
 * Chat mode's Waiting for you: what the last reply ended with (ask_user_text), while nothing's been said since; the input box
 * answers it. A spec's is its item's (`items`), as is an earlier version's, which named none but its newest message.
 */
export function waitingAsk(log: UIMessage[], replying: boolean, items: Item[]): Ask[] {
  const waiting = replying ? null : waitingFor(log);
  if (!waiting || items.some((item) => item.awaiting.some((f) => f.key === waiting.key))) return [];
  return [{ kind: "text", key: waiting.key, about: "Waiting for you", what: waiting.what }];
}
