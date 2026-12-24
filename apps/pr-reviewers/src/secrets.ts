import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { env } from "./log";

/** How long a secret's value is kept before it's read again, so one changed is soon picked up. */
const KEEP_MS = 5 * 60_000;

let client: SecretsManagerClient | undefined;
const kept = new Map<string, { at: number; value: Promise<Record<string, unknown>> }>();

/**
 * A secret's JSON (Secrets Manager), each of these keys in it set; else it throws, naming the ones that aren't. Kept a few
 * minutes once it has them all; one still waiting for its values (as made by the stack) is read again each time.
 */
export async function readSecret<K extends string>(id: string, keys: readonly K[]): Promise<Record<K, string>> {
  let entry = kept.get(id);
  if (!entry || Date.now() - entry.at > KEEP_MS) {
    client ??= new SecretsManagerClient({});
    entry = { at: Date.now(), value: client.send(new GetSecretValueCommand({ SecretId: id })).then((got) => JSON.parse(got.SecretString ?? "{}")) };
    kept.set(id, entry);
  }
  const read = entry;
  const forget = () => kept.get(id) === read && kept.delete(id);
  const value = await read.value.catch((error) => {
    forget();
    throw error;
  });
  const missing = keys.filter((key) => typeof value[key] !== "string" || !value[key]);
  if (missing.length) {
    forget();
    throw new Error(`The secret ${id} has no ${missing.join(", ")} yet: set it as apps/pr-reviewers/README.md says.`);
  }
  return value as Record<K, string>;
}

/** The void-swarm GitHub App's: its id, private key (PEM) and webhook secret. */
export type GitHubAppSecret = Record<"appId" | "privateKey" | "webhookSecret", string>;
/** Supabase's: the project's URL and its service role key (or a secret key, sb_secret_…). */
export type SupabaseSecret = Record<"url" | "serviceRoleKey", string>;

export const gitHubAppSecret = (): Promise<GitHubAppSecret> => readSecret(env("GITHUB_APP_SECRET"), ["appId", "privateKey", "webhookSecret"]);
export const supabaseSecret = (): Promise<SupabaseSecret> => readSecret(env("SUPABASE_SECRET"), ["url", "serviceRoleKey"]);
