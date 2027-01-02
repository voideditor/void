import { readFile } from "node:fs/promises";
import type { HarnessAdapter } from "./index";
import { vendorPath } from "./vendor";

/**
 * GitHub Spec Kit (`github/spec-kit`) adapter loading real upstream templates verbatim.
 */
async function readTemplate(name: string, limit = 5_000): Promise<string> {
  const file = vendorPath("spec-kit", "templates", name);
  const raw = (await readFile(file, "utf8")).trim();
  return raw.length > limit ? `${raw.slice(0, limit)}\n…` : raw;
}

async function specKitInstructions(): Promise<string> {
  const [constitution, spec, plan, tasks] = await Promise.all([
    readTemplate("constitution-template.md", 3_000),
    readTemplate("spec-template.md", 4_000),
    readTemplate("plan-template.md", 4_000),
    readTemplate("tasks-template.md", 4_000),
  ]);
  return [
    "",
    "ACTIVE CODING HARNESS: Spec Kit (github/spec-kit).",
    "You ARE actively running inside GitHub's Spec Kit harness in Void.",
    "Follow the phased Spec-Driven Development sequence: Specify -> Plan -> Tasks -> Implement.",
    "- Keep requirements, architecture plan, and ordered atomic tasks explicit before writing code.",
    "- Use the verbatim upstream templates below (from vendor/spec-kit/templates/):",
    "",
    `<upstream-harness source="github/spec-kit">`,
    `<template name="constitution-template.md">\n${constitution}\n</template>`,
    `<template name="spec-template.md">\n${spec}\n</template>`,
    `<template name="plan-template.md">\n${plan}\n</template>`,
    `<template name="tasks-template.md">\n${tasks}\n</template>`,
    `</upstream-harness>`,
  ].join("\n");
}

export const specKitHarness: HarnessAdapter = {
  id: "spec-kit",
  prepare: async () => ({
    id: "spec-kit",
    systemSuffix: await specKitInstructions(),
    toolPolicy: "full",
    historyPolicy: "full",
    reuseSession: true,
  }),
};
