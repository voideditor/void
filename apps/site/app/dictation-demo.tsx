"use client";

import { useRef } from "react";
import { LuAudioLines, LuCircleArrowUp, LuLockKeyhole, LuOption, LuPlay, LuSquarePen } from "react-icons/lu";
import { useIllustration } from "./alive";
import card from "./team-card.module.css";
import styles from "./dictation-demo.module.css";

// Simulated speech only. Zero words means the composer is listening, with one last beat to confirm the final word.
const task = "Add a test for guest checkout with a missing ZIP code.";
const words = task.split(" ");
const steps = [450, 980, 1200, 1420, 1710, 1940, 2290, 2760, 2950, 3140, 3590, 3860, 4360]
  .map((ms, count) => [ms, count] as const);
const peaks = [
  5, 9, 15, 10, 24, 33, 16, 9, 12, 7, 19, 41, 60, 42, 26, 38, 16, 10, 17, 32, 23, 13,
  19, 43, 78, 62, 95, 70, 36, 51, 35, 14, 8, 17, 10, 28, 47, 66, 51, 31, 15, 23, 14,
  7, 17, 13, 25, 46, 63, 40, 18, 28, 15, 8, 14, 23, 17, 11, 6, 9, 5,
];

export default function DictationDemo() {
  const ref = useRef<HTMLDivElement>(null);
  const count = useIllustration(ref, steps, -1, words.length + 1);
  const listening = count >= 0 && count <= words.length;
  const phase = count < 0 ? "idle" : listening ? "listening" : "ready";
  return (
    <div
      ref={ref}
      className={`${card.card} ${card.visual}`}
      role="img"
      data-phase={phase}
      data-alive={count >= 0 || undefined}
      aria-label={`Pressing Option V starts on-device dictation. The words “${task}” appear in a new task, ready to edit or send.`}
    >
      <div className={card.pane} aria-hidden="true">
        <div className={card.header}>
          <LuSquarePen /> New task
          <span className={styles.shortcut}><kbd><LuOption /></kbd><kbd>V</kbd></span>
        </div>
        <div className={styles.speech}>
          <div className={styles.wave}>
            {peaks.map((height, i) => (
              <i key={i} style={{ height: height + "%" }} data-spoken={i < peaks.length * count / words.length || undefined} />
            ))}
          </div>
          <div className={styles.status}>
            {listening ? <><LuAudioLines /> Listening…</> : <><LuLockKeyhole /> Audio stays on your Mac</>}
          </div>
        </div>
        <div className={`${card.composer} ${styles.draft}`}>
          <div className={styles.text}>
            {words.map((word, i) => (
              <span key={i} data-shown={i < count || undefined} data-pending={i === count - 1 || undefined}>{word} </span>
            ))}
            {count <= 0 && <span className={styles.placeholder}>{listening ? "Listening…" : "New task"}</span>}
          </div>
          <div className={styles.controls}>
            <LuPlay size={13} /> Session
            {listening ? <span className={styles.meter}><i /><i /><i /><i /><i /></span> : <LuAudioLines size={18} />}
            <LuCircleArrowUp size={21} />
          </div>
        </div>
      </div>
    </div>
  );
}
