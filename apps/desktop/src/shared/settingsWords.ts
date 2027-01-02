import type { ProviderStatus } from "./providers";

/**
 * What an error says to do in Settings, in the words the app says it in: shown in an error popup, the words that say where
 * are a link there (docs/design.md, Error popup; Lit). The main process says them; the page reads them back (signedOut,
 * providerWanted).
 */

/** A sign-in stopped (Cancel, or another begun for the same agent): not a failure to say. */
export const SIGN_IN_STOPPED = "Signing in was stopped.";

/** A coding agent signed out, found as a reply's run: where to sign in again, its Sign in. */
export const signInAgain = (name: string) => `${name} isn't signed in. Sign in again in Settings › Providers.`;

/** A coding agent that won't work in a folder it hasn't been told to trust, the user having the app not tell it to: where to have it. */
export const trustWanted = (name: string) => `${name} only works in folders it trusts. Turn on Trust projects in ${name}, in Settings › Toggles.`;

/** No provider to reply or compact with, or none for a chat's model: where to add one, Add a provider. */
export const PROVIDER_WANTED = {
  toReply: "Add a provider in Settings to get replies.",
  toCompact: "Add a provider in Settings to compact.",
  keyUnread: "Couldn't read a saved key. Connect the provider again in Settings.",
  notConnected: "Its provider isn't connected. Connect it in Settings.",
};

const CONNECT = " isn't connected. Connect it in Settings.";
/** A provider, connected once, that's lost (its key gone, say), by its name: where to connect it again, Settings a link (providerWanted). */
export const reconnect = (name: string) => `${name}${CONNECT}`;
/** Whether an error says a provider's lost, by its name (reconnect's words). */
export const saysReconnect = (error: string): boolean => error.includes(CONNECT);

/** Its program isn't on this computer: there's nothing to sign in with. */
export const notInstalled = (name: string) => `${name} isn't on this computer. Install it, then sign in.`;

/**
 * Why a chat's provider, connected once, can't reply now (`off`), and what to do about it, by its name (its title, where two share
 * one: a reply's failure and a chat waiting for its model after a quit say it alike, main/resumeAfterQuit.ts waitWords).
 */
export function lostWords({ name, agent, off }: ProviderStatus): string {
  if (off === "missing") return notInstalled(name);
  if (off === "not-running") return `${name} isn't running on this computer. Start it, then try again.`;
  return agent ? signInAgain(name) : reconnect(name);
}

/** The coding agent an error says is signed out (signInAgain's words), by its name; null if it doesn't say so. */
export const signedOut = (error: string): string | null => /^(.+?) isn't signed in\. Sign in again in Settings › Providers\./.exec(error)?.[1] ?? null;

/** Where an error asks for a provider (PROVIDER_WANTED's words, or reconnect's, as they are or within others'): its "Settings"; -1 if it doesn't. */
export function providerWanted(error: string): number {
  for (const words of [...Object.values(PROVIDER_WANTED), CONNECT]) {
    const at = error.indexOf(words);
    if (at >= 0) return at + words.indexOf("Settings");
  }
  return -1;
}
