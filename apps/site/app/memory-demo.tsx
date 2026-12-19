"use client";

import { useRef, type CSSProperties } from "react";
import { LuBookOpen } from "react-icons/lu";
import { useBeats } from "./alive";
import { Avatar, ME, TEAMMATE } from "./app-window";
import styles from "./memory-demo.module.css";
import card from "./team-card.module.css";

const SIDES = [ME, TEAMMATE] as const;

const MEMORIES = [
  "Prices are in cents",
  "Packages use pnpm",
  "Dates use UTC",
  "Tests use Playwright",
  "Sessions last 7 days",
  "Refunds round up",
];

const ROWS = 4;

/** Each new memory appears in one window and reaches the other two beats later. */
const SYNCS = [
  { item: 4, from: 0, at: 1 },
  { item: 5, from: 1, at: 4 },
];

const BEATS = [400, 950, 1550, 2800, 3350, 3950, 5200];

export default function MemoryDemo() {
  const ref = useRef<HTMLDivElement>(null);
  const { alive, beat } = useBeats(ref, BEATS);
  const sync = (item: number) => SYNCS.find((s) => s.item === item);
  const shown = (item: number, side: number) => {
    const s = sync(item);
    return !s || beat >= (side === s.from ? s.at : s.at + 2);
  };
  const fresh = (item: number, side: number) => {
    const s = sync(item);
    return !!s && (side === s.from ? beat === s.at || beat === s.at + 1 : beat === s.at + 2);
  };
  return (
    <div
      ref={ref}
      className={card.card}
      data-alive={alive || undefined}
      role="img"
      aria-label={`New project memories sync automatically between ${ME} and ${TEAMMATE}.`}
    >
      <div className={styles.stack} aria-hidden="true">
        <div className={styles.sync}>
          {SIDES.map((name, side) => {
            const scrolled = MEMORIES.filter((_, item) => item >= ROWS && shown(item, side)).length;
            return (
              <div key={name} className={styles.pane}>
                <div className={styles.head}>
                  <Avatar name={name} />
                  {name}
                </div>
                <div className={styles.items}>
                  <div className={styles.list} style={{ "--scrolled": scrolled } as CSSProperties}>
                    {MEMORIES.map((text, item) => (
                      <div key={text} className={styles.item} data-shown={(shown(item, side) && item >= scrolled) || undefined} data-fresh={fresh(item, side) || undefined}>
                        <LuBookOpen />
                        <span>{text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
          <div className={styles.wires}>
            {SYNCS.map(({ item, from, at }) => (
              <div key={item} className={styles.wire} data-on={beat === at + 1 || undefined} data-from={from ? "right" : "left"}>
                <i />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
