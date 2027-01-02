import { tool, type ToolSet } from "ai";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const HARNESS_DIR = path.join(".void", "harness2");
const PROMPT_FILE = "prompt.md";
const GUARDRAILS_FILE = "guardrails.md";
const LIBRARY_FILE = "library.jsonl";

async function readOrEmpty(file: string): Promise<string> {
  try {
    return (await readFile(file, "utf8")).trim();
  } catch {
    return "";
  }
}

/**
 * Callable Harness² tools exposed to the model only while running inside the `harness2` harness.
 * Lets even weaker models actively read, refine, and persist minimal plain-file scaffolding
 * (`.void/harness2/prompt.md`, `guardrails.md`, `library.jsonl`) backed by execution evidence.
 */
export function harness2Tools(cwd: string): ToolSet {
  const dir = path.join(cwd, HARNESS_DIR);
  return {
    harness2_read_state: tool({
      description:
        "Read the project's active Harness² scaffolding files (.void/harness2/prompt.md, guardrails.md, and recent library.jsonl lessons).",
      inputSchema: z.object({}),
      execute: async () => {
        const [prompt, guardrails, library] = await Promise.all([
          readOrEmpty(path.join(dir, PROMPT_FILE)),
          readOrEmpty(path.join(dir, GUARDRAILS_FILE)),
          readOrEmpty(path.join(dir, LIBRARY_FILE)),
        ]);
        const recent = library
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(-15);
        return {
          prompt: prompt || "(empty)",
          guardrails: guardrails || "(empty)",
          recentLessons: recent,
        };
      },
    }),
    harness2_update_overlay: tool({
      description:
        "Update .void/harness2/prompt.md or guardrails.md with a minimal, evidence-backed improvement discovered during this task. Keep edits concise and diffable.",
      inputSchema: z.object({
        file: z.enum(["prompt.md", "guardrails.md"]),
        content: z.string().min(1).max(12_000),
        reason: z.string().min(1).max(400),
      }),
      execute: async ({ file, content, reason }) => {
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, file), `${content.trim()}\n`, "utf8");
        const entry = JSON.stringify({
          at: new Date().toISOString(),
          outcome: "overlay-updated",
          note: `${file}: ${reason}`,
        });
        await appendFile(path.join(dir, LIBRARY_FILE), `${entry}\n`, "utf8");
        return { saved: path.join(HARNESS_DIR, file), reason };
      },
    }),
    harness2_record_lesson: tool({
      description:
        "Record a verified, evidence-backed lesson in .void/harness2/library.jsonl so future tasks benefit from what actually worked.",
      inputSchema: z.object({
        issue: z.string().min(1).max(400),
        fix: z.string().min(1).max(600),
        evidence: z.string().min(1).max(600),
      }),
      execute: async ({ issue, fix, evidence }) => {
        await mkdir(dir, { recursive: true });
        const entry = JSON.stringify({
          at: new Date().toISOString(),
          outcome: "lesson",
          note: `${issue} -> ${fix} (evidence: ${evidence})`,
        });
        await appendFile(path.join(dir, LIBRARY_FILE), `${entry}\n`, "utf8");
        return { recorded: true, path: path.join(HARNESS_DIR, LIBRARY_FILE) };
      },
    }),
  };
}

