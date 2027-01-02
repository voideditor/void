import { DEFAULT_HARNESS, harnessOf, type HarnessId } from "../shared/harnesses";
import { onAnotherAccount, type SettingsChange, type SettingsKind } from "../shared/chatSettings";
import type { ChatDefaults, Effort, ModelOption } from "../shared/types";
import { serialized } from "./layout";
import { readJson, writeJson } from "./store";

// The chats' settings file (chat-settings.json, in the app's folder): the latest picked for each kind of chat, which a new
// one starts with (shared/chatSettings.ts): a task's chats' at its top, a side chat's in `side`; the app's from before each
// chat had its own (`before`).

/** A kind's latest, as saved: `fast`, the models whose fast mode is on. */
type Saved = { model?: string; autoApprove?: boolean; harness?: HarnessId; efforts?: Record<string, Effort>; fast?: Record<string, boolean> };
export type SavedSettings = Saved & {
  side?: Saved;
  before?: Saved;
};

let file = "";
/** Where they're kept: set as the app starts. */
export const keepSettingsIn = (path: string): void => {
  file = path;
};

/** Drop the old task mode. keepBefore writes the remaining settings back on startup. */
export async function saved(): Promise<SavedSettings> {
  const { mode: _, ...settings } = (await readJson<SavedSettings & { mode?: unknown }>(file)) ?? {};
  return settings;
}

export const save = (change: (current: SavedSettings) => SavedSettings) =>
  serialized(async () => {
    const current = await saved();
    await writeJson(file, { ...current, ...change(current) });
  });

/**
 * Once, as the app first starts with each chat's settings its own: the app's then, which the chats from before go by (asking
 * first, unless Full access was picked). A new install's first start (`fresh`): Full access, the latest its new chats start
 * with (the user's call, Dec 31: "should default start with full access, not ask mode"). An install from before with none
 * picked still asks first: never Full access unasked.
 */
export const keepBefore = (fresh: boolean) =>
  save(({ before, model, efforts = {}, fast = {}, autoApprove }) => {
    if (before) return {};
    const was = { ...(model !== undefined && { model }), efforts, fast, autoApprove: autoApprove ?? false };
    return { before: was, ...(fresh && autoApprove === undefined && { autoApprove: true }) };
  });

/** A kind's latest, as the page may know it: the models it names offered; what it hasn't saved, `fallback`'s. */
export function defaultsOf(kept: Saved, models: ModelOption[], fallback: Pick<ChatDefaults, "model" | "autoApprove">): ChatDefaults {
  const has = (id: string) => models.find((m) => m.id === id);
  const efforts = Object.entries(kept.efforts ?? {}).filter(([id, effort]) => has(id)?.efforts.includes(effort));
  const fast = Object.entries(kept.fast ?? {}).filter(([id, on]) => on && has(id)?.fast);
  const model = (has(kept.model ?? "") ?? onAnotherAccount(models, kept.model))?.id ?? fallback.model;
  const harness = kept.harness !== undefined ? harnessOf(kept.harness) : DEFAULT_HARNESS;
  return { model, autoApprove: kept.autoApprove ?? fallback.autoApprove, efforts: Object.fromEntries(efforts), fast: Object.fromEntries(fast), ...(harness !== DEFAULT_HARNESS && { harness }) };
}

/** A chat's change, its kind's latest from now on for what it changed (an effort and fast mode by its model, `model`). */
export const keepLatest = (kind: SettingsKind, model: string, change: SettingsChange) =>
  save((current) => {
    const was = (kind === "side" ? current.side : current) ?? {};
    const latest: Saved = {
      ...(change.model !== undefined && { model: change.model }),
      ...(change.effort !== undefined && { efforts: { ...was.efforts, [model]: change.effort } }),
      ...(change.fast !== undefined && { fast: { ...was.fast, [model]: change.fast } }),
      ...(change.autoApprove !== undefined && { autoApprove: change.autoApprove }),
      ...(change.harness !== undefined && { harness: change.harness }),
    };
    return kind === "side" ? { side: { ...was, ...latest } } : latest;
  });

/** Whether a chat's tool calls run without asking: its own Full access; a chat from before each had its own, the app's then. */
export const autoApprovedIn = (thread: { autoApprove?: boolean } | null | undefined, kept: SavedSettings): boolean =>
  thread?.autoApprove ?? (kept.before ?? kept).autoApprove === true;
