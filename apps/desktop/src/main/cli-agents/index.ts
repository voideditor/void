import path from "node:path";
import { z } from "zod";
import { readJson, writeJson } from "../store";
import { ACP_AGENTS } from "./acp";
import { claudeCode } from "./claude-code";
import { codex } from "./codex";
import { within } from "./rpc";
import { AgentModel, Found, notHere, notSignedIn, type Agent, type Levels, type SignIn } from "./types";

export type { Agent, Found, SignIn } from "./types";

/** Every agent the app runs as its own program: Claude Code, Codex, then the ACP registry's. */
export const AGENTS: Agent[] = [claudeCode, codex, ...ACP_AGENTS];

/** An agent found here, signed in, and what it offers. */
const Here = z.object({ found: Found, models: z.array(AgentModel) });
export type Here = z.infer<typeof Here>;
type All = Record<string, Here | null>;
const Saved = z.record(z.string(), Here.nullable());

const LOOK_MS = 30_000;
const KEEP_MS = 10 * 60_000;

/** An agent looked for again, with what turns learned of its models' efforts before, where the look doesn't say them. */
function withLearned(now: Here | null, before: Here | null | undefined): Here | null {
  if (!now || !before) return now;
  const models = now.models.map((m) => {
    const old = m.efforts ? undefined : before.models.find((b) => b.id === m.id && b.efforts);
    return old ? { ...m, efforts: old.efforts, ...(old.defaultEffort && { defaultEffort: old.defaultEffort }) } : m;
  });
  return { ...now, models };
}

/** Null when it isn't here (or didn't say in time). */
function lookFor(agent: Agent, env: Record<string, string>): Promise<Here | null> {
  const look = async () => {
    const found = await agent.find(env);
    return found && { found, models: await agent.models(found, env) };
  };
  return within(look(), LOOK_MS).catch(() => null);
}

/**
 * The agents on this computer, signed in, and their models: as last looked for (kept in `cli-agents.json`, so the app
 * starts with them), looked for again in the background every few minutes. For checks (`mock`), none: they're never run.
 */
export class CliAgents {
  private known: Promise<All> | null = null;
  private lookedAt = 0;
  private readonly file: string;

  constructor(
    dir: string,
    private readonly options: { mock: boolean; env: () => Promise<Record<string, string>>; changed: () => void },
  ) {
    this.file = path.join(dir, "cli-agents.json");
  }

  private async keep(all: All): Promise<All> {
    this.known = Promise.resolve(all);
    await writeJson(this.file, all).catch(() => {});
    return all;
  }

  /** Looks for every agent again, keeping what turns learned since (`before`). */
  private async lookAll(before: All | null): Promise<All> {
    const env = await this.options.env();
    const prior = (id: string) => (before && Object.hasOwn(before, id) ? before[id] : null);
    return this.keep(Object.fromEntries(await Promise.all(AGENTS.map(async (agent) => [agent.id, withLearned(await lookFor(agent, env), prior(agent.id))] as const))));
  }

  async here(): Promise<All> {
    if (this.options.mock) return {};
    if (!this.known) {
      this.lookedAt = Date.now();
      this.known = readJson<unknown>(this.file)
        .then((saved) => Saved.parse(saved))
        .catch(() => this.lookAll(null));
    } else if (Date.now() - this.lookedAt > KEEP_MS) {
      this.lookedAt = Date.now();
      void this.known.then((before) => this.lookAll(before)).then(() => this.options.changed(), () => {});
    }
    return this.known;
  }

  /** Looks for one agent again now (connecting it in Settings). */
  async lookAgain(id: string): Promise<Here | null> {
    const agent = this.options.mock ? undefined : AGENTS.find((a) => a.id === id);
    if (!agent) return null;
    const all = await this.here();
    const here = withLearned(await lookFor(agent, await this.options.env()), Object.hasOwn(all, id) ? all[id] : null);
    await this.keep({ ...all, [id]: here });
    return here;
  }

  /**
   * Signs in to an agent (Settings › Providers' Sign in): at once if it's signed in here already, else once its own sign-in's
   * done (`signIn`). For checks (`mock`), there's none to run.
   */
  async signIn(id: string, signIn: Omit<SignIn, "env">): Promise<Here> {
    const agent = AGENTS.find((a) => a.id === id);
    if (!agent) throw new Error("Unknown provider.");
    if (this.options.mock) throw notHere(agent.name);
    const before = await this.lookAgain(id);
    if (before) return before;
    signIn.signal.throwIfAborted();
    await agent.signIn({ ...signIn, env: await this.options.env() });
    const after = await this.lookAgain(id);
    if (!after) throw notSignedIn(agent.name);
    return after;
  }

  /** A model's efforts as a turn with it found them (an ACP agent says them only for the model its session's on), kept with it. */
  async learned(id: string, model: string, levels: Levels): Promise<void> {
    const all = await this.here();
    const here = Object.hasOwn(all, id) ? all[id] : null;
    const known = here?.models.find((m) => m.id === model);
    const defaultEffort = levels.defaultEffort ?? known?.defaultEffort;
    if (!here || !known || (JSON.stringify(known.efforts) === JSON.stringify(levels.efforts) && known.defaultEffort === defaultEffort)) return;
    const models = here.models.map((m) => (m === known ? { ...m, efforts: levels.efforts ?? [], ...(defaultEffort && { defaultEffort }) } : m));
    await this.keep({ ...all, [id]: { ...here, models } });
    this.options.changed();
  }
}
