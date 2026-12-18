"use client";

import { useRef } from "react";
import { LuAudioLines, LuCircleArrowUp, LuMessageSquare } from "react-icons/lu";
import { useBeats } from "./alive";
import card from "./team-card.module.css";
import styles from "./dictation-demo.module.css";

const reply = "Add a test for an expired reset link.";
const words = reply.split(" ");
// Start the meter, reveal the words, then confirm the last one.
const BEATS = [0, ...words.map((_, i) => 420 + i * 310), 420 + words.length * 310];

export default function DictationDemo() {
  const ref = useRef<HTMLDivElement>(null);
  const { alive, beat } = useBeats(ref, BEATS);
  const listening = beat > 0 && beat < BEATS.length;
  const count = beat - 1;
  return (
    <div
      ref={ref}
      className={`${card.card} ${card.visual}`}
      role="img"
      data-phase={!beat ? "idle" : listening ? "listening" : "ready"}
      data-alive={alive || undefined}
      aria-label={`In a chat about login tests, a developer dictates “${reply}” The draft appears word by word beside the voice icon.`}
    >
      <div className={card.pane} aria-hidden="true">
        <div className={card.header}>
          <LuMessageSquare /> Login tests
        </div>
        <div className={card.chat}>
          <div className={card.bubble}>How did the login tests go?</div>
          <div>All 12 passed. We haven’t tested password resets yet.</div>
          <div className={`${card.composer} ${styles.draft}`}>
            <div className={styles.text}>
              {words.map((word, i) => (
                <span key={i} data-shown={i < count || undefined} data-pending={i === count - 1 || undefined}>{word} </span>
              ))}
              {count <= 0 && <span className={styles.placeholder}>{listening ? "Listening…" : "Reply"}</span>}
            </div>
            {listening ? <span className={styles.meter}><i /><i /><i /><i /><i /></span> : <LuAudioLines size={18} />}
            <LuCircleArrowUp size={21} />
          </div>
        </div>
      </div>
    </div>
  );
}
