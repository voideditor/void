import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import { AlertDialog, DropdownMenu } from "radix-ui";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { DialogClose } from "./ui/DialogClose";

/**
 * `action`: the button that goes ahead, red if `danger`; `cancel`, the one that doesn't (Cancel, unless it says otherwise).
 * `cancelOnBackdrop`: a click outside replaces the footer Cancel. The header × takes its initial focus.
 * `typed`: what's to be typed first, as GitHub has it for what can't be undone: its action's off till it's typed exactly.
 * `choices`: its action a menu of them, opening as it's pointed at or clicked; one picked is the answer (useChoose).
 * `also`: a second way to go ahead, a plain button before its action: useChoose answers "also" for it, and
 * "action" for its action.
 */
export interface Confirmation {
  title: string;
  description: ReactNode;
  action: string;
  danger?: boolean;
  cancel?: string;
  cancelOnBackdrop?: boolean;
  typed?: string;
  choices?: { value: string; label: string }[];
  also?: string;
}

/** Resolves true if its action was chosen. */
export type Confirm = (question: Confirmation) => Promise<boolean>;
/** Resolves with the choice picked from its action's menu, or "also" or "action" (`also`); null, if none was. */
export type Choose = (question: Confirmation & ({ choices: { value: string; label: string }[] } | { also: string })) => Promise<string | null>;

const ConfirmContext = createContext<Confirm>(async () => false);
const ChooseContext = createContext<Choose>(async () => null);
export const useConfirm = () => useContext(ConfirmContext);
export const useChoose = () => useContext(ChooseContext);

// The browser, a view of its own drawn over the app, hides while it's open, or it would hide the dialog.
const ConfirmingContext = createContext(false);
export const useConfirming = () => useContext(ConfirmingContext);

/** Its action as a menu of its choices, at the dialog's right, the menu lined up with it: pointed at or clicked, it opens. */
function ChoicesAction({ question, onPick }: { question: Confirmation; onPick: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className={clsx("button", question.danger ? "danger" : "primary")} onPointerEnter={() => setOpen(true)}>
          {question.action}
          <ChevronDown size={12} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu alert-menu" align="end" sideOffset={4}>
          {question.choices?.map((c) => (
            <DropdownMenu.Item key={c.value} className="menu-item" onSelect={() => onPick(c.value)}>
              <span className="label">{c.label}</span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** What's to be typed first (`typed`), in the alert's body: its name over it, the field taking the focus; Enter, once it's right, goes ahead. */
function TypedField({ typed, value, onChange, onDone }: { typed: string; value: string; onChange: (value: string) => void; onDone: () => void }) {
  return (
    <div className="alert-body">
      <label className="field">
        <span className="field-name">Type “{typed}” to confirm</span>
        <input
          className="input"
          value={value}
          autoFocus
          spellCheck={false}
          aria-label={`Type ${typed} to confirm`}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && value === typed && onDone()}
        />
      </label>
    </div>
  );
}

/** Optional Cancel and secondary action, followed by the primary action or its menu of choices. */
function AlertButtons({ question, ready, onAnswer }: { question: Confirmation; ready: boolean; onAnswer: (answer: boolean | string) => void }) {
  return (
    <div className="alert-buttons">
      {!question.cancelOnBackdrop && <AlertDialog.Cancel className="button">{question.cancel ?? "Cancel"}</AlertDialog.Cancel>}
      {question.also && (
        <AlertDialog.Action className="button" onClick={() => onAnswer("also")}>
          {question.also}
        </AlertDialog.Action>
      )}
      {question.choices ? (
        <ChoicesAction question={question} onPick={onAnswer} />
      ) : (
        <AlertDialog.Action className={clsx("button", question.danger ? "danger" : "primary")} disabled={!ready} onClick={() => onAnswer(question.also ? "action" : true)}>
          {question.action}
        </AlertDialog.Action>
      )}
    </div>
  );
}

/** Asks the user something in the app's own dialog, one question at a time. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState<Confirmation | null>(null);
  const [typed, setTyped] = useState("");
  const settle = useRef<((answer: boolean | string) => void) | null>(null);
  const ask = useCallback(
    (next: Confirmation) =>
      new Promise<boolean | string>((resolve) => {
        settle.current?.(false); // a newer question replaces an unanswered one
        settle.current = resolve;
        setTyped("");
        setQuestion(next);
      }),
    [],
  );
  const confirm = useCallback<Confirm>(async (next) => (await ask(next)) === true, [ask]);
  const choose = useCallback<Choose>(async (next) => {
    const answer = await ask(next);
    return typeof answer === "string" ? answer : null;
  }, [ask]);
  const answer = (yes: boolean | string) => {
    settle.current?.(yes);
    settle.current = null;
    setQuestion(null);
  };
  const ready = !question?.typed || typed === question.typed;
  const cancel = () => answer(false);
  return (
    <ConfirmContext.Provider value={confirm}>
      <ChooseContext.Provider value={choose}>
        <ConfirmingContext.Provider value={question !== null}>{children}</ConfirmingContext.Provider>
      </ChooseContext.Provider>
      <AlertDialog.Root open={question !== null} onOpenChange={(open) => !open && cancel()}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="overlay alert-overlay" onClick={question?.cancelOnBackdrop ? cancel : undefined} />
          <AlertDialog.Content className="alert">
            <AlertDialog.Title className="alert-title">{question?.title}</AlertDialog.Title>
            <AlertDialog.Description className="alert-description">{question?.description}</AlertDialog.Description>
            {question?.typed && <TypedField typed={question.typed} value={typed} onChange={setTyped} onDone={() => answer(true)} />}
            {question && <AlertButtons question={question} ready={ready} onAnswer={answer} />}
            {question?.cancelOnBackdrop ? <AlertDialog.Cancel asChild><DialogClose /></AlertDialog.Cancel> : <DialogClose onClick={cancel} />}
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </ConfirmContext.Provider>
  );
}
