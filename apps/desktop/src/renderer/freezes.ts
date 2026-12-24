import { api } from "./api";

// The page's freezes, noted (main/freezes.ts): each frame it was held in long enough to feel, by the browser's own account of
// it (the Long Animation Frames API), with the code that ran and what the user had just done.

/** Held this long, the page is felt to freeze, in ms. */
const FELT = 200;
/** What the user did this long before is what it's put to, at most, in ms. */
const JUST = 5000;

/** What the browser says of a long frame, as far as it's noted. */
interface LongFrame extends PerformanceEntry {
  /** How long its tasks held the page past 50 ms each. */
  blockingDuration: number;
  scripts: { duration: number; invoker: string; sourceURL: string; sourceCharPosition: number }[];
}
const isLongFrame = (entry: PerformanceEntry): entry is LongFrame => "blockingDuration" in entry && "scripts" in entry;

/** An element by its tag and its classes: which it is, never what it says. */
const kindOf = (el: EventTarget | null): string => (el instanceof Element ? [el.localName, ...el.classList].join(".") : "the page");

/** Once, as the window starts. */
export function installFreezeLog(): void {
  if (!PerformanceObserver.supportedEntryTypes.includes("long-animation-frame")) return;
  let did = { what: "", at: -JUST };
  for (const type of ["pointerdown", "keydown", "wheel"]) {
    window.addEventListener(type, ({ target, timeStamp }) => { did = { what: `${type} ${kindOf(target)}`, at: timeStamp }; }, { capture: true, passive: true });
  }
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries().filter(isLongFrame)) {
      const ms = entry.blockingDuration > 0 ? entry.blockingDuration + 50 : 0;
      if (ms < FELT) continue;
      const ran = [...entry.scripts].sort((a, b) => b.duration - a.duration).filter((script) => script.duration >= 20);
      const by = ran.map(({ sourceURL, sourceCharPosition, invoker, duration }) => `${sourceURL.slice(sourceURL.lastIndexOf("/") + 1) || "?"}:${sourceCharPosition} ${invoker.replace(/^.*\//, "")} ${Math.round(duration)} ms`);
      const just = did.at <= entry.startTime + entry.duration && entry.startTime - did.at < JUST;
      void api.noteFreeze({ ms, by, ...(just && { after: did.what }) }).catch(() => {});
    }
  }).observe({ type: "long-animation-frame", buffered: true });
}
