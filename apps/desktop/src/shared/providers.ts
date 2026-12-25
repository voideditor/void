/**
 * Providers, as the main process and the page both know them: how one's signed in to, how it's doing, and its accounts. A
 * provider's first connection has the provider's own ID ("claude-code"); each account added beside it, that and letters of its
 * own after an @ ("claude-code@k3f9qz").
 */

/**
 * How the user signs in to a provider:
 * - key: an API key (and whatever its address needs, like an account ID)
 * - aws-profile: Amazon Bedrock, through a profile in ~/.aws (SSO or a named profile)
 * - aws-keys: Amazon Bedrock, with AWS access keys
 * - gcloud: Google Vertex AI, with Google Cloud credentials (gcloud auth, or the environment)
 * - azure-cli: Azure, with Microsoft Entra ID through the Azure CLI
 * - custom: any OpenAI-compatible API, at an address of the user's
 * - cli: a coding agent run as its own program, signed in to in it (Claude Code, Codex, an ACP agent)
 */
export type ConnectMethod = "key" | "aws-profile" | "aws-keys" | "gcloud" | "azure-cli" | "custom" | "cli";

/** Something to fill in to sign in. */
export interface ConnectField {
  name: string;
  label: string;
  /** Kept encrypted, and typed into a hidden field. */
  secret?: boolean;
  optional?: boolean;
  placeholder?: string;
  /** What it starts as: found in the environment or the provider's own config, say. */
  value?: string | undefined;
  /** To pick from (AWS profiles, say); anything else can be typed too. */
  options?: string[];
}

/** One way to sign in to a provider, with what it takes. */
export interface ConnectOption {
  method: ConnectMethod;
  label: string;
  fields: ConnectField[];
}

/** How a coding agent's own sign-in goes on, run by the app: in the browser (its page opened), or in a terminal Settings shows. */
export type SignInWay = "browser" | "terminal";

/** A provider that can be connected: models.dev's catalog (as OpenCode uses it), and any OpenAI-compatible API. */
export interface ProviderChoice {
  id: string;
  name: string;
  /** Listed first. */
  popular?: boolean;
  /** A coding agent run as its own program, on the user's own plan (Claude Code, Codex, an ACP agent): listed with those. */
  agent?: true;
  /** Recommended (Claude Code, Codex): its tag after its name in the list. */
  recommended?: true;
  /** Connected again, it's another account of its beside the one there is: every provider signed in to with a key, Claude Code and Codex. */
  accounts?: true;
  methods: [ConnectOption, ...ConnectOption[]];
}

/**
 * Why a provider that was connected can't be used now, nobody having removed it: a coding agent signed out, or not on this
 * computer any more; a runtime here (Ollama) not running; its key gone from the environment; or it can't be said.
 */
export type Off = "signed-out" | "missing" | "not-running" | "no-key" | "unknown";

/** A limit of an account's plan: its name ("Weekly"), how much of it's used (0 to 100), and when it starts over (ms), where that's said. */
export interface UsageLimit {
  name: string;
  used: number;
  resetsAt: number | null;
}

/** A provider the user has, and `how` it's signed in: "API key ••••1234", "AWS profile work · us-west-2", "$OPENROUTER_API_KEY", "Running on this computer", "Claude Max". */
export interface ProviderStatus {
  id: string;
  name: string;
  how: string;
  /** Whose account it is, by its email, where its agent says. */
  account?: string;
  /** A coding agent, signed in to with its own Sign in. */
  agent?: true;
  /** Another account of its can be signed in to beside this one. */
  accounts?: true;
  /** It was connected, and can't be used now: it stays, disabled, its models too (ModelOption.off), till it's back or removed. */
  off?: Off;
  /** How much of its account's plan is used, where its agent says. */
  usage?: UsageLimit[];
}

/** The two nearly everyone has: each has a row of its own in Settings till it's connected, with its Sign in; `account`, what its account's called. */
export const SUGGESTED = [
  { id: "claude-code", name: "Claude Code", account: "Claude" },
  { id: "codex", name: "Codex", account: "ChatGPT" },
] as const;

const ACCOUNT = /^[a-z0-9][a-z0-9._-]*@[a-z0-9]{6}$/i;

/** Whether it's an account added beside its provider's first. */
export const isAccount = (id: string): boolean => ACCOUNT.test(id);

/** Its provider's own ID, whichever account it is. */
export const baseProvider = (id: string): string => (isAccount(id) ? id.slice(0, id.indexOf("@")) : id);

/** A model's ID on its provider's first account: the same for one model, whichever account it's on. */
export function onFirstAccount(model: string): string {
  const slash = model.indexOf("/");
  return slash < 0 ? model : baseProvider(model.slice(0, slash)) + model.slice(slash);
}

const others = ({ id, name }: ProviderStatus, all: ProviderStatus[]) => all.filter((other) => other.id !== id && other.name === name);

/** Which of a provider's accounts one is: by its email, else by how it's signed in; by both where two are the one email's (two plans of theirs). */
export function accountOf(provider: ProviderStatus, all: ProviderStatus[]): string {
  const { account, how } = provider;
  if (!account) return how;
  return others(provider, all).some((other) => other.account === account) ? `${account} · ${how}` : account;
}

/** Its name, and whose it is where another has the same name: "Claude Code", or with two of them "Claude Code · me@work.com". */
export const titleOf = (provider: ProviderStatus, all: ProviderStatus[]): string => (others(provider, all).length > 0 ? `${provider.name} · ${accountOf(provider, all)}` : provider.name);

/** Why it's off, in a few words. */
export function offWords({ off, how }: ProviderStatus): string {
  if (off === "signed-out") return "Signed out";
  if (off === "missing") return "Not on this computer";
  if (off === "not-running") return "Not running";
  // By its variable's name alone: "$AWS_PROFILE · us-west-2" says more.
  if (off === "no-key" && how.startsWith("$")) return `${how.split(" ", 1)[0]} isn’t set`;
  return "Not connected";
}
