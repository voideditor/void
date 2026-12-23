import type { FormEvent, ReactNode } from "react";

interface ShellProps {
  about?: string | undefined;
  title: ReactNode;
  count: string | null;
  /** Enter in a field. For actions this sends only the typed reply. */
  onSubmit?: () => void;
  buttons?: ReactNode;
  children?: ReactNode;
}

/**
 * A step of an agent's asks (docs/design.md, Asks): what it's about, its question or line, what answers it; under it its
 * buttons at its left (its main one first), how far along at its right.
 */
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
