/**
 * Coding harnesses: how a chat's agent manages context, tools, session reuse, and post-turn hooks,
 * orthogonal to which LLM/provider (`model`, `effort`, `fast`) runs the turn.
 */
export type HarnessId =
  | "default"
  | "egm-elephant"
  | "egm-goldfish"
  | "spec-kit"
  | "gsd-core"
  | "harness2"
  | "rrsi";

export type HarnessCategory = "builtin" | "spec" | "self-improving";
export type HarnessInstallKind = "repo" | "python-uv";

export interface HarnessOption {
  id: HarnessId;
  label: string;
  description: string;
  category: HarnessCategory;
  /** False hides or disables harnesses not yet available in this build. */
  available: boolean;
  /** Upstream git repository installed into Void's user-data directory when not bundled. */
  repoUrl?: string;
  /** Folder name shared by related modes (e.g. both EGM modes share `elephant-goldfish-model`). */
  packageName?: string;
  /** How to install the upstream checkout (`repo` = git clone only, `python-uv` = clone + Python 3.12 venv). */
  installKind?: HarnessInstallKind;
}

export interface HarnessStatus {
  id: HarnessId;
  installed: boolean;
  /** Where the upstream harness lives (if external). */
  source: "builtin" | "bundled" | "installed" | "missing";
  location?: string;
  /** Missing runtime tool required before installing (checked pre-flight before cloning). */
  missingPrereq?: "uv";
}

export const HARNESS_CATEGORIES: readonly { id: HarnessCategory; label: string }[] = [
  { id: "builtin", label: "Built-in" },
  { id: "spec", label: "Spec-Driven" },
  { id: "self-improving", label: "Self-Improving" },
];

export const DEFAULT_HARNESS: HarnessId = "default";

const DEFAULT_OPTION: HarnessOption = {
  id: "default",
  label: "Default",
  description: "Standard coding agent session",
  category: "builtin",
  available: true,
};

export const HARNESS_OPTIONS: readonly HarnessOption[] = [
  DEFAULT_OPTION,
  {
    id: "egm-elephant",
    label: "Elephant",
    description: "Long-context design & spec drafting (EGM)",
    category: "spec",
    available: true,
    repoUrl: "https://github.com/google/elephant-goldfish-model.git",
    packageName: "elephant-goldfish-model",
    installKind: "repo",
  },
  {
    id: "egm-goldfish",
    label: "Goldfish",
    description: "Fresh zero-context review & spec execution (EGM)",
    category: "spec",
    available: true,
    repoUrl: "https://github.com/google/elephant-goldfish-model.git",
    packageName: "elephant-goldfish-model",
    installKind: "repo",
  },
  {
    id: "spec-kit",
    label: "Spec Kit",
    description: "Specify → Plan → Tasks → Implement (github/spec-kit)",
    category: "spec",
    available: true,
    repoUrl: "https://github.com/github/spec-kit.git",
    packageName: "spec-kit",
    installKind: "repo",
  },
  {
    id: "gsd-core",
    label: "GSD Core",
    description: "Anti-context-rot phase loop (open-gsd/gsd-core)",
    category: "spec",
    available: true,
    repoUrl: "https://github.com/open-gsd/gsd-core.git",
    packageName: "gsd-core",
    installKind: "repo",
  },
  {
    id: "harness2",
    label: "Harness²",
    description: "Recursive scaffolding engine (google-research/harness2)",
    category: "self-improving",
    available: true,
    repoUrl: "https://github.com/google-research/harness2.git",
    packageName: "harness2",
    installKind: "python-uv",
  },
  {
    id: "rrsi",
    label: "RRSI",
    description: "Regularized self-improvement + critic/pruner (google-research/rrsi)",
    category: "self-improving",
    available: true,
    repoUrl: "https://github.com/google-research/rrsi.git",
    packageName: "rrsi",
    installKind: "python-uv",
  },
];

const AVAILABLE_IDS = new Set<string>(HARNESS_OPTIONS.filter((h) => h.available).map((h) => h.id));

export function isHarnessId(value: unknown): value is HarnessId {
  return typeof value === "string" && AVAILABLE_IDS.has(value);
}

export function harnessOf(value: unknown): HarnessId {
  return isHarnessId(value) ? value : DEFAULT_HARNESS;
}

export function harnessOption(id: HarnessId): HarnessOption {
  return HARNESS_OPTIONS.find((h) => h.id === id) ?? DEFAULT_OPTION;
}
