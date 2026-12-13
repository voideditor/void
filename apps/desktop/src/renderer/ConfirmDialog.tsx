import clsx from "clsx";
import { AlertDialog } from "radix-ui";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

/** `action`: the button that goes ahead, red if `danger`; `cancel`, the one that doesn't (Cancel, unless it says otherwise). */
export interface Confirmation {
  title: string;
  description: string;
  action: string;
  danger?: boolean;
  cancel?: string;
}

/** Resolves true if its action was chosen. */
export type Confirm = (question: Confirmation) => Promise<boolean>;

const ConfirmContext = createContext<Confirm>(async () => false);
export const useConfirm = () => useContext(ConfirmContext);

// The browser, a view of its own drawn over the app, hides while it's open, or it would hide the dialog.
const ConfirmingContext = createContext(false);
export const useConfirming = () => useContext(ConfirmingContext);

/** Asks the user something in the app's own dialog, one question at a time. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState<Confirmation | null>(null);
  const settle = useRef<((yes: boolean) => void) | null>(null);
  const confirm = useCallback<Confirm>(
    (next) =>
      new Promise((resolve) => {
        settle.current?.(false); // a newer question replaces an unanswered one
        settle.current = resolve;
        setQuestion(next);
      }),
    [],
  );
  const answer = (yes: boolean) => {
    settle.current?.(yes);
    settle.current = null;
    setQuestion(null);
  };
  return (
    <ConfirmContext.Provider value={confirm}>
      <ConfirmingContext.Provider value={question !== null}>{children}</ConfirmingContext.Provider>
      {/* Escape and Cancel answer no; clicking outside does nothing. */}
      <AlertDialog.Root open={question !== null} onOpenChange={(open) => !open && answer(false)}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="overlay alert-overlay" />
          <AlertDialog.Content className="alert">
            <AlertDialog.Title className="alert-title">{question?.title}</AlertDialog.Title>
            <AlertDialog.Description className="alert-description">{question?.description}</AlertDialog.Description>
            <div className="alert-buttons">
              <AlertDialog.Cancel className="button">{question?.cancel ?? "Cancel"}</AlertDialog.Cancel>
              <AlertDialog.Action className={clsx("button", question?.danger ? "danger" : "primary")} onClick={() => answer(true)}>
                {question?.action}
              </AlertDialog.Action>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </ConfirmContext.Provider>
  );
}
