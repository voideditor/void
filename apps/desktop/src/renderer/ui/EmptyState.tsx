import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** Nothing to show in a pane: a line in its middle, the one button that would fill it under it, an icon over it if need be. */
export function EmptyState({ children, action, icon: Icon }: { children: ReactNode; action?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="empty-state">
      {Icon && <Icon size={24} />}
      <p>{children}</p>
      {action}
    </div>
  );
}
