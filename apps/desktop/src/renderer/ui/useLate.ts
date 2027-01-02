import { useEffect, useState } from "react";

/** Whether something's been waited on long enough to say so (docs/design.md, Page loading): most waits are over sooner. */
export function useLate(waiting: boolean): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setLate(true), 400);
    return () => {
      window.clearTimeout(timer);
      setLate(false);
    };
  }, [waiting]);
  return waiting && late;
}
