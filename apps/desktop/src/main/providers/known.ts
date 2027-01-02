import { baseProvider, type Off, type ProviderStatus } from "../../shared/providers";
import type { ModelOption } from "../../shared/types";
import { agentOf, AGENTS, type Known } from "../cli-agents";
import { jsonFile } from "../store";
import { LOCAL_RUNTIMES } from "./local";

/** A provider and its models, as the page's told of them. */
export interface Listed {
  status: ProviderStatus;
  models: ModelOption[];
}

/**
 * The providers there have been, as last listed (`known-providers.json`), so that one that goes without being removed in
 * Settings (signed out, not running, its key gone) stays, disabled, with its models: a chat on one keeps it, never put on
 * another provider's unasked (the user's call, Dec 24: "just gets disabled instead of disappearing and picking something
 * else").
 */
export class KnownProviders {
  private readonly file;

  constructor(file: string) {
    this.file = jsonFile<Record<string, Listed>>(() => file, () => ({}));
  }

  read(): Promise<Record<string, Listed>> {
    return this.file.read();
  }

  /** Those there now, kept as they are, where any has changed. How much of a plan is used isn't: it's read again. */
  async keep(now: Listed[]): Promise<void> {
    const kept = await this.file.read();
    const changed = now.flatMap(({ status: { usage: _, ...status }, models }) => {
      const listed = { status, models };
      return JSON.stringify(kept[status.id]) === JSON.stringify(listed) ? [] : [[status.id, listed] as const];
    });
    if (changed.length > 0) await this.file.change((all) => ({ ...all, ...Object.fromEntries(changed) }));
  }

  /** One removed in Settings: gone, not lost. */
  async forget(id: string): Promise<void> {
    if (id in (await this.file.read())) await this.file.change(({ [id]: _, ...rest }) => rest);
  }
}

/** Why one that's lost is: as its agent said; else by where it was found (`saved`, in Settings; the environment; this computer). */
export function whyOff(id: string, agent: Known | undefined, saved: boolean): Off {
  if (agentOf(id)) return typeof agent === "string" ? agent : "unknown";
  if (LOCAL_RUNTIMES.includes(id)) return "not-running";
  return saved ? "unknown" : "no-key";
}

/** One that was connected and isn't there, disabled, its models too; a runtime that's stopped, no longer said to be running. */
export const disabled = ({ status, models }: Listed, off: Off): Listed => ({
  status: { ...status, ...(off === "not-running" && { how: "" }), off },
  models: models.map((m) => ({ ...m, off: true as const })),
});

/** A coding agent connected in Settings that's been lost since before its models were kept: its name alone. */
export function nameOnly(id: string): Listed[] {
  const agent = agentOf(id);
  return agent ? [{ status: { id, name: agent.name, how: "", agent: true, ...(agent.accounts && { accounts: true as const }) }, models: [] }] : [];
}

/** Listed first of those there are, so the default model is one of theirs. */
const FIRST = ["anthropic", "openai"];

/**
 * Where one's listed, the least first: Anthropic and OpenAI; those saved in Settings, as saved (`saved`, their IDs); those
 * running here; the environment's; the coding agents. So a lost one stays in its place, and an account's by its provider's first.
 */
export function place(id: string, saved: string[]): number {
  const base = baseProvider(id);
  const agent = agentOf(id);
  const at = (kind: number, index: number) => (FIRST.includes(base) ? FIRST.indexOf(base) : FIRST.length) * 1e6 + kind * 1e4 + index;
  if (agent) return at(3, AGENTS.indexOf(agent));
  if (LOCAL_RUNTIMES.includes(id)) return at(1, LOCAL_RUNTIMES.indexOf(id));
  return saved.includes(base) ? at(0, saved.indexOf(base)) : at(2, 0);
}
