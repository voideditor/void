import type { Rectangle, WebContents, WebContentsView } from "electron";
import { setTimeout as sleep } from "node:timers/promises";

/** Between looks at whether a page has painted; how long one that's loaded can stay blank; and how long any page can. */
const LOOK_MS = 10;
const BLANK_MS = 300;
const SLOW_MS = 5000;
/**
 * How long a page's on its way before its loader's seen (renderer/ui/PageLoading.tsx); how long that has to fade out (it takes
 * 200, once the picture under it is drawn); and how long that picture's waited for.
 */
const LOADER_MS = 400;
const FADE_MS = 240;
const STILL_MS = 250;

/** A page's first paint, as Chromium has it: of something, never the blank frame it may draw before. */
const PAINTED = 'performance.getEntriesByName("first-paint").length > 0';

/** A picture of the page as it is, for where the app has to draw and can't over the page itself; null if there's none. */
export async function stillOf(wc: WebContents): Promise<string | null> {
  const image = await wc.capturePage();
  return image.isEmpty() ? null : `data:image/jpeg;base64,${image.toJPEG(95).toString("base64")}`;
}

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
 * A tab's page over its box. Chromium draws a page that's slow to draw itself (a dev server's app, blank till its scripts have
 * run) all the same, half a second after it's come: blank, white, a flash over a dark app. So one still loading as it's first
 * shown comes over its box once it's painted, the box the app's till then. One that's loaded has what to paint, so it's there at
 * once, as one shown before is.
 */
export class PageBox {
  /** Whether its page has been let over the box. */
  over = false;
  /** A picture of its page, about to be over the box: in it, for its loader to fade out over (nothing of the app's is, over a page). */
  still: string | null = null;
  /** Where the box is; null while its page isn't to be shown. */
  private at: Rectangle | null = null;
  /** Since when it's been to be shown. */
  private since = 0;
  private painting = false;
  private readonly wc: WebContents;

  /** `changed`: its page is over the box, just now, or there's a picture of it. */
  constructor(private readonly view: WebContentsView, private readonly changed: () => void) {
    this.wc = view.webContents;
    // One gone to out of sight is another to show; for one gone to over the box, Chromium keeps the page before it a while.
    this.wc.on("did-navigate", () => {
      if (!this.at) this.over = false;
      this.arrived();
    });
    this.wc.on("did-stop-loading", () => this.arrived());
  }

  /** Its page over the box there, or hidden (null). */
  show(at: Rectangle | null): void {
    if (at && !this.at) this.since = Date.now();
    this.at = at;
    this.place();
  }

  /** There to show now; or it didn't load, and it's as blank as it'll be. */
  private arrived(): void {
    if (this.at && !this.over) this.place();
  }

  private place(): void {
    // With no page yet, there's nothing to show.
    const at = this.at && !this.wc.isDestroyed() && this.wc.getURL() ? this.at : null;
    const comes = at !== null && !this.over && !this.painting && !this.wc.isLoading();
    if (comes) this.over = true;
    else if (at && !this.over) void this.paint();
    // To paint, it's as large as the box but outside the window's top left corner, all but its last pixel: Chromium paints
    // nothing that's all outside.
    if (at) this.view.setBounds(this.over ? at : { ...at, x: 1 - at.width, y: 1 - at.height });
    if (this.view.getVisible() !== !!at) this.view.setVisible(!!at);
    if (comes) this.changed();
  }

  private async paint(): Promise<void> {
    if (this.painting) return;
    this.painting = true;
    const wanted = () => this.at !== null && !this.wc.isDestroyed();
    await firstPaint(this.wc, wanted);
    if (wanted() && Date.now() - this.since >= LOADER_MS) await this.fadeLoader();
    this.painting = false;
    if (!wanted()) return;
    this.over = true;
    this.place();
    this.changed();
  }

  /** Its loader, seen by now, fades out over a picture of its page (if there's one soon enough). */
  private async fadeLoader(): Promise<void> {
    this.still = await Promise.race([stillOf(this.wc).catch(() => null), sleep(STILL_MS, null)]);
    if (this.still === null) return;
    this.changed();
    await sleep(FADE_MS);
    this.still = null;
  }
}
