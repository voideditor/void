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

// Reviewers start, pass from top to bottom, then the change lights up as ready to merge.
const BEATS = [250, 1400, 2100, 2800, 3300];

const WORDS: [MarkState, string][] = [
  ["running", "Reviewing"],
  ["passed", "Passed"],
];

export default function ReviewDemo() {
  const ref = useRef<HTMLDivElement>(null);
  const { alive, beat } = useBeats(ref, BEATS);
  const passed = reviewers.map((_, i) => beat >= 2 + i);
  const joined = passed.some(Boolean);
  const ready = beat >= 5;
  return (
    <div
      ref={ref}
      className={styles.panel}
      data-alive={alive || undefined}
      role="img"
      aria-label="Three reviewer agents check commit f87db24, Stabilize orbits at high speeds. Code quality, UI quality and Flash pass in turn, and the change is ready to merge."
    >
      <div className={styles.diagram} data-joined={joined || undefined} aria-hidden="true">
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
        <div className={styles.merge} data-on={ready || undefined}>
          <LuGitMerge />
          <span>Ready</span>
        </div>
      </div>
    </div>
  );
}

/**
 * The lines from the commit out to the three reviewers (or, `join`, from them on to the merge): gray; over each, lit once it's
 * carried something (`lit`), and over where they're one, lit as they start (`trunk`; on to the merge, when the first reviewer passes).
 */
function Branches({ lit, trunk, join = false }: { lit: boolean[]; trunk: boolean; join?: boolean }) {
  const paths = ["C84 60 76 1 124 1 H160", "H160", "C84 60 76 119 124 119 H160"];
  return (
    <svg className={join ? `${styles.branches} ${styles.join}` : styles.branches} viewBox="0 0 160 120" preserveAspectRatio="none" fill="none">
      <path d={`M0 60 H36 ${paths.map((rest) => `M36 60 ${rest}`).join(" ")}`} vectorEffect="non-scaling-stroke" />
      {paths.map((rest, i) => (
        <path key={rest} className={styles.lit} d={`M36 60 ${rest}`} vectorEffect="non-scaling-stroke" data-on={lit[i] || undefined} />
      ))}
      <path className={styles.lit} d="M0 60 H36" vectorEffect="non-scaling-stroke" data-on={trunk || undefined} />
    </svg>
  );
}
