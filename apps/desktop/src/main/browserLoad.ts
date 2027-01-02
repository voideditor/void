import type { WebContents } from "electron";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

/** Chromium's code for a page that stopped loading as another was gone to (net::ERR_ABORTED). */
const ABORTED = -3;

/** Till what's loading there, if anything is, has loaded (10 s at most). */
async function loaded(wc: WebContents): Promise<void> {
  if (wc.isLoading()) await Promise.race([once(wc, "did-stop-loading"), sleep(10_000)]);
}

/** Goes to `address`, till it's loaded there, or where it was sent on to meanwhile. Throws if it can't be. */
export async function goTo(wc: WebContents, address: string): Promise<void> {
  try {
    await wc.loadURL(address);
  } catch (err) {
    if (wc.isDestroyed()) return;
    if (!(err instanceof Error && "errno" in err && err.errno === ABORTED)) throw err;
    // A page's still loading: another, gone to since, or this one (Electron says it of both, the one before it stopped).
    await loaded(wc);
  }
}

/** After a click or a submit: waits for any navigation it started. */
export async function settle(wc: WebContents): Promise<void> {
  await sleep(300);
  await loaded(wc);
}
