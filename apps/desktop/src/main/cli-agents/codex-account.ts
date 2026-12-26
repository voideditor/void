import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import { z } from "zod";
import { exec, ExecError } from "../children";
import { isProgram, pathDirs } from "../which";
import { codexEnv, initialize } from "./codex-home";
import { appServer } from "./codex-tools";
import { RpcProcess, within } from "./rpc";
import { notHere, notSignedIn, standIns, stopped, type AgentModel, type Found, type Gone, type Look, type SignIn, type Usage } from "./types";

/** Codex's account, asked of the user's own Codex (or of another account's folder, `home`): its sign-in, who it is, its models, and how much of its plan is used. */

/** Its models where they've never been listed. */
export const FALLBACK: AgentModel[] = [{ id: "gpt-6.2-sol", label: "GPT-6.2-Sol" }, { id: "gpt-6.2-astra", label: "GPT-6.2-Astra" }];
const ASK_MS = 20_000;
/** Its programs' first run once they're installed, which the system checks them before. */
const START_MS = 60_000;
const MODELS_LISTED = 100;
const HOUR = 60;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

const Listed = z.object({
  model: z.string(),
  displayName: z.string(),
  hidden: z.boolean(),
  isDefault: z.boolean(),
  defaultReasoningEffort: z.string().nullish(),
  supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })).default([]),
  // Its speeds besides its usual one: a Codex older than these has neither (and one they're not read from, as none).
  serviceTiers: z.array(z.object({ id: z.string(), name: z.string().nullish() })).nullish().catch(null),
  additionalSpeedTiers: z.array(z.string()).nullish().catch(null),
});
const Models = z.object({ data: z.array(Listed) });
/** Its own sign-in with ChatGPT: the page to open, then its word that it's done. */
const LoginStarted = z.object({ loginId: z.string(), authUrl: z.string() });
const LoginCompleted = z.object({ loginId: z.string().nullish(), success: z.boolean(), error: z.string().nullish() });
const Account = z.object({ account: z.object({ email: z.string().nullish(), planType: z.string().nullish() }).nullish() });
const Window = z.object({ usedPercent: z.number(), windowDurationMins: z.number().nullish(), resetsAt: z.number().nullish() });
const RateLimits = z.object({ rateLimits: z.object({ primary: Window.nullish(), secondary: Window.nullish() }) });

/** Asks an app-server of its own, stopped once it's answered. */
async function asked<T>(found: Pick<Found, "path" | "home">, env: Record<string, string>, ask: (codex: RpcProcess) => Promise<T>): Promise<T> {
  const codex = new RpcProcess({ name: "Codex", file: found.path, args: appServer(false), cwd: os.homedir(), env: codexEnv(env, found.home) });
  try {
    return await within(initialize(codex).then(() => ask(codex)), ASK_MS);
  } finally {
    await codex.stop();
  }
}

/**
 * Its own sign-in with ChatGPT, as its app's is: asked of its app-server, which gives the page to open in the browser and
 * says once that's done (its login server, on this computer, waiting for the page meanwhile). Stopped, it's ended.
 */
export async function signIn({ env, home, signal, going, open }: SignIn): Promise<void> {
  const file = codexAt(env);
  if (!file) throw notHere("Codex");
  signal.throwIfAborted();
  const codex = new RpcProcess({ name: "Codex", file, args: appServer(false), cwd: os.homedir(), env: codexEnv(env, home) });
  const stop = () => void codex.stop();
  signal.addEventListener("abort", stop, { once: true });
  try {
    await within(initialize(codex), ASK_MS);
    let loginId: string | null = null;
    const completed = new Promise<z.infer<typeof LoginCompleted>>((resolve) => {
      codex.onNotification = (said) => {
        const done = said.method === "account/login/completed" ? LoginCompleted.safeParse(said.params) : null;
        if (done?.success && (!done.data.loginId || done.data.loginId === loginId)) resolve(done.data);
      };
    });
    const started = await within(codex.request({ method: "account/login/start", params: { type: "chatgpt" }, schema: LoginStarted }), ASK_MS);
    loginId = started.loginId;
    going("browser");
    await open(started.authUrl);
    const done = await Promise.race([completed, codex.exited.then(() => Promise.reject(codex.failure ?? new Error("Codex stopped.")))]);
    if (!done.success) throw notSignedIn("Codex", done.error ?? "");
  } catch (error) {
    throw signal.aborted ? stopped() : error;
  } finally {
    signal.removeEventListener("abort", stop);
    await codex.stop();
  }
}

/** The service tier that makes a model fast: the one Codex names Fast ("priority"); or, an older Codex's, its "fast" speed tier. */
function fastTier(m: z.infer<typeof Listed>): string | undefined {
  const tiers = m.serviceTiers ?? [];
  const named = tiers.find((t) => t.name?.toLowerCase() === "fast") ?? tiers.find((t) => t.id === "priority" || t.id === "fast");
  if (named) return named.id;
  return tiers.length === 0 && m.additionalSpeedTiers?.includes("fast") ? "fast" : undefined;
}

/** Its models, its default first; null, none it offers. */
function modelsOf(listed: z.infer<typeof Models>): AgentModel[] | null {
  const models = listed.data.filter((m) => !m.hidden).sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  const unique = new Map<string, AgentModel>();
  for (const m of models) {
    const efforts = m.supportedReasoningEfforts.map((e) => e.reasoningEffort);
    const fast = fastTier(m);
    unique.set(m.model, { id: m.model, label: m.displayName || m.model, ...(efforts.length > 0 && { efforts, defaultEffort: m.defaultReasoningEffort ?? efforts[0] }), ...(fast && { fast }) });
  }
  return unique.size ? [...unique.values()] : null;
}

