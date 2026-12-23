import type { ReactNode } from "react";

interface NoticeProps {
  icon: ReactNode;
  title: string;
  detail: string;
  label?: string;
  children: ReactNode;
}

/** A single action in place of the composer or below a reply, aligned with its edges. */
export function Notice({ icon, title, detail, label = title, children }: NoticeProps) {
  return (
    <div className="notice" role="group" aria-label={label}>
      {icon}
      <div className="notice-words">
        <p className="notice-title">{title}</p>
        <p className="notice-detail">{detail}</p>
      </div>
      {children}
    </div>
  );
}
