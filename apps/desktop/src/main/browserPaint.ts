import type { Rectangle, WebContents, WebContentsView } from "electron";
import { setTimeout as sleep } from "node:timers/promises";

/** Between looks at whether a page has painted; how long one that's loaded can stay blank; and how long any page can. */
const LOOK_MS = 10;
const BLANK_MS = 300;
const SLOW_MS = 5000;

/** A page's first paint, as Chromium has it: of something, never the blank frame it may draw before. */
const PAINTED = 'performance.getEntriesByName("first-paint").length > 0';

/** Whether the page has painted; not, if it's too busy to say, or gone (its process crashed). */
async function hasPainted(wc: WebContents): Promise<boolean> {
  try {
    return (await Promise.race([wc.mainFrame.executeJavaScript(PAINTED), sleep(BLANK_MS)])) === true;
  } catch {
    return false;
  }
}

/**
 * Till the page has painted, or isn't `wanted` any more. Some never say they have (a blank page, a PDF, one that's all an
 * iframe's): they're taken to have once they've been loaded BLANK_MS, and any page once it's been SLOW_MS.
 */
async function firstPaint(wc: WebContents, wanted: () => boolean): Promise<void> {
  const from = Date.now();
  let loading = from;
  while (wanted()) {
    const now = Date.now();
    if (wc.isLoading()) loading = now;
    if (now - loading >= BLANK_MS || now - from >= SLOW_MS || (await hasPainted(wc))) return;
    await sleep(LOOK_MS);
  }
}

/**
 * What shows a view's page over a box, or hides it (null). Chromium draws a page that's slow to draw itself (a dev server's app,
 * blank till its scripts have run) all the same, half a second after it's come: blank, white, a flash over a dark app. So one
 * still loading as it's first shown comes over its box once it's painted, the box empty till then. One that's loaded has what
 * to paint, so it's there at once, as one shown before is.
 */
export function overBox(view: WebContentsView): (box: Rectangle | null) => void {
  const wc = view.webContents;
  let box: Rectangle | null = null;
  /** Whether its page has been let over its box; and whether it's painting first. */
  let over = false;
  let painting = false;
  const place = () => {
    // With no page yet, there's nothing to show.
    const at = box && !wc.isDestroyed() && wc.getURL() ? box : null;
    if (at && !over && !painting) {
      if (wc.isLoading()) void paint();
      else over = true;
    }
    // To paint, it's as large as its box but outside the window's top left corner, all but its last pixel: Chromium paints
    // nothing that's all outside.
    if (at) view.setBounds(over ? at : { ...at, x: 1 - at.width, y: 1 - at.height });
    if (view.getVisible() !== !!at) view.setVisible(!!at);
  };
  const paint = async () => {
    painting = true;
    await firstPaint(wc, () => box !== null && !wc.isDestroyed());
    painting = false;
    if (!box) return;
    over = true;
    place();
  };
  /** There to show now, or it didn't load, and it's as blank as it'll be. */
  const came = () => {
    if (box && !over) place();
  };
  // A page gone to out of sight is another to show; for one gone to over its box, Chromium keeps the page before it a while.
  wc.on("did-navigate", () => {
    if (!box) over = false;
    came();
  }).on("did-stop-loading", came);
  return (next) => {
    box = next;
    place();
  };
}
