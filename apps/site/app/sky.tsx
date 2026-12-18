"use client";

import { useEffect, useRef, useState } from "react";
import { preload } from "react-dom";

const STILL = "/hero/sky.webp"; // the sky alone, as its first frame has it (scripts/render-sky.mjs)

// Its code, fetched as soon as this runs in the browser rather than once the page has hydrated.
const monolith = typeof window === "undefined" ? null : import("../lib/void/monolith.js");

/**
 * The hero's backdrop: the sky and the cube (lib/void/monolith.js), loaded in the browser only. Till it has drawn, the
 * hero shows the sky's still, painted with the page; then it fades in over it. On a wide screen the cube's top is level
 * with the top of the copy's name, its capitals.
 */
export default function Sky() {
  preload(STILL, { as: "image", fetchPriority: "high" });
  const ref = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    let stop = () => {};
    let gone = false;
    monolith?.then(({ mountMonolith }) => {
      const canvas = ref.current;
      const name = document.querySelector<HTMLElement>(".copy h1");
      if (gone || !canvas) return;
      // its capitals' top: a quarter of its size under its line's (the size grows with the screen)
      const caps = () => (name ? 0.25 * parseFloat(getComputedStyle(name).fontSize) : 0);
      stop = mountMonolith(canvas, { topAt: () => (name ? name.getBoundingClientRect().top - canvas.getBoundingClientRect().top + caps() : null) });
      // its first frame is drawn in the next animation frame, before this
      requestAnimationFrame(() => {
        if (!gone) setDrawn(true);
      });
    });
    return () => {
      gone = true;
      stop();
    };
  }, []);
  return <canvas ref={ref} className="sky" data-drawn={drawn || undefined} aria-hidden="true" />;
}
