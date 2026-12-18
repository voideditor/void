"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LuArrowUp, LuCopy, LuMessageSquare } from "react-icons/lu";
import { Avatar, ME, MORGAN, Pointer, movePointer, pressPointer } from "./app-window";
import card from "./team-card.module.css";
import styles from "./message-illustration.module.css";

const question = "Can you test guest checkout too?";
const steps = [
  [650, "request"],
  [1900, "point"],
  [3080, "click"],
  [3380, "accepted"],
  [4150, "reply"],
] as const;
type Phase = "idle" | (typeof steps)[number][1];

/** Play once on entering the viewport. Without motion or scripts the request stays open for review. */
export default function MessageIllustration() {
  const ref = useRef<HTMLDivElement>(null);
  const pointer = useRef<HTMLSpanElement>(null);
  const [phase, setPhase] = useState<Phase>("request");
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let timers: number[] = [];
    const clear = () => timers.forEach((timer) => window.clearTimeout(timer));
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry || reduced.matches) return;
      clear();
      setPhase("idle");
      if (entry.intersectionRatio >= 0.4) {
        timers = steps.map(([ms, next]) => window.setTimeout(() => setPhase(next), ms));
      }
    }, { threshold: 0.4 });
    const watch = () => {
      clear();
      observer.disconnect();
      if (reduced.matches) setPhase("request");
      else observer.observe(el);
    };
    watch();
    reduced.addEventListener("change", watch);
    return () => {
      clear();
      observer.disconnect();
      reduced.removeEventListener("change", watch);
    };
  }, []);

  // The origin follows the button, including when the question wraps on a phone.
  useLayoutEffect(() => {
    const cursor = pointer.current;
    if (!cursor) return;
    const target = { x: 0, y: 0 };
    const motion = phase === "point" ? movePointer(cursor, { x: -132, y: 68 }, target, 920, [0, 1])
      : phase === "click" ? pressPointer(cursor, target)
      : phase === "accepted" ? movePointer(cursor, target, { x: 32, y: 42 }, 320, [1, 0])
      : null;
    return () => motion?.cancel();
  }, [phase]);

  const accepted = phase === "accepted" || phase === "reply";
  return (
    <div
      ref={ref}
      className={`${card.card} ${styles.visual}`}
      data-phase={phase}
      data-alive={phase !== "idle" || undefined}
      role="img"
      aria-label={`After Alex’s agent fixes checkout for saved cards, Morgan asks, “${question}” Alex clicks Accept and the agent reports that guest checkout passed.`}
    >
      <div className={styles.pane} aria-hidden="true">
        <div className={styles.header}>
          <LuMessageSquare /> Checkout
          <span><Avatar name={ME} /> {ME}</span>
        </div>
        <div className={styles.chat}>
          <div className={styles.bubble}>Why did checkout fail?</div>
          <div>The billing ZIP code was missing.</div>
          <div className={styles.bubble}>Use the ZIP from the saved card.</div>
          <div>Fixed. Checkout passed for signed-in users.</div>
          <div className={styles.incoming} data-accepted={accepted || undefined}>
            <div className={styles.bubble}>
              <Avatar name={MORGAN} />
              {question}
            </div>
            <div className={styles.actions}>
              <span className={styles.request}>Chat request</span>
              <LuCopy />
              <span className={styles.decline}>Decline</span>
              <span className={styles.accept}>
                Accept
                <span className={styles.target}><Pointer pointerRef={pointer} /></span>
              </span>
            </div>
            <div className={styles.reply}>Guest checkout passed too. No account required.</div>
          </div>
          <div className={styles.composer}>Reply <LuArrowUp /></div>
        </div>
      </div>
    </div>
  );
}
