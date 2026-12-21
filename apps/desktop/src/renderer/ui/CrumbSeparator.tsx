import { ChevronRight } from "lucide-react";

/** Inline preview links size this to match the 12px window icon. */
export function CrumbSeparator() {
  return <ChevronRight size={14} className="crumb-sep" aria-hidden />;
}
