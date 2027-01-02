import { onFirstAccount } from "./providers";
import type { AiSettings, ChatDefaults, Effort, ModelOption, Thread } from "./types";

/**
 * A chat's settings are its own (docs/design.md, A chat's settings): its model, how hard it thinks, its fast mode, and whether
 * commands and file changes run without asking (Full access). Picked for a chat, they change for it alone, and become its
 * kind's latest, which a new chat of its kind starts with: a side chat's (`side`), or every other's (`main`: a task's Swarm
 * Manager's and its agents', the task box's and Settings' too).
 */
export type SettingsKind = "main" | "side";

/** A chat's own settings, as saved on it. */
export type OwnSettings = Pick<Thread, "model" | "effort" | "fast" | "autoApprove">;

/** What a chat's pickers changed. */
export interface SettingsChange {
  model?: string;
  effort?: Effort;
  fast?: boolean;
  autoApprove?: boolean;
}

/** A chat's settings as its replies go by them. */
export interface ChatSettings {
  /** Its model; none with no provider. */
  option: ModelOption | undefined;
  /** Its model's effort, picked; none, the model's default. */
  effort: Effort | undefined;
  fast: boolean;
  autoApprove: boolean;
}

type Chat = OwnSettings & Pick<Thread, "role">;

export const kindOf = (thread: Pick<Thread, "role">): SettingsKind => (thread.role === "side" ? "side" : "main");
const latestOf = (ai: AiSettings, kind: SettingsKind): ChatDefaults => (kind === "side" ? ai.side : ai);
const optionOf = (ai: AiSettings, id: string | null | undefined) => ai.models.find((m) => m.id === id);
/** The first model there is to reply: not one whose provider's lost, but where every one's is. */
export const firstModel = (models: ModelOption[]): ModelOption | undefined => models.find((m) => !m.off) ?? models.at(0);
/** The same model on another of its provider's accounts: the one it was on removed, or on another computer. */
export const onAnotherAccount = (models: ModelOption[], id: string | null | undefined): ModelOption | undefined =>
  id ? models.find((m) => !m.off && onFirstAccount(m.id) === onFirstAccount(id)) : undefined;
/** `effort`, where `option` has it. */
const levelOf = (option: ModelOption, effort: Effort | null | undefined) => (effort && option.efforts.includes(effort) ? effort : undefined);

/** The effort a model's at in its kind's latest: as picked last for it; a side chat's, Low till one's picked (where it has Low). */
function effortIn(ai: AiSettings, kind: SettingsKind, option: ModelOption): Effort | undefined {
  return levelOf(option, latestOf(ai, kind).efforts[option.id]) ?? (kind === "side" ? levelOf(option, "low") : undefined);
}

/** A chat set to `option`, as its kind's latest has it: its effort and fast mode. */
function latestFor(ai: AiSettings, kind: SettingsKind, option: ModelOption): OwnSettings {
  const effort = effortIn(ai, kind, option);
  return { model: option.id, ...(effort && { effort }), ...(option.fast && latestOf(ai, kind).fast[option.id] && { fast: true as const }) };
}

/** What a new chat of `kind` starts with: its kind's latest. */
export function newSettings(ai: AiSettings, kind: SettingsKind): OwnSettings {
  const latest = latestOf(ai, kind);
  const option = optionOf(ai, latest.model) ?? optionOf(ai, ai.model) ?? firstModel(ai.models);
  return { ...(option && latestFor(ai, kind, option)), autoApprove: latest.autoApprove };
}

/**
 * A chat's settings, as its replies go by them: its own; a chat from before each had its own (no autoApprove saved), the
 * app's as they were then. A model whose provider was removed: the same on another of its accounts, else its kind's latest's.
 * One whose provider's only lost (signed out, say: `off`) stays the chat's, disabled: never another in its place unasked.
 */
