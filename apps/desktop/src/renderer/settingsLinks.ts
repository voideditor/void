import { providerWanted, signedOut } from "../shared/settingsWords";

/**
 * A link into Settings, by what it points at there: on its page, in sight, what it asks for ready (docs/design.md, Settings
 * links). "new-team", Team's New team, its field open (Invite people…'s); "add-provider", Providers' list to add one from,
 * open, its search focused (the model menu's +, the input box's Add provider; an error that asks for a provider); "sign-in", a
 * coding agent's Sign in, its row's, or its form's, opened, where it has none (an error saying it's signed out; the model
 * menu's Sign in); "team-members", a team's members (the team limit's View team); "team-project", a project's row in Team's
 * list, lit, which opens its settings (a project's menus' Project settings); "team-billing", its plan, come back to from
 * billing on the web.
 */
export type SettingsLink =
  | { to: "team-members"; teamId: string }
  | { to: "team-project"; projectId: string }
  | { to: "team-billing" }
  | { to: "new-team" }
  | { to: "add-provider" }
  | { to: "sign-in"; agent: string };

/**
 * The words in an error that send the user to Settings, where they are in it, and the link they are (ErrorPopups), as the
 * app says them (shared/settingsWords.ts): a coding agent signed out, "Settings › Providers", its Sign in; a provider asked
 * for ("Add a provider in Settings to get replies.", "Connect it in Settings."), "Settings", Add a provider. Null where none
 * do.
 */
export function settingsWordsIn(error: string): { at: number; words: string; link: SettingsLink } | null {
  const agent = signedOut(error);
  if (agent) return { at: error.indexOf("Settings › Providers", agent.length), words: "Settings › Providers", link: { to: "sign-in", agent } };
  const at = providerWanted(error);
  return at >= 0 ? { at, words: "Settings", link: { to: "add-provider" } } : null;
}

/** How a link's followed, and what Settings reads, read: the shell's (settingsAt, readSettings), while the app's drawn. */
let shell: { follow: (link: SettingsLink) => void; read: () => void } | null = null;

/** Links followed by `follow` from now (an error popup's too, outside the app's page); till what this returns is called. */
export function followLinksWith(follow: (link: SettingsLink) => void, read: () => void): () => void {
  const mine = { follow, read };
  shell = mine;
  return () => {
    if (shell === mine) shell = null;
  };
}

/** Settings opened at what `link` points at, once it's read (whenSettingsRead), as a link in the app's page opens it. */
export const followLink = (link: SettingsLink) => shell?.follow(link);

/**
 * A link reached (pointed at, or come to by the keyboard): what Settings reads, read now (readSettings), so it opens whole as
 * it's followed, nothing in it coming in after (docs/design.md, Nothing waits to show).
 */
export const reachLink = () => shell?.read();
