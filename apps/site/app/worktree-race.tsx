"use client";

import { useRef, type CSSProperties } from "react";
import { Replay } from "./app-window";
import { usePlayback } from "./walkthrough";

/*
 * Built for swarms: a new worktree, Void's and the default's (git worktree add, then node_modules cloned in), as packages/cow-worktree's
 * benchmark measured them (its large repo, 100,000 files and 150,000 more in node_modules, on an M5 MacBook): each its
 * creation time as a bar, and its worktree's memory as boxes, filling in as it goes, played four times as fast as it went.
 * Rendered as it ends, for reduced motion and without scripts.
 */
const VOID = { name: "Void worktree", ms: 4351, mb: 105, ours: true };
const OTHERS = { name: "Default worktree", ms: 26411, mb: 2125, ours: false };
const WAYS = [VOID, OTHERS];

/** Void's memory as 20 boxes, the default's to scale. */
const MB_A_BOX = VOID.mb / 20;
/** The bar's whole length: the default's time comes to three quarters of it. */
const BAR_MS = OTHERS.ms / 0.75;
/** The default's 26 s in under 7. */
const SPEED = 4;
const END = Math.max(VOID.ms, OTHERS.ms) / SPEED;

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const megabytes = (mb: number) => `${Math.round(mb).toLocaleString("en-US")} MB`;

/** Each way `t` ms into the playback: its bar and its boxes, and their totals. */
function draw(race: HTMLElement | null, t: number) {
  race?.querySelectorAll<HTMLElement>(".race-way").forEach((el, i) => {
    const way = WAYS[i];
    if (!way) return;
    const p = Math.min(1, (t * SPEED) / way.ms);
    el.style.setProperty("--done", String((p * way.ms) / BAR_MS));
    const time = el.querySelector("[data-time]");
    if (time) time.textContent = seconds(p * way.ms);
    const memory = el.querySelector("[data-memory]");
    if (memory) memory.textContent = megabytes(p * way.mb);
    const on = Math.round((p * way.mb) / MB_A_BOX);
    el.querySelectorAll(".race-box").forEach((box, b) => box.toggleAttribute("data-on", b < on));
  });
}

export default function WorktreeRace() {
  const ref = useRef<HTMLDivElement>(null);
  const { ended, replay } = usePlayback(ref, END, (t) => draw(ref.current, t));
  return (
    <div className="race" ref={ref}>
      {WAYS.map((way) => (
        <div key={way.name} className="race-way" data-ours={way.ours || undefined} style={{ "--done": way.ms / BAR_MS } as CSSProperties}>
          <h3 className="race-heading">{way.name}</h3>
          <div className="race-row">
            <span>Time</span>
            <span className="race-track">
              <i className="race-bar" />
            </span>
            <span className="race-value" data-time>
              {seconds(way.ms)}
            </span>
          </div>
          <div className="race-row race-memory">
            <span>Memory</span>
            <span className="race-boxes" aria-hidden="true">
              {Array.from({ length: Math.round(way.mb / MB_A_BOX) }, (_, b) => (
                <i key={b} className="race-box" data-on />
              ))}
            </span>
            <span className="race-value" data-memory>
              {megabytes(way.mb)}
            </span>
          </div>
        </div>
      ))}
      <Replay shown={ended} onClick={replay} />
    </div>
  );
}
