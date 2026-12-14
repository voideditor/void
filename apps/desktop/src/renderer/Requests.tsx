import { Check } from "lucide-react";
import { Checkbox, RadioGroup } from "radix-ui";
import { useState } from "react";
import type { Question, RequestAnswer } from "../shared/types";

/** Says something to the agent: a secret's card has a line to reply on, in place of Skip. */
export type Reply = (text: string) => Promise<void>;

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
export function Secret({ name, reason, onAnswer, onReply }: { name: string; reason: string; onAnswer: (answer: RequestAnswer) => void; onReply?: Reply | undefined }) {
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