/** What it offers and whose account it is, each as far as it says. */
const about = (codex: RpcProcess) =>
  Promise.all([
    codex.request({ method: "model/list", params: { limit: MODELS_LISTED }, schema: Models }).then(modelsOf),
    codex.request({ method: "account/read", params: {}, schema: Account }).then((said) => said.account ?? null, () => null),
  ]);

/** Whether it's signed in, by its `login status`: "Logged in using ChatGPT", or "... using an API key"; signed out, it says "Not logged in" and fails. */
async function loginStatus(file: string, env: Record<string, string>): Promise<string | null> {
  const status = await exec(file, ["login", "status"], { env, timeout: ASK_MS }).then(
    (done) => `${done.stdout}\n${done.stderr}`,
    (error: unknown) => (error instanceof ExecError ? `${error.stdout}\n${error.stderr}` : ""),
  );
  if (/not logged in/i.test(status)) return null;
  if (!/logged in/i.test(status)) throw new Error("Codex didn't say whether it's signed in.");
  return status;
}

export async function look(env: Record<string, string>, home?: string): Promise<Look | Gone> {
  const file = codexAt(env);
  if (!file) return "missing";
  const status = await loginStatus(file, codexEnv(env, home));
  if (status === null) return "signed-out";
  const [models, account] = await asked({ path: file, ...(home && { home }) }, env, about).catch(() => [null, null] as const);
  const plan = account?.planType && account.planType !== "unknown" ? `ChatGPT ${account.planType.charAt(0).toUpperCase()}${account.planType.slice(1)}` : "ChatGPT plan";
  const how = /api key/i.test(status) ? "Codex with an OpenAI API key" : plan;
  return { found: { path: file, how, ...(account?.email && { account: account.email }), ...(home && { home }) }, models };
}

/** A limit's name, by how long it runs: "5-hour", "Weekly". */
function limitName(minutes: number | null | undefined): string {
  if (!minutes) return "Limit";
  if (minutes === WEEK) return "Weekly";
  return minutes < DAY ? `${Math.round(minutes / HOUR)}-hour` : `${Math.round(minutes / DAY)}-day`;
}

/** How much of its plan is used: its limits, the shorter first. */
export async function readUsage(found: Found, env: Record<string, string>): Promise<Usage["limits"]> {
  const { rateLimits } = await asked(found, env, (codex) => codex.request({ method: "account/rateLimits/read", params: {}, schema: RateLimits }));
  return [rateLimits.primary, rateLimits.secondary]
    .flatMap((w) => (w ? [w] : []))
    .sort((a, b) => (a.windowDurationMins ?? 0) - (b.windowDurationMins ?? 0))
    .map((w) => ({ name: limitName(w.windowDurationMins), used: w.usedPercent, resetsAt: w.resetsAt ? w.resetsAt * 1000 : null }));
}

/**
 * The Codex CLI the app comes with (docs/design.md, Providers), as it does Claude Code (claude-code.ts's bundledClaude).
 * Packaged, the app's own chip's, in its resources (electron-builder.yml, scripts/codex.mjs); from source, npm's for this
 * machine (@openai/codex's, in vendor/<its target>/bin).
 */
export function bundledCodex(): string | null {
  const name = process.platform === "win32" ? "codex.exe" : "codex";
  if (app.isPackaged) return path.join(process.resourcesPath, "codex", name);
  try {
    const vendor = path.join(path.dirname(createRequire(require.resolve("@openai/codex/package.json")).resolve(`@openai/codex-${process.platform}-${process.arch}/package.json`)), "vendor");
    return fs.readdirSync(vendor).map((target) => path.join(vendor, target, "bin", name)).find((file) => fs.existsSync(file)) ?? null;
  } catch {
    return null;
  }
}

/**
 * That the Codex the app comes with runs, and the program beside it that its web search runs in (codex-tools.ts's appServer):
 * for the smoke test, of the app as it's packaged. Without that program its chats go on, only with no web search.
 */
export async function bundledCodexRuns(): Promise<void> {
  const file = bundledCodex();
  if (!file) throw new Error("the app has no Codex");
  const host = path.join(path.dirname(file), path.basename(file).replace("codex", "codex-code-mode-host"));
  await exec(file, ["--version"], { timeout: START_MS });
  await exec(host, ["--help"], { timeout: START_MS });
}

/** Where `codex` might be, as claude-code.ts's candidates are: the one the app comes with first (bundledCodex), then on PATH and where installers put it. */
function candidates(env: Record<string, string>): (string | null)[] {
  const checks = standIns(["codex"]);
  if (checks) return checks;
  const home = os.homedir();
  return [bundledCodex(), ...pathDirs(env.PATH).map((dir) => path.join(dir, "codex")), path.join(home, ".local/bin/codex"), "/opt/homebrew/bin/codex", "/usr/local/bin/codex"];
}

/** The codex to run (docs/design.md, Providers): the app's own, as Claude Code's is; the first of the others only in a build without it. */
export const codexAt = (env: Record<string, string>): string | null => candidates(env).find(isProgram) ?? null;
