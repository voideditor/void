import type { PluginIcons, PluginInput, PluginTool } from "./types";

/**
 * How an added plugin is: being reached; connected, with its tools; needing the user to sign in (or signing in); needing keys
 * its server turned it away without; or failed, and why.
 */
export type PluginStatus =
  | { state: "connecting" } | { state: "connected"; tools: PluginTool[] } | { state: "sign-in" } | { state: "signing-in" }
  | { state: "keys"; inputs: PluginInput[]; error?: string } | { state: "failed"; error: string };

/** A plugin: an MCP server whose tools the agent uses. */
export interface PluginInfo extends PluginIcons {
  id: string;
  /** Its server's name in the registry; or, brought over from another app, its key there (ImportableServer's). */
  name: string;
  title: string;
  description: string;
  /** Reached on the web, or run on this computer. */
  kind: "remote" | "package";
  /** Its address, or the command that runs it. */
  where: string;
  status: PluginStatus;
}

/** An MCP server set up in another app on this computer, which can be brought over as a plugin. */
export interface ImportableServer {
  /** The app's id and the server's name there, e.g. "claude-code:linear". */
  key: string;
  name: string;
  /** The app it's set up in, e.g. "Claude Code"; and the others it's set up in, the same. */
  app: string;
  alsoIn: string[];
  /** Its address, or the command that runs it. */
  where: string;
}

