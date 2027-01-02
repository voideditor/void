import { execFile } from "node:child_process";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { HarnessAdapter, HarnessTurnOutcome } from "./index";
import { harness2Python, vendorPath } from "./vendor";

const execFileAsync = promisify(execFile);

/**
 * Harness² (`google-research/harness2`) adapter backed directly by the upstream
 * Python 3.12 package installed in `vendor/harness2/.venv`.
 */
const HARNESS_DIR = path.join(".void", "harness2");
const PROMPT_FILE = "prompt.md";
const GUARDRAILS_FILE = "guardrails.md";
const LIBRARY_FILE = "library.jsonl";
const MAX_OVERLAY_CHARS = 12_000;
const MAX_LESSONS = 12;

let cachedUpstreamHeader: Promise<string> | null = null;

async function loadUpstreamHeader(): Promise<string> {
  const python = harness2Python();
  const repo = vendorPath("harness2");
  const script = [
    "import json",
    "from harness2.core import prompts",
    "print(json.dumps({",
    "  'version': prompts.VERSION,",
    "  'answer_free': prompts.ANSWER_FREE,",
    "  'evidence_boundary': prompts.EVIDENCE_BOUNDARY,",
    "}))",
  ].join("\n");
  const { stdout } = await execFileAsync(python, ["-c", script], { cwd: repo, timeout: 10_000 });
  const parsed: unknown = JSON.parse(stdout);
  if (typeof parsed !== "object" || parsed === null) throw new Error("Invalid output from upstream harness2.");
  const version = "version" in parsed && typeof parsed.version === "string" ? parsed.version : "harness2";
  const answerFree = "answer_free" in parsed && typeof parsed.answer_free === "string" ? parsed.answer_free : "";
  const evidenceBoundary = "evidence_boundary" in parsed && typeof parsed.evidence_boundary === "string" ? parsed.evidence_boundary : "";
  return [
    "ACTIVE CODING HARNESS: Harness² (google-research/harness2, version " + version + ").",
    "You ARE actively running inside the Harness² harness in Void.",
    "How to use it effectively:",
    "- Follow the upstream Harness² rules below (answer-free, evidence-first).",
    "- Use a disciplined Propose -> Probe -> Compose workflow: inspect failures from real command/test output, propose the smallest fix, verify it against output, and never guess.",
    "- When you have a worktree, use your callable Harness² tools (`harness2_read_state`, `harness2_update_overlay`, `harness2_record_lesson`) to persist verified, concise improvements to `.void/harness2/` so future tasks run better.",
    "",
    `<upstream-harness source="google-research/harness2" version="${version}">`,
    answerFree,
    "",
    evidenceBoundary,
    "</upstream-harness>",
  ].join("\n");
}

function getUpstreamHeader(): Promise<string> {
  cachedUpstreamHeader ??= loadUpstreamHeader();
  return cachedUpstreamHeader;
}

/** Runs the real upstream `harness2.cli.demo` recursion & library engine inside `outputDir`. */
export async function runUpstreamHarness2Demo(outputDir: string, k = 1): Promise<{ stdout: string; reportPath: string }> {
  const python = harness2Python();
  const repo = vendorPath("harness2");
  const { stdout } = await execFileAsync(
    python,
    ["-m", "harness2.cli.demo", "--output", outputDir, "--k", String(k), "--mode", "parallel"],
    { cwd: repo, timeout: 60_000 },
  );
  return { stdout: stdout.trim(), reportPath: path.join(outputDir, "demo.json") };
}

async function readOptional(file: string, limit = MAX_OVERLAY_CHARS): Promise<string> {
  try {
    const text = (await readFile(file, "utf8")).trim();
    return text.length > limit ? `${text.slice(0, limit)}\n…` : text;
  } catch {
    return "";
  }
}

async function readRecentLessons(file: string): Promise<string> {
  const raw = await readOptional(file, MAX_OVERLAY_CHARS);
  if (!raw) return "";
  const lines = raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-MAX_LESSONS);
  if (!lines.length) return "";
  return lines
    .map((line) => {
      try {
        const parsed: unknown = JSON.parse(line);
        if (typeof parsed === "object" && parsed !== null) {
          const outcome = "outcome" in parsed && typeof parsed.outcome === "string" ? parsed.outcome : "run";
          const note = "note" in parsed && typeof parsed.note === "string" ? parsed.note : line;
          return `- [${outcome}] ${note}`;
        }
        return `- ${line}`;
      } catch {
        return `- ${line}`;
      }
    })
    .join("\n");
}

async function buildOverlay(cwd: string | null): Promise<string> {
  const header = await getUpstreamHeader();
  const sections = ["", header];
  if (!cwd) return sections.join("\n");
  const dir = path.join(cwd, HARNESS_DIR);
  const [prompt, guardrails, lessons] = await Promise.all([
    readOptional(path.join(dir, PROMPT_FILE)),
    readOptional(path.join(dir, GUARDRAILS_FILE)),
    readRecentLessons(path.join(dir, LIBRARY_FILE)),
  ]);
  if (prompt) sections.push("", "<harness2-prompt>", prompt, "</harness2-prompt>");
  if (guardrails) sections.push("", "<harness2-guardrails>", guardrails, "</harness2-guardrails>");
  if (lessons) sections.push("", "<harness2-library>", lessons, "</harness2-library>");
  return sections.join("\n");
}

async function recordOutcome(result: HarnessTurnOutcome): Promise<void> {
  if (!result.cwd) return;
  const dir = path.join(result.cwd, HARNESS_DIR);
  const existingPrompt = await readOptional(path.join(dir, PROMPT_FILE), 128);
  const existingGuardrails = await readOptional(path.join(dir, GUARDRAILS_FILE), 128);
  if (!existingPrompt && !existingGuardrails) return;
  await mkdir(dir, { recursive: true });
  const entry = JSON.stringify({
    at: new Date().toISOString(),
    threadId: result.threadId,
    outcome: result.outcome,
    note: `turn ended (${result.outcome})`,
  });
  await appendFile(path.join(dir, LIBRARY_FILE), `${entry}\n`, "utf8");
}

export const harness2Harness: HarnessAdapter = {
  id: "harness2",
  prepare: async ({ cwd }) => ({
    id: "harness2",
    systemSuffix: await buildOverlay(cwd),
    toolPolicy: "full",
    historyPolicy: "full",
    reuseSession: true,
  }),
  afterTurn: recordOutcome,
};
