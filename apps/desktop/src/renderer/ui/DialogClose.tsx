import { X } from "lucide-react";
import type { ComponentProps } from "react";

/** A dialog's always-visible close button. Its dialog supplies the dismissal behavior. */
export function DialogClose(props: ComponentProps<"button">) {
  return (
    <button type="button" className="icon-button dialog-close" aria-label="Close" {...props}>
      <X size={16} />
    </button>
  );
}
