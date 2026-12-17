"use client";

import { useRef } from "react";
import { LuGitCommitHorizontal, LuGitMerge } from "react-icons/lu";
import { useBeats } from "./alive";
import { BotRobot, type BotColor } from "./app-window";
import styles from "./review-demo.module.css";
import { StatusMark, StatusWords, type MarkState } from "./status-mark";

export const reviewers: { name: string; color: BotColor }[] = [
  { name: "Code quality", color: "blue" },
  { name: "UI quality", color: "purple" },
  { name: "Flash", color: "teal" },
];

/**
 * Its beats: the reviewers start (1); they pass, top to bottom (2, 3, 4), the last lighting its way on to the merge whole;
 * merged (5).
 */
const BEATS = [250, 1400, 2100, 2800, 3300];

const WORDS: [MarkState, string][] = [
  ["running", "Reviewing"],
  ["passed", "Passed"],
];

/**
 * Reviewer agents: a commit, the project's three reviewers, and the merge. Alive (alive.ts), the lines out to the reviewers
 * light as they start; each passes in turn, top to bottom, its line on to the merge lit as it does; once all have, merged.
 * One light for every line; the bots in their colors, a pass green, the merge purple.
 */
export default function ReviewDemo() {
  const ref = useRef<HTMLDivElement>(null);
  const { alive, beat } = useBeats(ref, BEATS);
  const passed = reviewers.map((_, i) => beat >= 2 + i);
  const joined = passed.every(Boolean);
  const merged = beat >= 5;
  return (
    <div
      ref={ref}
      className={styles.panel}
      data-alive={alive || undefined}
      role="img"
      aria-label="Three reviewer agents check commit f87db24, Stabilize orbits at high speeds. Code quality, UI quality and Flash pass in turn, and the change is merged."
    >
      <div className={styles.diagram} aria-hidden="true">
        <div className={styles.commit}>
          <div className={styles.details}>
            <LuGitCommitHorizontal size={20} />
            <code>f87db24</code>
            <span className={styles.added}>+71</span>
            <span className={styles.removed}>−12</span>
          </div>
          Stabilize orbits at high speeds
        </div>
        <Branches lit={reviewers.map(() => beat >= 1)} trunk={beat >= 1} />
        <div className={styles.reviewers}>
          <div className={styles.label}>Reviewer agents</div>
          {reviewers.map(({ name, color }, i) => {
            const state = passed[i] ? "passed" : "running";
            return (
              <div className={styles.row} key={name} data-passed={passed[i] || undefined}>
                <BotRobot className="aw-bot" data-color={color} size={22} />
                {name}
                <span className={styles.status}>
                  <StatusWords state={state} words={WORDS} />
                  <StatusMark state={state} still={!alive} />
                </span>
              </div>
            );
          })}
        </div>
        <Branches lit={passed} trunk={joined} join />
        <div className={styles.merge} data-on={merged || undefined} data-joined={joined || undefined}>
          <LuGitMerge />
          <span>Merged</span>
        </div>
      </div>
    </div>
  );
}

/**
 * The lines from the commit out to the three reviewers (or, `join`, from them on to the merge): gray; over each, lit once it's
 * carried something (`lit`), and over where they're one, lit as they start (`trunk`; on to the merge, once all have passed).
 */
function Branches({ lit, trunk, join = false }: { lit: boolean[]; trunk: boolean; join?: boolean }) {
  return (
    <svg className={join ? `${styles.branches} ${styles.join}` : styles.branches} viewBox="0 0 160 120" preserveAspectRatio="none" fill="none">
      {["C84 60 76 1 124 1 H160", "H160", "C84 60 76 119 124 119 H160"].map((rest, i) => (
        <g key={rest}>
          <path d={`M0 60 H36 ${rest}`} vectorEffect="non-scaling-stroke" />
          <path className={styles.lit} d={`M36 60 ${rest}`} vectorEffect="non-scaling-stroke" data-on={lit[i] || undefined} />
        </g>
      ))}
      <path className={styles.lit} d="M0 60 H36" vectorEffect="non-scaling-stroke" data-on={trunk || undefined} />
    </svg>
  );
}
