import { ChevronRight } from "lucide-react";

/** The shared icon size keeps the visible spacing in .crumb-sep the same in bars and inline. */
export function CrumbSeparator() {
  return <ChevronRight size={14} className="crumb-sep" aria-hidden />;
}
