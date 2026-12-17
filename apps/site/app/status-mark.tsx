import styles from "./status-mark.module.css";

/** Where a check or a step is: not begun, running, passed, or waiting for you. */
export type MarkState = "pending" | "running" | "passed" | "waiting";

/**
 * A check's or a step's mark (review-demo.tsx, autonomy-demo.tsx): a faint ring; running, a short arc of it turning; passed,
 * the arc sweeping round to close it, green, and a tick drawing itself in; waiting for you, the ring orange. `still`, nothing
 * turns (its card not alive yet).
 */
export function StatusMark({ state, still = false }: { state: MarkState; still?: boolean }) {
  return (
    <svg className={styles.mark} data-state={state} data-still={still || undefined} viewBox="0 0 16 16" aria-hidden="true">
      <circle className={styles.track} cx="8" cy="8" r="6.25" />
      <circle className={styles.arc} cx="8" cy="8" r="6.25" pathLength="100" />
      <path className={styles.tick} d="M5.3 8.2 7.3 10.1 10.8 6.2" pathLength="1" />
      <circle className={styles.dot} cx="8" cy="8" r="1.75" />
    </svg>
  );
}

/**
 * Its words beside it, each state's in the order they come (`words`): the one now in its place, those gone above it and those
 * to come below, so each eases up and out as the next comes up into its place.
 */
export function StatusWords({ state, words }: { state: MarkState; words: [MarkState, string][] }) {
  const now = words.findIndex(([at]) => at === state);
  return (
    <span className={styles.words}>
      {words.map(([at, text], i) => (
        <span key={at} data-on={i === now || undefined} data-gone={(now >= 0 && i < now) || undefined} data-state={at}>
          {text}
        </span>
      ))}
    </span>
  );
}
