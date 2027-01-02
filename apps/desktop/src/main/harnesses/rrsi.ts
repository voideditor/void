import { readFile } from "node:fs/promises";
import path from "node:path";
import type { HarnessAdapter } from "./index";
import { vendorPath } from "./vendor";

/**
 * RRSI (`google-research/rrsi`) — Regularized Recursive Self-Improvement adapter.
 * Loads real upstream coding-domain skill & pattern docs verbatim from `domains/coding/`.
 */
async function readRrsiDoc(name: string, limit = 7_000): Promise<string> {
  const file = vendorPath("rrsi", path.join("domains", "coding", name));
  const raw = (await readFile(file, "utf8")).trim();
  return raw.length > limit ? `${raw.slice(0, limit)}\n…` : raw;
}

async function rrsiInstructions(): Promise<string> {
  const [skill, patterns] = await Promise.all([
    readRrsiDoc("SKILL.md", 6_500),
    readRrsiDoc("PATTERNS.md", 6_500),
  ]);
  return [
    "",
    "ACTIVE CODING HARNESS: RRSI (google-research/rrsi — Regularized Recursive Self-Improvement).",
    "You ARE actively running inside the RRSI harness in Void.",
    "Apply RRSI's regularization discipline on every iteration:",
    "- Proposal budget: bundle only the smallest cohesive set of edits needed for the task.",
    "- Critic check: reject task-specific shortcuts or overfitting that wouldn't generalize.",
    "- Pruner check: strip redundant instructions, dead code, and unnecessary token overhead.",
    "- Upstream coding-domain files loaded verbatim from domains/coding/:",
    "",
    `<upstream-harness source="google-research/rrsi">`,
    `<doc path="domains/coding/SKILL.md">\n${skill}\n</doc>`,
    `<doc path="domains/coding/PATTERNS.md">\n${patterns}\n</doc>`,
    `</upstream-harness>`,
  ].join("\n");
}

export const rrsiHarness: HarnessAdapter = {
  id: "rrsi",
  prepare: async () => ({
    id: "rrsi",
    systemSuffix: await rrsiInstructions(),
    toolPolicy: "full",
    historyPolicy: "full",
    reuseSession: true,
  }),
};

