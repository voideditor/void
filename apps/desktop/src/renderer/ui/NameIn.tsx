import clsx from "clsx";
import { useState } from "react";
import { useShown } from "../kept";

/** Keep the first line in place until it has faded out, then fade in the model's title. */
export function NameIn({ id, text, className }: { id: string; text: string; className: string }) {
  const visible = useShown();
  const [name, setName] = useState({ id, text, entering: false });
  const leaving = name.text !== text;
  // Switching tasks and updating a hidden board should both show the current title immediately.
  if (name.id !== id || ((leaving || name.entering) && (!visible || matchMedia("(prefers-reduced-motion: reduce)").matches))) {
    setName({ id, text, entering: false });
  }
  return (
    <span className={clsx(className, leaving ? "name-out" : name.entering && "name-in")} onAnimationEnd={() => setName({ id, text, entering: leaving })}>
      {name.text}
    </span>
  );
}