export function settingsOf(thread: Chat, ai: AiSettings): ChatSettings {
  const own = thread.autoApprove !== undefined;
  const defaults = own ? latestOf(ai, kindOf(thread)) : ai.before;
  const option = optionOf(ai, thread.model) ?? onAnotherAccount(ai.models, thread.model) ?? optionOf(ai, defaults.model) ?? optionOf(ai, ai.model) ?? firstModel(ai.models);
  const autoApprove = thread.autoApprove ?? defaults.autoApprove;
  if (!option) return { option, effort: undefined, fast: false, autoApprove };
  const effort = levelOf(option, thread.effort) ?? (own ? undefined : levelOf(option, defaults.efforts[option.id]));
  const fast = !!option.fast && (thread.fast ?? (!own && defaults.fast[option.id] === true));
  return { option, effort, fast, autoApprove };
}

/** `settings` with the effort or fast mode picked: thrown for one its model hasn't. */
function withLevels(settings: OwnSettings, option: ModelOption, { effort, fast }: SettingsChange): OwnSettings {
  if (effort !== undefined && !levelOf(option, effort)) throw new Error("Unknown effort.");
  if (fast && !option.fast) throw new Error("This model has no fast mode.");
  const { effort: was, fast: wasFast, ...rest } = settings;
  const level = effort ?? was;
  return { ...rest, ...(level && { effort: level }), ...((fast ?? wasFast === true) && { fast: true as const }) };
}

/**
 * A chat's settings with `change` made: all its own from then on (a chat from before each had its own, as it's gone by till
 * now). A model picked: its effort and fast mode as its kind's latest has them for it. Thrown for one it can't have.
 */
export function changedSettings(thread: Chat, ai: AiSettings, change: SettingsChange): OwnSettings {
  const now = settingsOf(thread, ai);
  const option = change.model === undefined ? now.option : optionOf(ai, change.model);
  if (!option) throw new Error("Unknown model.");
  const kept = { model: option.id, ...(now.effort && { effort: now.effort }), ...(now.fast && { fast: true as const }) };
  const base = option.id === now.option?.id ? kept : latestFor(ai, kindOf(thread), option);
  return { ...withLevels(base, option, change), autoApprove: change.autoApprove ?? now.autoApprove };
}

/**
 * A chat another starts (an agent the Main agent starts, a commit's review): `parent`'s settings, but for its model where
 * another's given (its effort and fast mode then that model's defaults). A parent from before each had its own, as it goes.
 */
export function inheritedSettings(parent: OwnSettings, model?: string): OwnSettings {
  const same = model === undefined || model === parent.model;
  const on = model ?? parent.model;
  return {
    ...(on !== undefined && { model: on }),
    ...(same && parent.effort && { effort: parent.effort }),
    ...(same && parent.fast && { fast: true as const }),
    ...(parent.autoApprove !== undefined && { autoApprove: parent.autoApprove }),
  };
}

/** The chat with `settings` its own, in place of what it had. */
export const withSettings = <T extends OwnSettings>({ effort: _effort, fast: _fast, ...thread }: T, settings: OwnSettings) => ({ ...thread, ...settings });

/** Puts `settings` on the chat as saved, its own in place of what it had. */
export function putSettings(thread: OwnSettings, settings: OwnSettings): void {
  delete thread.effort;
  delete thread.fast;
  Object.assign(thread, settings);
}

/** A chat that may wait for its own model, a quit having cut it off as it wasn't there (main/resumeAfterQuit.ts). */
type Waiting = Pick<Thread, "model" | "failed">;

/**
 * A chat's settings changed (changedSettings's) as it waits for its own model: another picked, it waits no more (endsModelWait);
 * anything else changed, its model stays its own, not the one its settings fall back to meanwhile.
 */
export const keptWhileWaiting = (thread: Waiting, next: OwnSettings, change: SettingsChange): OwnSettings =>
  thread.failed?.model && change.model === undefined && thread.model ? { ...next, model: thread.model } : next;

/** Whether a change ends a chat's wait for its own model: another model picked, it's Interrupted from then, for Resume on that one. */
export const endsModelWait = (thread: Waiting, change: SettingsChange): boolean => !!thread.failed?.model && change.model !== undefined && change.model !== thread.model;
