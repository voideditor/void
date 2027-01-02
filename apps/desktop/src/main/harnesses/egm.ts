import { readFile } from "node:fs/promises";
import path from "node:path";
import type { HarnessAdapter } from "./index";
import { vendorPath } from "./vendor";

/**
 * Elephant–Goldfish Model (EGM) adapter backed directly by the upstream
 * `google/elephant-goldfish-model` checkout in `vendor/elephant-goldfish-model`.
 */
const MAX_SECTION_CHARS = 18_000;

async function readVendorDoc(relPath: string, limit = MAX_SECTION_CHARS): Promise<string> {
  const file = vendorPath("elephant-goldfish-model", relPath);
  const raw = (await readFile(file, "utf8")).trim();
  return raw.length > limit ? `${raw.slice(0, limit)}\n…` : raw;
}

async function elephantInstructions(): Promise<string> {
  const [router, draft] = await Promise.all([
    readVendorDoc(path.join("skills", "egm", "SKILL.md"), 6_000),
    readVendorDoc(path.join("skills", "egm-draft", "SKILL.md"), 12_000),
  ]);
  return [
    "",
    "ACTIVE CODING HARNESS: EGM Elephant (google/elephant-goldfish-model).",
    "You ARE actively running inside the Elephant phase of the Elephant–Goldfish Model in Void.",
    "Your mutating code/shell tools are intentionally disabled (read-only spec mode). Interview the user, surface blind spots, and draft a clear specification before suggesting Goldfish review or Default implementation.",
    "",
    `<upstream-harness source="google/elephant-goldfish-model" mode="elephant">`,
    "Source files loaded verbatim from vendor/elephant-goldfish-model:",
    "",
    "<skill path=\"skills/egm/SKILL.md\">",
    router,
    "</skill>",
    "",
    "<skill path=\"skills/egm-draft/SKILL.md\">",
    draft,
    "</skill>",
    "</upstream-harness>",
  ].join("\n");
}

async function goldfishInstructions(): Promise<string> {
  const [review, zoomOut, comprehension, designCritic, readiness] = await Promise.all([
    readVendorDoc(path.join("skills", "egm-review", "SKILL.md"), 8_000),
    readVendorDoc(path.join(".claude-plugin", "agents", "zoom_out.md"), 4_000),
    readVendorDoc(path.join(".claude-plugin", "agents", "comprehension.md"), 4_000),
    readVendorDoc(path.join(".claude-plugin", "agents", "design_critic.md"), 4_000),
    readVendorDoc(path.join(".claude-plugin", "agents", "implementation_readiness.md"), 4_000),
  ]);
  return [
    "",
    "ACTIVE CODING HARNESS: EGM Goldfish (google/elephant-goldfish-model).",
    "You ARE actively running inside the Goldfish phase of the Elephant–Goldfish Model in Void.",
    "This turn intentionally started with NO prior conversation memory (Goldfish isolation). Treat only the current message, referenced specs, and repository files as ground truth.",
    "",
    `<upstream-harness source="google/elephant-goldfish-model" mode="goldfish">`,
    "This turn started with NO prior conversation memory (Goldfish isolation).",
    "Source files loaded verbatim from vendor/elephant-goldfish-model:",
    "",
    "<skill path=\"skills/egm-review/SKILL.md\">",
    review,
    "</skill>",
    "",
    "<agent path=\".claude-plugin/agents/zoom_out.md\">",
    zoomOut,
    "</agent>",
    "",
    "<agent path=\".claude-plugin/agents/comprehension.md\">",
    comprehension,
    "</agent>",
    "",
    "<agent path=\".claude-plugin/agents/design_critic.md\">",
    designCritic,
    "</agent>",
    "",
    "<agent path=\".claude-plugin/agents/implementation_readiness.md\">",
    readiness,
    "</agent>",
    "</upstream-harness>",
  ].join("\n");
}

/** Elephant: original upstream EGM router + drafting workflow, spec-only tool gating, full history. */
export const egmElephantHarness: HarnessAdapter = {
  id: "egm-elephant",
  prepare: async () => ({
    id: "egm-elephant",
    systemSuffix: await elephantInstructions(),
    toolPolicy: "spec-only",
    historyPolicy: "full",
    reuseSession: true,
  }),
};

/** Goldfish: original upstream EGM review skill + reviewer personas with zero prior history & fresh session. */
export const egmGoldfishHarness: HarnessAdapter = {
  id: "egm-goldfish",
  prepare: async () => ({
    id: "egm-goldfish",
    systemSuffix: await goldfishInstructions(),
    toolPolicy: "full",
    historyPolicy: "latest-only",
    reuseSession: false,
  }),
};
