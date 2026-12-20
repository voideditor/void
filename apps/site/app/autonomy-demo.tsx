"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useBeats } from "./alive";
import { StatusMark, StatusWords, type MarkState } from "./status-mark";
import styles from "./autonomy-demo.module.css";
import card from "./team-card.module.css";

/** The levels, picked in the window's title bar: how far the agent goes by itself. */
const LEVELS = ["Manual", "Auto-push", "Auto-merge"];

/**
 * Its beats as it comes to life, the levels picked in turn: Auto-push picked (1), the agent pushes (2: pushed, and the merge
 * waits for you); Auto-merge picked (3), it merges (4: merged). Till then, at Manual, it's committed, its reviewers have
 * passed, and the push waits for you.
 */
const BEATS = [900, 1900, 3100, 4100];

/**
 * A level picked by a click: the agent's run at it, from the start (ms after the click): it commits (1, 2), its reviewers
 * review and pass (2, 3); then the push, and the merge after it, as far as the level lets it go by itself.
 */
const RUN = [0, 550, 1400, 2150, 2950];

/** The agent's steps, each with its words for where it is, in the order they come. */
const STEPS: { name: string; words: [MarkState, string][]; code?: boolean }[] = [
  {
    name: "Commit",
    words: [
      ["running", "Committing"],
      ["passed", "f87db24"],
    ],
    code: true,
  },
  {
    name: "Review",
    words: [
      ["running", "Reviewing"],
      ["passed", "3 reviewers passed"],
    ],
  },
  {
    name: "Push",
    words: [
      ["waiting", "Needs you"],
      ["running", "Pushing"],
      ["passed", "Pushed"],
    ],
  },
  {
    name: "Merge",
    words: [
      ["waiting", "Needs you"],
      ["running", "Merging"],
      ["passed", "Merged into main"],
    ],
  },
];

/** Where each step is as it comes to life (`beat`, BEATS). */
function touring(beat: number): MarkState[] {
  const push = beat >= 2 ? "passed" : beat >= 1 ? "running" : "waiting";
  const merge = beat >= 4 ? "passed" : beat >= 3 ? "running" : beat >= 2 ? "waiting" : "pending";
  return ["passed", "passed", push, merge];
}

/** Where each step is in a run at a picked level (`beat`, RUN): a step it may take by itself it takes, one it may not waits. */
function running(level: number, beat: number): MarkState[] {
  const step = (from: number, mine: boolean): MarkState => (beat <= from ? "pending" : !mine ? "waiting" : beat >= from + 2 ? "passed" : "running");
  return [step(0, true), step(1, true), step(2, level >= 1), beat > 3 && level >= 1 ? step(3, level >= 2) : "pending"];
}

/**
 * Auto-push: an agent's steps for a change, with the level picked over them. Coming to life, the levels are picked in turn:
 * at Manual it's committed and reviewed and waits for you to push; Auto-push, it pushes by itself and waits for you to merge;
 * Auto-merge, it merges. A level clicked, the agent's run at it from the start. The waiting dot stays orange even at rest.
 */
export default function AutonomyDemo() {
  const ref = useRef<HTMLDivElement>(null);
  const { alive, beat } = useBeats(ref, BEATS);
  const [picked, setPicked] = useState<{ level: number; beat: number } | null>(null);
  const timers = useRef<number[]>([]);
  const stop = () => timers.current.forEach(clearTimeout);
  const pick = (level: number) => {
    stop();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setPicked({ level, beat: RUN.length });
    setPicked({ level, beat: 0 });
    timers.current = RUN.map((at, i) => window.setTimeout(() => setPicked({ level, beat: i + 1 }), at));
  };
  // Left, back to how it comes to life.
  useEffect(() => {
    if (alive) return;
    stop();
    setPicked(null);
  }, [alive]);
  useEffect(() => stop, []);
  const level = picked ? picked.level : beat >= 3 ? 2 : beat >= 1 ? 1 : 0;
  const states = picked ? running(picked.level, picked.beat) : touring(beat);
  return (
    <div ref={ref} className={`${card.card} ${styles.autonomy}`} data-alive={alive || undefined}>
      <div className={styles.pane}>
        <div className={styles.levels} role="group" aria-label="Level of autonomy" style={{ "--level": level } as CSSProperties}>
          <i />
          {LEVELS.map((name, i) => (
            <button key={name} type="button" data-on={i === level || undefined} aria-pressed={i === level} onClick={() => pick(i)}>
              {name}
            </button>
          ))}
        </div>
        <div className={styles.steps} aria-live="polite">
          {STEPS.map(({ name, words, code }, i) => {
            const state = states[i]!;
            return (
              <div key={name} className={styles.step} data-state={state}>
                <StatusMark state={state} still={!alive} />
                <span className={styles.name}>{name}</span>
                <span className={code ? `${styles.detail} ${styles.code}` : styles.detail}>
                  <StatusWords state={state} words={words} />
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
