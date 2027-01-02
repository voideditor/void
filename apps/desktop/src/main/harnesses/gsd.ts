import { readFile } from "node:fs/promises";
import path from "node:path";
import type { HarnessAdapter } from "./index";
import { vendorPath } from "./vendor";

/**
 * GSD Core (`open-gsd/gsd-core`) adapter loading real upstream phase workflows verbatim.
 */
async function readWorkflow(name: string, limit = 5_000): Promise<string> {
  const file = vendorPath("gsd-core", path.join("gsd-core", "workflows", name));
  const raw = (await readFile(file, "utf8")).trim();
  return raw.length > limit ? `${raw.slice(0, limit)}\n…` : raw;
}

async function gsdInstructions(): Promise<string> {
  const [discuss, plan, execute, verify] = await Promise.all([
    readWorkflow("discuss-phase.md", 3_500),
    readWorkflow("plan-phase.md", 3_500),
    readWorkflow("execute-phase.md", 3_500),
    readWorkflow("verify-work.md", 3_500),
  ]);
  return [
    "",
    "ACTIVE CODING HARNESS: GSD Core (open-gsd/gsd-core).",
    "You ARE actively running inside the GSD Core harness in Void.",
    "Work in small, verifiable phases (Discuss -> Plan -> Execute -> Verify) to prevent context rot.",
    "- Keep each step concise, grounded in files/tests, and verify outcomes before moving to the next phase.",
    "- Upstream workflows loaded verbatim from gsd-core/workflows/:",
    "",
    `<upstream-harness source="open-gsd/gsd-core">`,
    `<workflow name="discuss-phase.md">\n${discuss}\n</workflow>`,
    `<workflow name="plan-phase.md">\n${plan}\n</workflow>`,
    `<workflow name="execute-phase.md">\n${execute}\n</workflow>`,
    `<workflow name="verify-work.md">\n${verify}\n</workflow>`,
    `</upstream-harness>`,
  ].join("\n");
}

export const gsdCoreHarness: HarnessAdapter = {
  id: "gsd-core",
  prepare: async () => ({
    id: "gsd-core",
    systemSuffix: await gsdInstructions(),
    toolPolicy: "full",
    historyPolicy: "full",
    reuseSession: true,
  }),
};

