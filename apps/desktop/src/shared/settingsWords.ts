/**
 * What an error says to do in Settings, in the words the app says it in: shown in an error popup, the words that say where
 * are a link there (docs/design.md, Error popup; Lit). The main process says them; the page reads them back (signedOut,
 * providerWanted).
 */

/** A coding agent signed out, found as a reply's run: where to sign in again, its Sign in. */
export const signInAgain = (name: string) => `${name} isn't signed in. Sign in again in Settings › Providers.`;

/** No provider to reply or compact with, or none for a chat's model: where to add one, Add a provider. */
export const PROVIDER_WANTED = {
  toReply: "Add a provider in Settings to get replies.",
  toCompact: "Add a provider in Settings to compact.",
  keyUnread: "Couldn't read a saved key. Connect the provider again in Settings.",
  notConnected: "Its provider isn't connected. Connect it in Settings.",
};

/** The coding agent an error says is signed out (signInAgain's words), by its name; null if it doesn't say so. */
export const signedOut = (error: string): string | null => /^(.+?) isn't signed in\. Sign in again in Settings › Providers\./.exec(error)?.[1] ?? null;

/** Where an error asks for a provider (PROVIDER_WANTED's words, as they are or within others'): its "Settings"; -1 if it doesn't. */
export function providerWanted(error: string): number {
  for (const words of Object.values(PROVIDER_WANTED)) {
    const at = error.indexOf(words);
    if (at >= 0) return at + words.indexOf("Settings");
  }
  return -1;
}
