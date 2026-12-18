import { useEffect, useState } from "react";

/** A time taken, as a stopwatch says it: 14s, 11m 14s, 1h 2m. */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  if (s < 60) return `${s}s`;
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** How long it's been at it, as a stopwatch says it (`elapsed`), in `className`. Shown from when it began, it ticks each second. */
export function Stopwatch({ since, className }: { since: number | undefined; className: string }) {
  const [now, setNow] = useState(Date.now);
  // Not known yet (a reply's, till the main process says): from when it showed.
  const [shown] = useState(Date.now);
  const start = since ?? shown;
  // Each second as it turns from its start (the one known now), not from when it showed.
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      timer = window.setTimeout(() => {
        setNow(Date.now());
        tick();
      }, 1000 - ((Date.now() - start) % 1000));
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [start]);
  return <span className={className}>{elapsed(Math.max(0, now - start))}</span>;
}
