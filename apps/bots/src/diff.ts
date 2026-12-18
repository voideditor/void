/** How much of a pull request's diff a review reads: 150,000 characters, some 40,000 tokens. */
export const DIFF_BUDGET = 150_000;

/** How many of the files a cut diff leaves out its note names. */
const NAMED = 50;

export interface Diff {
  text: string;
  /** Whether it was cut to the budget. */
  trimmed: boolean;
  /** The files it has nothing of, once cut. */
  omitted: string[];
}

const FILE_HEADER = /^diff --git a\/.+? b\/(.+)$/gm;
const count = (n: number) => n.toLocaleString("en-US");

/**
 * A diff kept to the budget: cut at the end of a line, with a note saying it was, which file it was cut in, and which files
 * it then has nothing of.
 */
export function trimDiff(diff: string, budget = DIFF_BUDGET): Diff {
  if (diff.length <= budget) return { text: diff, trimmed: false, omitted: [] };
  const end = diff.lastIndexOf("\n", budget - 1);
  const cut = end > 0 ? end + 1 : budget;
  const kept = diff.slice(0, cut);
  const rest = diff.slice(cut);
  const omitted = [...rest.matchAll(FILE_HEADER)].map((match) => match[1]);
  const partly = rest.startsWith("diff --git ") ? undefined : [...kept.matchAll(FILE_HEADER)].at(-1)?.[1];
  const note = [`[Void cut the diff here: it’s ${count(diff.length)} characters, and a review reads ${count(budget)}.`];
  if (partly) note.push(`The rest of ${partly} isn’t shown.`);
  if (omitted.length) {
    const more = omitted.length - NAMED;
    note.push(`Not shown at all: ${omitted.slice(0, NAMED).join(", ")}${more > 0 ? `, and ${count(more)} more files` : ""}.`);
  }
  return { text: `${kept}\n${note.join(" ")}]\n`, trimmed: true, omitted };
}

/** A file of a pull request, as GitHub lists them, with its patch (none for a binary file, or one too big). */
export interface ChangedFile {
  filename: string;
  previous_filename?: string;
  status: string;
  patch?: string;
}

/** A diff made from a pull request's files, for one too big for GitHub to give as a whole. */
export function diffFromFiles(files: ChangedFile[]): string {
  return files
    .map((file) => {
      const from = file.previous_filename ?? file.filename;
      const header = `diff --git a/${from} b/${file.filename}\n`;
      if (!file.patch) return `${header}(${file.status}: no patch, as the file is binary or too big)\n`;
      const before = file.status === "added" ? "/dev/null" : `a/${from}`;
      const after = file.status === "removed" ? "/dev/null" : `b/${file.filename}`;
      return `${header}--- ${before}\n+++ ${after}\n${file.patch}\n`;
    })
    .join("");
}
