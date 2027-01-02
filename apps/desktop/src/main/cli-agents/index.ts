import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { baseProvider, isAccount } from "../../shared/providers";
import { readJson, writeJson } from "../store";
import { ACP_AGENTS } from "./acp";
import { claudeCode } from "./claude-code";
import { codex } from "./codex";
import { within } from "./rpc";
import { AgentModel, Found, Gone, notHere, notSignedIn, Usage, type Agent, type Levels, type Look, type SignIn } from "./types";

export type { Agent, Found, SignIn } from "./types";

/** Every agent the app runs as its own program: Claude Code, Codex, then the ACP registry's. */
export const AGENTS: Agent[] = [claudeCode, codex, ...ACP_AGENTS];

/** The agent a connection's to: by its own ID, or an account's added beside it, where it can have several. */
export const agentOf = (id: string): Agent | undefined => AGENTS.find((agent) => agent.id === id || (agent.accounts && isAccount(id) && agent.id === baseProvider(id)));

/** An agent found here, signed in, and what it offers; how much of its plan was used, as last read. */
const Here = z.object({ found: Found, models: z.array(AgentModel), usage: Usage.optional() });
export type Here = z.infer<typeof Here>;
/** What's known of an agent: here, or gone, as it said; null, never found here. */
export type Known = Here | Gone | null;
type All = Record<string, Known>;
const Saved = z.record(z.string(), z.union([Here, Gone]).nullable());

export const isHere = (known: Known | undefined): known is Here => typeof known === "object" && known !== null;

const LOOK_MS = 30_000;
const KEEP_MS = 10 * 60_000;
/** One that was here and says it's signed out is asked again after this, before it's believed. */
const CONFIRM_MS = 5000;
/** Those lost are looked for again this often at most, as they're shown. */
const RECHECK_MS = 60_000;
/** How much of a plan is used is read again only once it's this old. */
const USAGE_MS = 60_000;

/** The models of an agent looked for again, with what turns learned of their efforts before, where the look doesn't say them. */
const withLearned = (now: AgentModel[], before: AgentModel[]): AgentModel[] =>
  now.map((m) => {
    const old = m.efforts ? undefined : before.find((b) => b.id === m.id && b.efforts);
    return old ? { ...m, efforts: old.efforts, ...(old.defaultEffort && { defaultEffort: old.defaultEffort }) } : m;
  });

/**
 * What's known of an agent after a look at it. One that couldn't tell (null) changes nothing, and what a look couldn't say (its
 * models, whose account it is) is as it was: a slow or an offline moment never takes a provider, or a chat's model, away.
 */
function after(agent: Agent, now: Look | Gone | null, before: Known | undefined): Known {
  if (now === null) return before ?? null;
  if (typeof now === "string") return now;
  const { found } = now;
  if (!isHere(before)) return { found, models: now.models ?? agent.fallback };
  const account = found.account ?? before.found.account;
  const models = now.models ? withLearned(now.models, before.models) : before.models;
  // Signed in as someone else since, what was used is theirs no more.
  const { usage } = account === before.found.account ? before : {};
  return { found: { ...found, ...(account && { account }) }, models, ...(usage && { usage }) };
}

/**
 * The agents on this computer, signed in, and their models: as last looked for (kept in `cli-agents.json`, so the app
 * starts with them), looked for again in the background every few minutes. An agent that can have several accounts has a
 * connection for each: the user's own login on this computer, by its ID, then those added beside it in Settings, each with its
 * login in a folder of its own. For checks (`mock`), none: they're never run.
 */
export class CliAgents {
  private known: Promise<All> | null = null;
  private lookedAt = 0;
  private readonly recheckedAt = new Map<string, number>();
  private readonly usageAskedAt = new Map<string, number>();
  private reading: Promise<void> | null = null;
  private readonly file: string;

  constructor(
    private readonly dir: string,
    private readonly options: { mock: boolean; env: () => Promise<Record<string, string>>; changed: () => void },
  ) {
    this.file = path.join(dir, "cli-agents.json");
  }

  /** The folder an added account's login is in; none, the user's own login. */
  private homeOf(id: string): string | undefined {
    return isAccount(id) ? path.join(this.dir, "accounts", id) : undefined;
  }

  /** The accounts added in Settings, as it saves them (providers/index.ts). */
  private async accounts(): Promise<string[]> {
    const saved = await readJson<Record<string, unknown>>(path.join(this.dir, "providers.json")).catch(() => null);
    return Object.keys(saved ?? {}).filter(isAccount);
  }

  /** Changes what's known, from what it is by then (looks, turns and usage each add to it), and keeps it. */
  private async change(edit: (all: All) => All): Promise<void> {
    this.known = this.here().then(edit);
    const all = await this.known;
    await writeJson(this.file, all).catch(() => {});
  }

  /** Looks for one now; null when it can't tell. */
  private async look(agent: Agent, id: string): Promise<Look | Gone | null> {
    return within(agent.look(await this.options.env(), this.homeOf(id)), LOOK_MS).catch(() => null);
  }

