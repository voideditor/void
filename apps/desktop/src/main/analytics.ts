import { app } from "electron";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { PostHog } from "posthog-node";
import { BOARD_GROUPS, type BoardGroup, type WorkState } from "../shared/kanban";
import { baseProvider, onFirstAccount } from "../shared/providers";
import type { ConnectMethod, ModelOption, Pane, Team } from "../shared/types";
import type { Tokens } from "./agent/loop";
import { failureOf, type Failure, type FailureReason } from "./failureReason";
import type { Handlers } from "./ipc";
import type { ReplyOutcome } from "./replies";
import { readJson, writeJson } from "./store";

/** The PostHog project's (US Cloud). It's public: it can only send events. */
const TOKEN = "phc_o3UHwx4BQsSnYWnQiKaoynfBZaGtgAo448XjwxpuGWXh";

/** All each event says: kinds, counts, the app's own names for things. Never what the user wrote, a name they gave, or a path. */
interface Events {
  app_opened: { first_open: boolean };
  welcome_completed: Record<string, never>;
  provider_connected: { provider: string; method: ConnectMethod };
  project_added: { how: "existing_folder" | "new_project" | "team_set_up" };
  composer_expanded: Record<string, never>;
  chat_created: { new_worktree: boolean; with_files: boolean; has_custom_title: boolean };
  board_status_changed: { source: "composer" | "board"; from_status: WorkState; to_status: WorkState };
  board_task_reordered: Record<string, never>;
  message_sent: { kind: "message"; with_files: boolean };
  /**
   * Its input tokens over all its calls, and of those, read from its provider's cache and written to it (not a coding agent's,
   * which keeps its own). Failed, why (failureReason.ts): never in the error's own words.
   */
  reply_finished: { provider: string; model?: string; outcome: "done" | "stopped" | "error"; steps: number; seconds: number; input_tokens?: number; cache_read_tokens?: number; cache_write_tokens?: number; reason?: FailureReason; status?: number };
  /** A reply that never started (no provider, one that's signed out): not among those finished. Its provider, where one was picked. */
  reply_not_started: { provider?: string; model?: string; reason: FailureReason; status?: number };
  branch_started: Record<string, never>;
  pane_opened: { pane: Pane };
  /** By New team: the one every account starts with isn't counted. */
  team_created: Record<string, never>;
  /** A team's owner turned its sharing on (the Share dialog), as inviting anyone to it needs. */
  team_sharing_on: Record<string, never>;
  invite_link_copied: Record<string, never>;
  /** First seen in a team someone else owns (trackJoined): once on each computer, so count people, not events. */
  team_joined: Record<string, never>;
}

const PANES: readonly string[] = ["changes", "files", "terminal", "browser", "pull_request", "ci", "tests", "side_chat", "running"] satisfies Pane[];
const isPane = (value: string): value is Pane => PANES.includes(value);
const isStatus = (value: string): value is WorkState => BOARD_GROUPS.some(([id]) => id !== "recurring" && id === value);

/** A draft's pick or a saved row's move. Only the Status menu's own values, never arbitrary strings from the page. */
export function trackStatusChange(source: "composer" | "board", from: BoardGroup, to: WorkState): void {
  if (from !== to && isStatus(from) && isStatus(to)) track("board_status_changed", { source, from_status: from, to_status: to });
}

/** Runtimes on this computer (providers/local.ts): their models are whatever the user has, so unnamed. */
const LOCAL = new Set(["ollama", "lmstudio", "vllm"]);

const SYSTEMS: Partial<Record<NodeJS.Platform, string>> = { darwin: "Mac OS X", win32: "Windows", linux: "Linux" };

/**
 * analytics.json: `privacy`, Analytics at Don’t share; `asked`, getting started's old last step answered here; `merged`,
 * the account the install's own ID went into (PostHog merges an ID into one person only); `joined`, the teams counted as
 * joined ("account team"), which are never sent.
 */
interface Saved {
  id: string;
  privacy: boolean;
  asked?: boolean;
  merged?: string;
  joined?: string[];
}

type Person = { id: string; email: string | null };

let saved: Saved = { id: "", privacy: false };
let file = "";
let made = false;
let sending = false;
let client: PostHog | null = null;
let person: Person | null = null;
/** The account told to PostHog this run (its email, and the install's ID merged in once): before its first event. */
let identified = "";
const privacyListeners: ((on: boolean) => void)[] = [];

/** The model too, if the app lists it: a custom provider's are the user's own. Whichever account it's on, never which. */
export function modelOf(option: Pick<ModelOption, "id" | "provider">): { provider: string; model?: string } {
  const provider = providerOf(option.provider);
  return provider === "custom" || LOCAL.has(provider) ? { provider } : { provider, model: onFirstAccount(option.id) };
}

/** A reply's reply_finished: its model, how it ended (`error`, why it failed), its steps and seconds, and (a provider's model's) its input tokens, of those read from its cache and written to it. */
export function trackReply(option: ModelOption, { outcome: how, steps, began, used, error }: { outcome: ReplyOutcome; steps: number; began: number; used: Tokens | undefined; error: unknown }): void {
  // One the connection cut off counts as failed, as it did before it could go on by itself.
  const outcome = how === "offline" ? "error" : how;
  const cache = used && { input_tokens: used.input, cache_read_tokens: used.cacheRead, cache_write_tokens: used.cacheWrite };
  const failed = (): Failure => (how === "offline" ? { reason: "offline" } : failureOf(error));
  track("reply_finished", { ...modelOf(option), outcome, steps, seconds: Math.round((Date.now() - began) / 1000), ...cache, ...(outcome === "error" && failed()) });
}

