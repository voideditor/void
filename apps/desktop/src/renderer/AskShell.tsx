import type { FormEvent, ReactNode } from "react";
import { AskFoot, AskHead } from "./AskPager";

interface ShellProps {
  /** What it waits on the user for, over its box: Needs an answer, Needs your permission, Needs a key. */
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
