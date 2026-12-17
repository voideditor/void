"use client";

import { useRef, type CSSProperties } from "react";
import { LuBookOpen } from "react-icons/lu";
import { useBeats } from "./alive";
import { Avatar, ME, MORGAN } from "./app-window";
import styles from "./memory-demo.module.css";
import card from "./team-card.module.css";

/** A shared task's chat as two teammates see it, each in their own Void: who's looking, on the left and on the right. */
const SIDES = [ME, MORGAN] as const;

/** What's in it, oldest first: a person's message (`who`), or a memory an agent saved. The first four are there from the start. */
const ITEMS: { who?: string; text: string }[] = [
  { who: MORGAN, text: "Ship the login fix" },
  { text: "Use pnpm, not npm" },
  { who: ME, text: "Fix the flaky test" },
  { text: "Run e2e with --ci" },
  { text: "Reset cookies first" },
  { who: MORGAN, text: "Add a dark mode" },
];

/** How many rows a window shows: what's come since pushes the rest up, as a chat does. */
const ROWS = 4;

/**
 * What arrives as it plays: the item, in whose Void first (0, the left; 1, the right), and its beat there; the next beat it
 * crosses to the other's, the one after it's there too. Alex's agent saves a memory, then Morgan sends a message.
 */
const SYNCS = [
  { item: 4, from: 0, at: 1 },
  { item: 5, from: 1, at: 4 },
];

const BEATS = [400, 950, 1550, 2800, 3350, 3950, 5200];

/**
 * Shared memory: the same chat in Alex's Void and in Morgan's, and what's new in one crossing to the other a moment later, a
 * memory one way and a message the other; gray and still till it's pointed at (alive.ts).
 */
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
      aria-label="The same chat in Alex's Void and in Morgan's: a memory Alex's agent saves shows up in Morgan's, and a message Morgan sends shows up in Alex's."
    >
      <div className={styles.stack} aria-hidden="true">
        <div className={styles.sync}>
          {SIDES.map((name, side) => {
            const scrolled = ITEMS.filter((_, item) => item >= ROWS && shown(item, side)).length;
            return (
              <div key={name} className={styles.pane}>
                <div className={styles.head}>
                  <Avatar name={name} />
                  {name}
                </div>
                <div className={styles.items}>
                  <div className={styles.list} style={{ "--scrolled": scrolled } as CSSProperties}>
                    {ITEMS.map(({ who, text }, item) => (
                      <div key={text} className={`${styles.item} ${who ? styles.message : styles.memory}`} data-shown={(shown(item, side) && item >= scrolled) || undefined} data-fresh={fresh(item, side) || undefined}>
                        {who ? <Avatar name={who} /> : <LuBookOpen />}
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
