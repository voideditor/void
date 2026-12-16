import clsx from "clsx";
import { useLayoutEffect, useRef } from "react";
import type { ShipFlow } from "../shared/ship";
import { arrowPaths, DIAGRAM, describe, layout } from "./shipLayout";

declare module "react" {
  interface CSSProperties {
    "--y"?: string;
  }
}

/**
 * A mode's diagram (docs/design.md, Ship button): square boxes with only a step's name in them, flowing down, every arrow as
 * long as the rest, "you click" at the right of a box that waits for your click, the fix loop forking from the middle of
 * Review's bottom, rounded, "fail" at its left and "pass" (or "still fails") under the fork, or halfway down the arrow with no loop. Another mode or setting, it changes
 * where it is: a box two share slides, one only one has fades, an arrow bends to where it now goes (a setting changes it
 * once it's clicked, never as it's pointed at).
 */
export function ShipDiagram({ flow }: { flow: ShipFlow }) {
  const { boxes, arrows, words } = layout(flow);
  const svg = useRef<SVGSVGElement>(null);
  // A line's path changes by its d attribute, which doesn't ease: its CSS d does, set here too.
  useLayoutEffect(() => {
    for (const path of svg.current?.querySelectorAll("path") ?? []) path.style.setProperty("d", `path("${path.getAttribute("d") ?? ""}")`);
  });
  return (
    <div className="ship-diagram" style={{ width: DIAGRAM.width, height: DIAGRAM.height }} role="img" aria-label={describe(flow)}>
      <svg ref={svg} width={DIAGRAM.width} height={DIAGRAM.height} aria-hidden>
        {arrows.map((a) => {
          const { line, head } = arrowPaths(a.points);
          return (
            <g key={a.id} className={clsx(!a.shown && "off")} data-part={a.part ?? undefined}>
              <path d={line} />
              <path d={head} />
            </g>
          );
        })}
      </svg>
      {boxes.map((b) => (
        <span key={b.step} className={clsx("ship-box", !b.shown && "off")} style={{ "--y": `${b.y}px` }} aria-hidden>
          {b.name}
        </span>
      ))}
      {words.map((w) => (
        <span key={w.id} className={clsx("ship-words", w.yours && "yours", !w.shown && "off")} style={{ "--y": `${w.y}px` }} data-at={w.at} data-part={w.part ?? undefined} aria-hidden>
          {w.text}
        </span>
      ))}
    </div>
  );
}
