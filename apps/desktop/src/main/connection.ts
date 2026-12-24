import { net } from "electron";
import { isLocal } from "./providers/local";

/**
 * Whether there's internet, found out by the app itself, the same way whatever a chat's agent or provider (the user's call, Dec
 * 24: "were you planning on making cursor, codex, api keys etc work too?"). Each says a lost connection in its own words and
 * codes, and some don't say it at all. With none, tried Dec 24: Cursor fails at once, "Internal error"; an API key's model after
 * 3 tries, 6 s; Claude Code after 10, 3 minutes; Codex never does, waiting for the network and going on by itself.
 */

/** Sites the app uses anyway, its updates' and its models': either answering, whatever it says, there's internet. The checks' (--mock-ai), a stand-in's, or none. */
const CHECKS = process.argv.includes("--mock-ai");
const SITES = CHECKS ? (process.env.VOID_ONLINE_SITES?.split(",") ?? []) : ["https://github.com", "https://models.dev"];
const ANSWER_MS = 5000;

/** One of them has answered since the app started. Where none ever does (a firewall), none answering says nothing. */
let reached = false;

/** Whether the computer's on a network: if not, there's no internet for sure; on one, there may be none yet (a hotel's sign-in page). */
export const onNetwork = (): boolean => CHECKS || net.isOnline();

/** Whether there's internet now: any answer from either site, over their own certificates, so not a sign-in page in their place. */
export async function online(): Promise<boolean> {
  const ask = (url: string) => net.fetch(url, { method: "HEAD", cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(ANSWER_MS) });
  const answered = await Promise.any(SITES.map(ask)).then(() => true, () => false);
  reached ||= answered;
  return answered;
}

/** As a reply starts: known to be reachable from here, so that none answering later means the connection's lost. */
export function noteOnline(): void {
  if (!reached) void online();
}

/**
 * Whether the connection cut off a reply from `provider`, as it ends: one that failed, with no internet, as far as can be told from
 * here; or one that ended as if it were done with the computer on no network, as Cursor can (cli-agents/cursor.ts). Not one
 * stopped, nor a local model's, which needs none.
 */
export async function cutByConnection(provider: string, { stopped, failure }: { stopped: boolean; failure?: string | undefined }): Promise<boolean> {
  if (stopped || isLocal(provider)) return false;
  return !onNetwork() || (failure !== undefined && reached && !(await online()));
}
