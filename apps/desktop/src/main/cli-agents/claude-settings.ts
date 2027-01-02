import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { opt } from "../chats/shared";
import { parseAs } from "../json";

/**
 * The sign-in in Claude Code's own settings (`settings.json` in its folder): an API key, a gateway's address and token, a
 * program that gives the key, or a cloud's. Claude Code signs in with these by itself, but the app runs it with none of the
 * user's settings, so replies went without them ("Not logged in"), though `claude auth status` said it was signed in. Only
 * these are taken: never the settings' hooks, permissions or anything else.
 */

/** Settings that give a key or renew a cloud's sign-in, as they're named there: each a command the user has Claude Code run. */
const HELPERS = ["apiKeyHelper", "awsAuthRefresh", "awsCredentialExport", "gcpAuthRefresh"] as const;
type Helpers = Partial<Record<(typeof HELPERS)[number], string>>;

const Settings = z.object({
  env: opt(z.record(z.string(), z.unknown())),
  apiKeyHelper: opt(z.string()),
  awsAuthRefresh: opt(z.string()),
  awsCredentialExport: opt(z.string()),
  gcpAuthRefresh: opt(z.string()),
});

/** The variables of its `env` that say who it is, whose API it calls and which of its models, and how it gets there. */
const SIGN_IN = [
  /^ANTHROPIC_/,
  /^CLAUDE_CODE_(?:OAUTH_TOKEN|USE_(?:BEDROCK|VERTEX|FOUNDRY|MANTLE)|SKIP_\w+_AUTH|API_KEY_HELPER_TTL_MS|CLIENT_(?:CERT|KEY)\w*)$/,
  /^AWS_/,
  /^(?:GOOGLE_|GCLOUD_|CLOUDSDK_|CLOUD_ML_REGION$|VERTEX_REGION_)/,
  /^(?:https?|no|all)_proxy$/i,
  /^(?:NODE_EXTRA_CA_CERTS|API_TIMEOUT_MS)$/,
];

/** How Claude Code signs in by its settings: the variables it's run with, and the settings it's given. */
export type SettingsSignIn = { env: Record<string, string>; settings: Helpers };

/** The sign-in in the settings of the login kept in `home`, or the user's usual one; null, none there. Read each time: it's never kept by the app. */
export async function settingsSignIn(home?: string): Promise<SettingsSignIn | null> {
  const text = await readFile(path.join(home ?? path.join(os.homedir(), ".claude"), "settings.json"), "utf8").catch(() => null);
  // A file some Windows editors save starts with a mark JSON doesn't take.
  const found = text === null ? null : parseAs(text.replace(/^\uFEFF/, ""), Settings);
  if (!found) return null;
  const env = Object.fromEntries(
    Object.entries(found.env ?? {}).flatMap(([name, value]) => (SIGN_IN.some((of) => of.test(name)) && ["string", "number", "boolean"].includes(typeof value) ? [[name, String(value)]] : [])),
  );
  const settings: Helpers = Object.fromEntries(HELPERS.flatMap((name) => (found[name] ? [[name, found[name]]] : [])));
  return Object.keys(env).length > 0 || Object.keys(settings).length > 0 ? { env, settings } : null;
}