  /**
   * Looks for every one, and gives how that changes what's known. One that was here (`before`) and says it's signed out is asked
   * twice before it's believed.
   */
  private async lookAll(before: All): Promise<(all: All) => All> {
    const ids = [...AGENTS.map((agent) => agent.id), ...(await this.accounts())];
    const looks = await Promise.all(
      ids.map(async (id) => {
        const agent = agentOf(id);
        if (!agent) return [];
        const now = await this.look(agent, id);
        if (typeof now !== "string" || !isHere(before[id])) return [{ id, agent, now }];
        await new Promise((resolve) => setTimeout(resolve, CONFIRM_MS));
        return [{ id, agent, now: await this.look(agent, id) }];
      }),
    );
    // One removed as it was looked for stays so.
    const removed = (id: string, all: All) => id in before && !(id in all);
    return (all) => ({ ...all, ...Object.fromEntries(looks.flat().filter(({ id }) => !removed(id, all)).map(({ id, agent, now }) => [id, after(agent, now, all[id])])) });
  }

  async here(): Promise<All> {
    if (this.options.mock) return {};
    if (!this.known) {
      this.lookedAt = Date.now();
      this.known = readJson<unknown>(this.file)
        .then((saved) => Saved.parse(saved))
        .catch(async () => {
          const all = (await this.lookAll({}))({});
          await writeJson(this.file, all).catch(() => {});
          return all;
        });
    } else if (Date.now() - this.lookedAt > KEEP_MS) {
      this.lookedAt = Date.now();
      void this.known.then((before) => this.lookAll(before)).then((seen) => this.change(seen)).then(() => this.options.changed(), () => {});
    }
    return this.known;
  }

  /** Looks for one agent again now (connecting it in Settings, a reply that needs it); null, it isn't one or isn't here. */
  async lookAgain(id: string): Promise<Here | null> {
    const agent = this.options.mock ? undefined : agentOf(id);
    if (!agent) return null;
    const before = (await this.here())[id];
    const now = await this.look(agent, id);
    await this.change((all) => ({ ...all, [id]: after(agent, now, all[id]) }));
    const known = (await this.here())[id];
    if (isHere(known) !== isHere(before)) this.options.changed();
    return isHere(known) ? known : null;
  }

  /** Those lost, looked for again in the background as they're shown: one that's back is back by itself. */
  recheck(ids: string[]): void {
    for (const id of ids) {
      if (Date.now() - (this.recheckedAt.get(id) ?? 0) < RECHECK_MS) continue;
      this.recheckedAt.set(id, Date.now());
      void this.lookAgain(id).catch(() => {});
    }
  }

  /**
   * Signs in to an agent (Settings › Providers' Sign in): at once if it's signed in here already, else once its own sign-in's
   * done (`signIn`). For checks (`mock`), there's none to run.
   */
  async signIn(id: string, signIn: Omit<SignIn, "env" | "home">): Promise<Here> {
    const agent = agentOf(id);
    if (!agent) throw new Error("Unknown provider.");
    if (this.options.mock) throw notHere(agent.name);
    const home = this.homeOf(id);
    if (home) await mkdir(home, { recursive: true, mode: 0o700 });
    const before = await this.lookAgain(id);
    if (before) return before;
    signIn.signal.throwIfAborted();
    await agent.signIn({ ...signIn, env: await this.options.env(), home });
    const after = await this.lookAgain(id);
    if (!after) throw notSignedIn(agent.name);
    return after;
  }

  /** An added account taken away: its login's folder goes with it. The user's own login on this computer is never touched. */
  async forget(id: string): Promise<void> {
    const home = this.homeOf(id);
    if (!home || this.options.mock) return;
    await this.change(({ [id]: _, ...rest }) => rest);
    await rm(home, { recursive: true, force: true });
  }

  /** Reads how much of each account's plan is used, where it was last asked a while ago, whether or not it said. */
  readUsage(): Promise<void> {
    if (this.options.mock) return Promise.resolve();
    this.reading ??= this.usageNow().finally(() => (this.reading = null));
    return this.reading;
  }

  private async usageNow(): Promise<void> {
    const [all, env] = await Promise.all([this.here(), this.options.env()]);
    const read = await Promise.all(
      Object.entries(all).map(async ([id, known]) => {
        const agent = agentOf(id);
        if (!isHere(known) || !agent?.usage || Date.now() - Math.max(known.usage?.at ?? 0, this.usageAskedAt.get(id) ?? 0) < USAGE_MS) return [];
        this.usageAskedAt.set(id, Date.now());
        const limits = await within(agent.usage(known.found, env), LOOK_MS).catch(() => null);
        return limits ? [{ id, usage: { at: Date.now(), limits } }] : [];
      }),
    );
    if (read.flat().length === 0) return;
    await this.change((now) => ({ ...now, ...Object.fromEntries(read.flat().flatMap(({ id, usage }) => (isHere(now[id]) ? [[id, { ...now[id], usage }]] : []))) }));
    this.options.changed();
  }

  /** A model's efforts as a turn with it found them (an ACP agent says them only for the model its session's on), kept with it. */
  async learned(id: string, model: string, levels: Levels): Promise<void> {
    const here = (await this.here())[id];
    const known = isHere(here) ? here.models.find((m) => m.id === model) : undefined;
    const defaultEffort = levels.defaultEffort ?? known?.defaultEffort;
    if (!known || (JSON.stringify(known.efforts) === JSON.stringify(levels.efforts) && known.defaultEffort === defaultEffort)) return;
    await this.change((all) => {
      const now = all[id];
      if (!isHere(now)) return all;
      return { ...all, [id]: { ...now, models: now.models.map((m) => (m.id === model ? { ...m, efforts: levels.efforts ?? [], ...(defaultEffort && { defaultEffort }) } : m)) } };
    });
    this.options.changed();
  }
}
