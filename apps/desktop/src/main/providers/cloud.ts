import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { opt } from "../chats/shared";
import { exec } from "../children";
import { messageOf } from "../cli-agents/types";
import { parseAs } from "../json";

export type Env = Partial<Record<string, string>>;

const readText = (file: string) => readFile(file, "utf8").catch(() => "");

const sections = (ini: string) => (ini.match(/^\s*\[[^\]]+\]\s*$/gm) ?? []).map((line) => line.trim().slice(1, -1).trim());

/** The AWS profiles in ~/.aws/config and ~/.aws/credentials (or where AWS_CONFIG_FILE and AWS_SHARED_CREDENTIALS_FILE say). */
export async function awsProfiles(env: Env): Promise<string[]> {
  const aws = path.join(homedir(), ".aws");
  const [config, credentials] = await Promise.all([readText(env.AWS_CONFIG_FILE || path.join(aws, "config")), readText(env.AWS_SHARED_CREDENTIALS_FILE || path.join(aws, "credentials"))]);
  // In config: "[default]" and "[profile name]", not "[sso-session name]" or "[services name]".
  const profiles = sections(config).flatMap((s) => (/^(?:default$|profile )/.test(s) ? [s.replace(/^profile /, "").trim()] : []));
  return [...new Set([...profiles, ...sections(credentials)])];
}

/** The AWS region: as typed, else AWS_REGION, else AWS_DEFAULT_REGION, else us-east-1 (OpenCode's order). */
export const awsRegion = (typed: string | undefined, env: Env) => typed?.trim() || env.AWS_REGION || env.AWS_DEFAULT_REGION || "us-east-1";

/** The prefixes Bedrock gives regions' cross-region inference profiles. */
const GEOGRAPHIES: [RegExp, string][] = [
  [/^us-gov-/, "us-gov"],
  [/^us-/, "us"],
  [/^eu-/, "eu"],
  [/^ca-/, "ca"],
  [/^ap-northeast-1$/, "jp"],
  [/^ap-southeast-[24]$/, "au"],
  [/^ap-south-/, "in"],
  [/^ap-/, "apac"],
];
const PROFILE_PREFIX = /^(us-gov|us|eu|ca|jp|au|in|apac|global)\./;

/** Bedrock's models that work in the region: its own geography's inference profiles and the global ones, and models by their bare IDs where there's no profile for them. */
export function bedrockModels(ids: string[], region: string): Set<string> {
  const own = GEOGRAPHIES.find(([test]) => test.test(region))?.[1];
  const profiled = new Set(ids.filter((id) => PROFILE_PREFIX.test(id)).map((id) => id.replace(PROFILE_PREFIX, "")));
  return new Set(
    ids.filter((id) => {
      const prefix = PROFILE_PREFIX.exec(id)?.[1];
      return prefix ? prefix === "global" || prefix === own : !profiled.has(id);
    }),
  );
}

const Adc = z.object({ quota_project_id: opt(z.string()), project_id: opt(z.string()) });

/** The Google Cloud project gcloud is set to, or the one its application default credentials bill. */
async function gcloudProject(env: Env): Promise<string | undefined> {
  const dir = env.CLOUDSDK_CONFIG || path.join(homedir(), ".config", "gcloud");
  const active = (await readText(path.join(dir, "active_config"))).trim() || "default";
  const config = await readText(path.join(dir, "configurations", `config_${active}`));
  const project = /^\s*project\s*=\s*(\S+)\s*$/m.exec(config.split(/^\s*\[/m).find((s) => s.startsWith("core]")) ?? "")?.[1];
  if (project) return project;
  const adc = parseAs(await readText(env.GOOGLE_APPLICATION_CREDENTIALS || path.join(dir, "application_default_credentials.json")), Adc);
  return adc?.quota_project_id ?? adc?.project_id;
}

/** The Vertex AI project from the environment (OpenCode's order); null with none set there. */
export const vertexProjectFromEnv = (env: Env) => env.GOOGLE_VERTEX_PROJECT || env.GOOGLE_CLOUD_PROJECT || env.GCP_PROJECT || env.GCLOUD_PROJECT || null;

/** The Vertex AI project to start the form with: the environment's, else gcloud's. */
export const vertexProject = async (env: Env) => vertexProjectFromEnv(env) ?? (await gcloudProject(env));

export const vertexLocation = (typed: string | undefined, env: Env) => typed?.trim() || env.GOOGLE_VERTEX_LOCATION || env.GOOGLE_CLOUD_LOCATION || env.VERTEX_LOCATION || "global";

export const hasAzureCli = (env: Env) => exec("az", ["version", "--output", "none"], { env, timeout: 15_000 }).then(() => true, () => false);

const Token = z.object({ accessToken: z.string(), expires_on: opt(z.coerce.number()), expiresOn: opt(z.string()) });
let token: { token: string; expires: number } | null = null;

/** A Microsoft Entra ID token for Azure AI from the Azure CLI, kept until 5 minutes before it expires. */
export async function azureToken(env: Env): Promise<string> {
  if (token && token.expires - 5 * 60_000 > Date.now()) return token.token;
  try {
    const { stdout } = await exec("az", ["account", "get-access-token", "--scope", "https://cognitiveservices.azure.com/.default", "--output", "json"], { env, timeout: 30_000 });
    const got = Token.parse(JSON.parse(stdout));
    // When it expires: as it says, in seconds or as a date; else in 30 minutes.
    let expires = got.expiresOn ? Date.parse(got.expiresOn) : Date.now() + 30 * 60_000;
    if (got.expires_on) expires = got.expires_on * 1000;
    token = { token: got.accessToken, expires };
    return got.accessToken;
  } catch (err) {
    const why = messageOf(err).replace(/\n[\s\S]*/, "");
    throw new Error(`Couldn't get a token from the Azure CLI: run \`az login\`, then try again. (${why})`);
  }
}
