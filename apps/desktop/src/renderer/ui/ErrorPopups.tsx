import clsx from "clsx";
import { CircleAlert, RotateCw, X } from "lucide-react";
import { Toast } from "radix-ui";
import { useEffect, useId, useRef, useSyncExternalStore } from "react";
import { errorMessage } from "../api";
import { followLink, reachLink, settingsWordsIn } from "../settingsLinks";

/**
 * What went wrong, a small popup at the window's top right: what failed, why, and Retry where trying again can help. It stays
 * till it's closed, or what failed is gone; the same one again doesn't stack; past three, the oldest go.
 */
interface Popup {
  id: string;
  title: string;
  message: string;
  retry: (() => void) | null;
  /** What can be done about it, each a button, the main one last, filled, as an ask's are. */
  actions?: readonly PopupAction[];
  /** Closed by the user: its ×. */
  onClose: (() => void) | null;
  open: boolean;
}

export interface PopupAction { label: string; run: () => void }

const MOST = 3;
let popups: readonly Popup[] = [];
const listeners = new Set<() => void>();
const timers = new Map<string, number>();

const set = (next: readonly Popup[]) => {
  popups = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function close(ids: string[]) {
  set(popups.map((p) => (ids.includes(p.id) ? { ...p, open: false } : p)));
  for (const id of ids) {
    window.clearTimeout(timers.get(id));
    const removal = window.setTimeout(() => {
      timers.delete(id);
      set(popups.filter((p) => p.id !== id || p.open));
    }, 300);
    timers.set(id, removal);
  }
}

function put(popup: Omit<Popup, "open">) {
  window.clearTimeout(timers.get(popup.id));
  timers.delete(popup.id);
  if (popups.some((p) => p.id === popup.id)) return set(popups.map((p) => (p.id === popup.id ? { ...popup, open: true } : p)));
  const open = popups.filter((p) => p.open);
  close(open.slice(0, Math.max(0, open.length - (MOST - 1))).map((p) => p.id));
  set([...popups, { ...popup, open: true }]);
}

const dismiss = (id: string) => popups.some((p) => p.id === id && p.open) && close([id]);

export function showError(title: string, error: unknown) {
  showErrorTill(title, error);
}

/** One whose reason can be over before the user closes it: what it returns closes it. `id`: whose it is, where another's could say the same. */
export function showErrorTill(title: string, error: unknown, { id: own, actions }: { id?: string; actions?: readonly PopupAction[] } = {}): () => void {
  const message = errorMessage(error);
  const id = own ?? `${title}\n${message}`;
  put({ id, title, message, retry: null, ...(actions && { actions }), onClose: null });
  return () => void dismiss(id);
}

/** What failed, logged, and shown unless it was called off (an abort). */
export function report(err: unknown) {
  console.error(err);
  if (!(err instanceof Error && err.name === "AbortError")) showError("Couldn’t do that", err);
}

/**
 * An error that stands (a load that failed): its popup while it does, with Retry if `retry`. Closed, it stays closed till it
 * fails again (a new error), so what's polled stops polling while it fails. `shared`: one popup for the places that show it.
 */
export function useErrorPopup(error: unknown, title: string, retry?: () => void, shared?: string) {
  const own = useId();
  const id = shared ?? own;
  const message = error === null || error === undefined || error === "" ? null : errorMessage(error);
  const closed = useRef<unknown>(undefined);
  const retrying = useRef(retry);
  useEffect(() => {
    retrying.current = retry;
  });
  const canRetry = !!retry;
  useEffect(() => {
    if (message === null) {
      closed.current = undefined;
      return;
    }
    if (closed.current === error) return;
    put({ id, title, message, retry: canRetry ? () => retrying.current?.() : null, onClose: () => (closed.current = error) });
  }, [error, message, title, canRetry, id]);
  useEffect(() => (message === null ? undefined : () => void dismiss(id)), [message, id]);
}

/**
 * Why it failed, its words that send the user to a place in Settings a link there ("Sign in again in Settings › Providers.":
 * the agent's Sign in), as any link into Settings goes (docs/design.md, Lit). The popup stays, for Retry once that's done.
 */
export function Said({ message }: { message: string }) {
  const to = settingsWordsIn(message);
  if (!to) return message;
  return (
    <>
      {message.slice(0, to.at)}
      <button type="button" className="link" onClick={() => followLink(to.link)} onPointerEnter={reachLink} onFocus={reachLink}>
        {to.words}
      </button>
      {message.slice(to.at + to.words.length)}
    </>
  );
}

export function ErrorPopups() {
  const shown = useSyncExternalStore(subscribe, () => popups);
  return (
    <Toast.Provider label="Error">
      {shown.map(({ id, title, message, retry, actions, onClose, open }) => (
        <Toast.Root
          key={id}
          className="error-popup"
          open={open}
          duration={Infinity}
          // Clickable over a dialog opened after it, which would turn it off with the rest of the window. Going (faded, till it's
          // taken away), never: what's under it takes a click or a dropped folder at once.
          style={{ pointerEvents: open ? "auto" : "none" }}
          // Never swiped away, so a drag over its words selects them: Radix's swipe, which nothing turns off, goes by the
          // pointer's moves, and skips one called off; the browser selects on regardless.
          onPointerMove={(event) => event.preventDefault()}
          onOpenChange={(next) => {
            if (next) return;
            onClose?.();
            dismiss(id);
          }}
        >
          <CircleAlert size={14} className="error-popup-icon" />
          <div className="error-popup-text">
            <Toast.Title className="error-popup-title">{title}</Toast.Title>
            {message && (
              <Toast.Description className="error-popup-message">
                <Said message={message} />
              </Toast.Description>
            )}
            {retry && (
              <button
                type="button"
                className="button small error-popup-retry"
                onClick={() => {
                  dismiss(id);
                  retry();
                }}
              >
                <RotateCw size={13} />
                Retry
              </button>
            )}
            {actions && (
              <div className="error-popup-actions">
                {actions.map(({ label, run }, i) => (
                  <button key={label} type="button" className={clsx("button small", i === actions.length - 1 && "primary")} onClick={() => (dismiss(id), run())}>{label}</button>
                ))}
              </div>
            )}
          </div>
          <Toast.Close className="icon-button small error-popup-close" aria-label="Close">
            <X size={14} />
          </Toast.Close>
        </Toast.Root>
      ))}
      <Toast.Viewport className="error-popups" />
    </Toast.Provider>
  );
}
