import type { HarnessId } from "../../shared/harnesses";
import type { Thread } from "../../shared/types";
import { defaultHarness } from "./default";
import { egmElephantHarness, egmGoldfishHarness } from "./egm";
import { gsdCoreHarness } from "./gsd";
import { harness2Harness } from "./harness2";
import { rrsiHarness } from "./rrsi";
import { specKitHarness } from "./spec-kit";

/**
 * How a harness adjusts a single turn before Void calls either its built-in AI SDK loop or an external CLI/ACP agent.
 */
export type HarnessToolPolicy = "full" | "spec-only";
export type HarnessHistoryPolicy = "full" | "latest-only";

export interface HarnessTurnInput {
  thread: Thread;
  cwd: string | null;
  projectId: string | null;
}

export interface HarnessTurnPlan {
  id: HarnessId;
  /** Extra system-prompt instructions appended for this harness (empty string for "default"). */
  systemSuffix: string;
  /** "spec-only" restricts mutating code/shell tools so Elephant drafts specs instead of editing source code. */
  toolPolicy: HarnessToolPolicy;
  /** "latest-only" drops prior conversation history so Goldfish starts with zero memory. */
  historyPolicy: HarnessHistoryPolicy;
  /** False forces CLI/ACP agents to start a fresh session (never reuse thread.agentSession.id). */
  reuseSession: boolean;
}

export interface HarnessTurnOutcome {
  threadId: string;
  cwd: string | null;
  projectId: string | null;
  outcome: "done" | "error" | "stopped";
}

export interface HarnessAdapter {
  id: HarnessId;
  prepare: (input: HarnessTurnInput) => Promise<HarnessTurnPlan>;
  afterTurn?: (result: HarnessTurnOutcome) => Promise<void>;
}

const REGISTRY: Record<HarnessId, HarnessAdapter> = {
  default: defaultHarness,
  "egm-elephant": egmElephantHarness,
  "egm-goldfish": egmGoldfishHarness,
  "spec-kit": specKitHarness,
  "gsd-core": gsdCoreHarness,
  harness2: harness2Harness,
  rrsi: rrsiHarness,
};

export function getHarness(id: HarnessId): HarnessAdapter {
  return REGISTRY[id];
}

/**
 * Whether an existing CLI/ACP session may be resumed for the requested harness and agent.
 * Never resumes a session from a different harness or when `plan.reuseSession` is false (e.g. Goldfish).
 */
export function sessionForHarness(
  thread: Pick<Thread, "agentSession">,
  agentId: string,
  plan: Pick<HarnessTurnPlan, "id" | "reuseSession">,
): string | null {
  if (!plan.reuseSession) return null;
  const session = thread.agentSession;
  if (!session || session.agent !== agentId) return null;
  return (session.harness ?? "default") === plan.id ? session.id : null;
}