/** A reply that never started, and why; its model, if it got as far as picking one. */
export function trackNotStarted(option: ModelOption | undefined, error: unknown): void {
  track("reply_not_started", { ...(option && modelOf(option)), ...failureOf(error) });
}

/**
 * team_joined for each team the account's in but doesn't own, the first time it's seen here: an invite is accepted on the
 * site, whose invitation pages have no analytics. One joined with Analytics off is noted too, so it isn't sent later.
 */
export function trackJoined(account: string, teams: Team[]): void {
  if (!sending) return;
  const counted = saved.joined ?? [];
  const joined = teams.filter((t) => t.role !== "owner").map((t) => `${account} ${t.id}`).filter((key) => !counted.includes(key));
  if (joined.length === 0) return;
  saved.joined = [...counted, ...joined];
  joined.forEach(() => track("team_joined"));
  void writeJson(file, saved).catch(() => {});
}

export const providerOf = (id: string): string => (id === "custom" || id.startsWith("custom-") ? "custom" : baseProvider(id));
export const newInstall = (): boolean => made;
export const installId = (): string => saved.id;
export const privacyMode = (): boolean => saved.privacy;
export const usageAsked = (): boolean => saved.asked === true;

export function onPrivacyChange(listener: (on: boolean) => void): void {
  privacyListeners.push(listener);
}

/** Its privacy mode on (Analytics off) or off: what was captured goes first, and nothing after. */
async function setPrivacy(on: boolean): Promise<boolean> {
  saved.privacy = on;
  await writeJson(file, saved);
  if (on) await flushAnalytics();
  for (const listener of privacyListeners) listener(on);
  return saved.privacy;
}

/** Off, as a team it's in stops sharing (teamSharing.ts): its switch in Settings stays its own to turn on again. */
export async function stopAnalytics(): Promise<void> {
  if (!saved.privacy && file) await setPrivacy(true);
}

/** Who's signed in (account.ts), or no one: their events are theirs from then on. */
export function identify(account: Person | null): void {
  person = account;
}

/** The signed-in account's person: its email, and the first time on this install, what was done before signing in. */
function identifyPerson(posthog: PostHog, account: Person): void {
  const merge = saved.merged === undefined;
  posthog.identify({
    distinctId: account.id,
    properties: { ...(account.email && { $set: { email: account.email } }), ...(merge && { $anon_distinct_id: saved.id }) },
  });
  identified = account.id;
  if (!merge) return;
  saved.merged = account.id;
  void writeJson(file, saved).catch(() => {});
}

/** By the signed-in account's ID, to its person in PostHog; signed out, by the install's random ID, with no person of its own. */
export function track<E extends keyof Events>(event: E, ...[properties]: Events[E] extends Record<string, never> ? [] : [Events[E]]): void {
  if (!sending || saved.privacy) return;
  client ??= new PostHog(TOKEN, { host: process.env.VOID_ANALYTICS_HOST || "https://us.i.posthog.com", flushAt: 20, flushInterval: 10_000 });
  if (person && identified !== person.id) identifyPerson(client, person);
  client.capture({
    distinctId: person?.id ?? saved.id,
    event,
    properties: {
      ...properties,
      $app_version: app.getVersion(),
      $os: SYSTEMS[process.platform] ?? process.platform,
      $os_version: process.getSystemVersion(),
      arch: process.arch,
    },
    ...(!person && { options: { process_person_profile: false } }),
  });
}

export async function flushAnalytics(): Promise<void> {
  const sent = client;
  client = null;
  await sent?.shutdown(3000).catch(() => {});
}

/**
 * Only the packaged app sends, and not for the smoke test or the checks that drive it (--hidden, --mock-ai); VOID_ANALYTICS=1
 * makes any run send, to VOID_ANALYTICS_HOST if given (a check's own server). Call it before anything's tracked.
 */
export async function registerAnalytics(dir: string) {
  file = path.join(dir, "analytics.json");
  const read = await readJson<Partial<Saved>>(file).catch(() => null);
  const id = typeof read?.id === "string" ? read.id : "";
  made = !id;
  saved = { ...read, id: id || randomUUID(), privacy: read?.privacy === true };
  if (made) await writeJson(file, saved);
  const checks = ["--smoke-test", "--hidden", "--mock-ai"].some((flag) => process.argv.includes(flag));
  sending = process.env.VOID_ANALYTICS === "1" || (app.isPackaged && !checks && !process.env.VOID_DATA_DIR);
  return {
    getPrivacyMode: () => saved.privacy,
    // Off, what was captured before it goes, and nothing after.
    setPrivacyMode: (on) => setPrivacy(on),
    trackComposerExpanded: () => track("composer_expanded"),
    trackComposerStatus: (from, to) => trackStatusChange("composer", from, to),
    trackInviteCopied: () => track("invite_link_copied"),
    // Only a pane's name: never anything else the page sends (a path, say).
    trackPane: (pane) => {
      if (isPane(pane)) track("pane_opened", { pane });
    },
  } satisfies Partial<Handlers>;
}
