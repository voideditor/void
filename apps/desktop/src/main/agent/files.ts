import type { JSONValue, Tool } from "ai";
import type { Dirent } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { glob, type FileSystemAdapter, type GlobOptions } from "tinyglobby";
import { z } from "zod";
import { exec } from "../children";
import { isRepository } from "../git";
import { clip } from "../tasks";
import { approve, approveOutside, located, tool, type NativeTools, type WorktreeContext } from "./context";

const MB = 1024 * 1024;
/** Files the model reads as they are: images and PDFs, up to what the providers take. */
const AS_FILE: Partial<Record<string, { mediaType: string; max: number }>> = {
  ".png": { mediaType: "image/png", max: 5 * MB },
  ".jpg": { mediaType: "image/jpeg", max: 5 * MB },
  ".jpeg": { mediaType: "image/jpeg", max: 5 * MB },
  ".gif": { mediaType: "image/gif", max: 5 * MB },
  ".webp": { mediaType: "image/webp", max: 5 * MB },
  ".pdf": { mediaType: "application/pdf", max: 20 * MB },
};
export const modelFileType = (file: string) => AS_FILE[path.extname(file).toLowerCase()];

/** A file that goes to the model as itself, in base64: from the worktree, or the web. */
export type FileOutput = { path: string; mediaType: string; data: string } | { url: string; mediaType: string; data: string };

async function readAsFile(full: string, file: string): Promise<FileOutput | null> {
  const kind = modelFileType(full);
  if (!kind) return null;
  const { size } = await stat(full);
  if (size > kind.max) throw new Error(`${file} is ${Math.round(size / MB)} MB, too big to read (at most ${kind.max / MB} MB).`);
  return { path: file, mediaType: kind.mediaType, data: (await readFile(full)).toString("base64") };
}

const isFile = (output: unknown): output is FileOutput =>
  typeof output === "object" && output !== null && "data" in output && typeof output.data === "string" && "mediaType" in output && typeof output.mediaType === "string";
/** What a tool gives back is JSON (a plain object, mostly), but nothing undefined. */
const isJson = (value: unknown): value is JSONValue => ["string", "number", "boolean", "object"].includes(typeof value);

/** A tool's result as the model gets it: an image or a PDF as itself, anything else as text or JSON. */
export function asModelOutput({ output }: { output: unknown }): Awaited<ReturnType<NonNullable<Tool["toModelOutput"]>>> {
  if (typeof output === "string") return { type: "text", value: output };
  if (!isFile(output)) return { type: "json", value: isJson(output) ? output : null };
  const name = "path" in output ? output.path : output.url;
  return { type: "content", value: [{ type: "text", text: `${name} (${output.mediaType})` }, { type: "file", data: { type: "data", data: output.data }, mediaType: output.mediaType }] };
}

/** Lines `from` to `to` (from 1; -1: to the end), numbered as `cat -n` does. */
function numbered(text: string, from: number, to: number): string {
  const lines = text.split("\n").slice(from - 1, to === -1 ? undefined : to);
  return clip(lines.map((line, i) => `${String(from + i).padStart(6)}\t${line}`).join("\n"), 60_000);
}

/** A folder's files and folders, two levels deep, without hidden ones or node_modules. */
async function listFolder(full: string, depth = 2, prefix = ""): Promise<string[]> {
  const entries = (await readdir(full, { withFileTypes: true })).filter((e) => !e.name.startsWith(".") && e.name !== "node_modules").sort((a, b) => a.name.localeCompare(b.name));
  const lines: string[] = [];
  for (const entry of entries.slice(0, 300)) {
    const name = prefix + entry.name;
    if (!entry.isDirectory()) lines.push(name);
    else lines.push(`${name}/`, ...(depth > 1 ? await listFolder(path.join(full, entry.name), depth - 1, `${name}/`) : []));
  }
  return lines;
}

/** A Claude model reads and changes files with Anthropic's text editor, which it's trained on; other models with read_file, write_file and edit_file. */
export function fileTools(ctx: WorktreeContext) {
  return { ...(ctx.native.textEditor ? textEditorTool(ctx, ctx.native.textEditor) : editTools(ctx)), ...searchTools(ctx) };
}

function textEditorTool(ctx: WorktreeContext, define: NonNullable<NativeTools["textEditor"]>) {
  return {
    str_replace_based_edit_tool: define({
      maxCharacters: 60_000,
      toModelOutput: asModelOutput,
      execute: async (input, { toolCallId }) => {
        const file = input.path;
        const { full, outside, failed } = await located(ctx, file);
        const view = input.command === "view";
        // Outside the worktree the user allows it before it's read (a failed match would say what's there), once.
        const early = outside && input.command !== "create";
        if (early) await approveOutside(ctx, toolCallId, view ? "read_file" : "str_replace_based_edit_tool", { verb: view ? "Read" : "Edit", path: full });
        // Where it leads couldn't be found: asked of as it's given, then failed.
        if (failed && !early) await approveOutside(ctx, toolCallId, "str_replace_based_edit_tool", { verb: "Write", path: full });
        if (failed) throw failed;
        const write = async (text: string, summary: string, done: string) => {
          // A file made outside the worktree asks here; one changed there asked before it was read.
          if (outside && !early) await approveOutside(ctx, toolCallId, "str_replace_based_edit_tool", { verb: "Write", path: full, detail: `(${text.split("\n").length} lines)` });
          else if (!outside) await approve(ctx, toolCallId, "str_replace_based_edit_tool", summary);
          await mkdir(path.dirname(full), { recursive: true });
          await writeFile(full, text);
          return done;
        };
        const commands = {
          view: async () => {
            if ((await stat(full)).isDirectory()) return (await listFolder(full)).join("\n") || "(empty)";
            const [from = 1, to = -1] = input.view_range ?? [];
            return (await readAsFile(full, file)) ?? numbered(await readFile(full, "utf8"), from, to);
          },
          create: async () => {
            const text = input.file_text ?? "";
            return write(text, `Write ${file} (${text.split("\n").length} lines)`, `File created successfully at: ${file}`);
          },
          str_replace: async () => {
            const old = input.old_str ?? "";
            const text = await readFile(full, "utf8");
            const count = old ? text.split(old).length - 1 : 0;
            if (count === 0) throw new Error(`No match found for replacement in ${file}. Check the text, whitespace included, and try again.`);
            if (count > 1) throw new Error(`Found ${count} matches for replacement text in ${file}. Give more context to make a unique match.`);
            // A function replacement, so "$" in new_str is taken literally.
            return write(text.replace(old, () => input.new_str ?? ""), `Edit ${file}`, "Successfully replaced text at exactly one location.");
          },
          insert: async () => {
            const lines = (await readFile(full, "utf8")).split("\n");
            const at = input.insert_line ?? 0;
            if (at < 0 || at > lines.length) throw new Error(`Line ${at} is outside ${file} (0 to ${lines.length}).`);
            lines.splice(at, 0, ...(input.insert_text ?? input.new_str ?? "").split("\n"));
            return write(lines.join("\n"), `Edit ${file}`, `Text inserted at line ${at}.`);
          },
        };
        return commands[input.command]();
      },
    }),
  };
}

export function editTools(ctx: WorktreeContext) {
  const where = z.string().describe("Relative to the worktree, or absolute: outside it, the user is asked first");
  return {
    read_file: tool({
      description: "Read a file: a text file as numbered lines (use offset and limit for long files); an image (PNG, JPEG, GIF, WebP) or a PDF as itself, so you can see it. Outside the worktree, the user is asked first.",
      inputSchema: z.object({
        path: where,
        offset: z.number().int().min(1).optional().describe("First line to read, from 1"),
        limit: z.number().int().min(1).max(2000).optional().describe("How many lines (default 1000)"),
      }),
      execute: async ({ path: file, offset = 1, limit = 1000 }, { toolCallId }): Promise<FileOutput | { path: string; totalLines: number; content: string }> => {
        const { full, outside, failed } = await located(ctx, file);
        if (outside) await approveOutside(ctx, toolCallId, "read_file", { verb: "Read", path: full });
        if (failed) throw failed;
        const asFile = await readAsFile(full, file);
        if (asFile) return asFile;
        const text = await readFile(full, "utf8");
        return { path: file, totalLines: text.split("\n").length, content: numbered(text, offset, offset + limit - 1) };
      },
      toModelOutput: asModelOutput,
    }),
    write_file: tool({
      description: "Create a file, or replace all of one's contents (to change part of one, use edit_file). The user is asked first.",
      inputSchema: z.object({ path: where, content: z.string() }),
      execute: async ({ path: file, content }, { toolCallId }) => {
        const { full, outside, failed } = await located(ctx, file);
        const lines = `(${content.split("\n").length} lines)`;
        if (outside) await approveOutside(ctx, toolCallId, "write_file", { verb: "Write", path: full, detail: lines });
        else await approve(ctx, toolCallId, "write_file", `Write ${file} ${lines}`);
        if (failed) throw failed;
        await mkdir(path.dirname(full), { recursive: true });
        await writeFile(full, content);
        return { path: file, written: true };
      },
    }),
    edit_file: tool({
      description: "Replace text in a file. old_string must appear exactly once (include enough context), unless replace_all is set. The user is asked first.",
      inputSchema: z.object({ path: where, old_string: z.string().min(1), new_string: z.string(), replace_all: z.boolean().optional() }),
      execute: async ({ path: file, old_string, new_string, replace_all }, { toolCallId }) => {
        const { full, outside, failed } = await located(ctx, file);
        // Outside the worktree the user allows it before it's read: a failed match would say what's there.
        if (outside) await approveOutside(ctx, toolCallId, "edit_file", { verb: "Edit", path: full });
        if (failed) throw failed;
        const text = await readFile(full, "utf8");
        const count = text.split(old_string).length - 1;
        if (count === 0) throw new Error(`old_string isn't in ${file}.`);
        if (count > 1 && !replace_all) throw new Error(`old_string appears ${count} times in ${file}; include more context or set replace_all.`);
        if (!outside) await approve(ctx, toolCallId, "edit_file", `Edit ${file}`);
        // A function replacement, so "$" in new_string is taken literally.
        await writeFile(full, replace_all ? text.split(old_string).join(new_string) : text.replace(old_string, () => new_string));
        return { path: file, replacements: replace_all ? count : 1 };
      },
    }),
  };
}

/**
 * Where grep searches, and what goes before its matches' paths. Outside the worktree, once the user allows it: from the
 * folder `where` is in, as a plain folder, its matches by their full paths. A plain folder, which git doesn't know, has its
 * files searched as they are, but node_modules. A name's given to git as a path (./), so it never reads it as magic
 * (`:(top)`, `:/`, `:(glob)../**`: from the top of the repository the folder's in, past it), and a glob still matches.
 */
async function searchIn(ctx: WorktreeContext, where: string | undefined, toolCallId: string) {
  const away = where ? await located(ctx, where) : null;
  if (away?.outside) {
    await approveOutside(ctx, toolCallId, "grep", { verb: "Search", path: away.full });
    if (away.failed) throw away.failed;
    const cwd = path.dirname(away.full);
    return { cwd, plain: true, scope: `./${path.basename(away.full)}`, base: path.join(cwd, path.sep) };
  }
  const plain = !(await isRepository(ctx.cwd));
  const scope = where && !path.isAbsolute(where) ? `./${where}` : where;
  return { cwd: ctx.cwd, plain, scope: scope || (plain ? "." : ""), base: "" };
}

/** A name with a wildcard in it (or an escape): a pattern's start, the folder it looks in, ends before it. */
const WILD = /[*?[\]{}()!\\]/;
/** The longest glob pattern: past it, no folder's that deep (and it's work for nothing). */
const MAX_PATTERN = 4096;

/**
 * What a glob pattern may ask of picomatch, which makes it a regular expression that backtracks, every way tried for each file
 * before it's passed over: each * a loop over a name's letters, each ** over a path's names, each {…} a choice. Past these,
 * a long file name (which an agent can make) takes the main process minutes, frozen. On names of 255 letters: three * in one
 * take 5 ms, four 0.3 s, six minutes; two in each of two names 15 ms, of three 3.7 s; three ** in a path 500 deep, 0.2 s;
 * {…} making 4096 combinations before two *, 0.2 s (64, 0.8 ms). Within them, under a ms a crafted file (0.2 s for 1000 of
 * them, the worst way). Extglobs are off (+(*) took 2.5 s on 25 letters), and what picomatch passes through as
 * regular-expression syntax is refused (rawRegex).
 */
const LIMIT = { globstars: 2, inAName: 2, choices: 16 };

/**
 * Whether `pattern` has regular-expression syntax picomatch leaves as it is: a + after ], } or ) (a repeat: ([ -~]+)+ runs
 * over a path of 40 letters for hours), and ( ) | (groups and choices of its own). Each escaped (\+) is its letter.
 */
function rawRegex(pattern: string): boolean {
  for (let i = 0, last = ""; i < pattern.length; i++) {
    const letter = pattern[i] ?? "";
    if (letter === "\\") {
      i++;
      last = "";
    } else if (letter === "(" || letter === ")" || letter === "|" || (letter === "+" && (last === "]" || last === "}" || last === ")"))) return true;
    else last = letter;
  }
  return false;
}

/** How many ways a pattern's {…} can match together: each group's choices (a nested one's too) multiplied, past LIMIT stopped. */
function choices(pattern: string): number {
  const open: number[] = [];
  let product = 1;
  for (let i = 0; i < pattern.length && product <= LIMIT.choices; i++) {
    const letter = pattern[i];
    if (letter === "\\") i++;
    else if (letter === "{") open.push(1);
    else if (letter === "," && open.length > 0) open.push((open.pop() ?? 1) + 1);
    else if (letter === "}" && open.length > 0) product *= open.pop() ?? 1;
  }
  return product;
}

/** Why `pattern` is more than glob can match quickly; null if it isn't. A run of * is one; a name of only * is a **. */
function tooHard(pattern: string): string | null {
  if (rawRegex(pattern)) return `${pattern} has regular-expression syntax glob doesn't take: a + after ], } or ), or ( ) |. For one of several, use {a,b}.`;
  const names = pattern.split("/");
  const globstar = (name: string) => /^\*{2,}$/.test(name);
  const runs = names.map((name) => (globstar(name) ? 0 : (name.match(/\*+/g)?.length ?? 0)));
  if (names.filter(globstar).length > LIMIT.globstars || runs.some((n) => n > LIMIT.inAName) || runs.filter((n) => n === LIMIT.inAName).length > 1) {
    return `${pattern} has more * than glob can match quickly: at most 2 **, and 2 * in one of its names (1 in each other). Use a simpler pattern, or grep.`;
  }
  return choices(pattern) > LIMIT.choices ? `${pattern}'s {…} make more than ${LIMIT.choices} combinations: use fewer, or glob for them in turn.` : null;
}

/**
 * A glob pattern's start, the folder it names before any wildcard ("../notes", "/etc", "src"; "", the worktree), and the
 * rest, from there. Its last name is the rest's (a file's, matched as itself), but for "." and "..": all that's in them.
 */
function startAndRest(pattern: string): { start: string; rest: string } {
  // Its slashes at its end left off, the first one kept: a loop, as a pattern for it (/(.)\/+$/) takes as long as their
  // count squared when something comes after them.
  let end = pattern.length;
  while (end > 1 && pattern[end - 1] === "/") end--;
  const names = pattern.slice(0, end).split("/");
  let i = 0;
  while (i < names.length - 1 && !WILD.test(names[i] ?? "")) i++;
  if (i === names.length - 1 && /^\.\.?$/.test(names[i] ?? "")) i++;
  return { start: names.slice(0, i).join("/") || (i > 0 ? "/" : ""), rest: names.slice(i).join("/") || (i > 0 ? "**" : "") };
}

/**
 * Where tinyglobby would start to look for `pattern`: the first folder its crawler (fdir) reads, here read as empty, so
 * nothing on disk is; anything else it'd look at (a link's target, sync or async) throws, so nothing's looked at unasked if a
 * new version did. It moves its start by itself: up from its cwd for a pattern that leads with ".." (even "..*") or that it
 * takes as absolute, and down to a fixed start, through a link if one's there. And it takes every "\" out of where it
 * starts, so "lin\k/\.." starts in link/..: as words, its cwd; on disk, the folder above where the link leads. A start with a
 * "." or ".." in it (tinyglobby's own never has one) is none: undefined.
 */
async function startOf(pattern: string, options: GlobOptions): Promise<string | undefined> {
  const read: string[] = [];
  const none = (folder: string, _options: unknown, done: (error: null, entries: Dirent[]) => void) => {
    read.push(folder);
    done(null, []);
  };
  const never = () => {
    throw new Error("glob looked at a file in its dry run.");
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- fdir reads a folder as readdir(folder, { withFileTypes: true }, done)
  const disk = { readdir: none, readdirSync: never, realpath: never, realpathSync: never, stat: never, statSync: never } as unknown as FileSystemAdapter;
  await glob(pattern, { ...options, fs: disk });
  const [start] = read;
  return start === undefined || start.split(/[\\/]/).some((name) => name === "." || name === "..") ? undefined : path.resolve(start);
}

export function searchTools(ctx: WorktreeContext) {
  return {
    glob: tool({
      description:
        "Find files by glob pattern, e.g. src/**/*.ts, in the worktree. Skips node_modules and .git, and doesn't follow links. A pattern outside the worktree (../x/*, /x/*) asks the user first. At most 2 **, and 2 * in one name (1 in each other); {a,b} for choices, no ( ) | or regex +.",
      inputSchema: z.object({ pattern: z.string().max(MAX_PATTERN) }),
      // Where it looks is its pattern's start, as it is on disk (located): outside the worktree, once the user allows it, its
      // files by their full paths. tinyglobby is given the rest, from there, and mustn't start anywhere else.
      execute: async ({ pattern }, { toolCallId }) => {
        const hard = tooHard(pattern);
        if (hard) throw new Error(hard);
        const { start, rest } = startAndRest(pattern);
        const { full, outside, failed } = await located(ctx, start);
        const options = { cwd: full, dot: true, extglob: false, followSymbolicLinks: false, ignore: ["**/node_modules/**", "**/.git/**"], signal: ctx.signal };
        if ((await startOf(rest, options)) !== full) throw new Error(`Can't tell where ${pattern} looks: begin it with the folder to look in, no wildcards in it (src/**/*.ts, ../notes/*.md).`);
        if (outside) await approveOutside(ctx, toolCallId, "glob", { verb: "List", path: full });
        if (failed) throw failed;
        const files = (await glob(rest, options)).map((file) => (outside ? path.join(full, file) : path.posix.join(start, file))).sort();
        return { count: files.length, files: files.slice(0, 500), truncated: files.length > 500 };
      },
    }),
    grep: tool({
      description:
        "Search file contents in the worktree with a regular expression (git grep: tracked and untracked files, not ignored ones; in a folder that isn't a repository, all but node_modules). Returns path:line:text matches. A path outside the worktree asks the user first.",
      inputSchema: z.object({
        pattern: z.string().describe("An extended regular expression"),
        path: z.string().optional().describe("A file, folder or glob to search in"),
        ignore_case: z.boolean().optional(),
      }),
      execute: async ({ pattern, path: where, ignore_case }, { toolCallId }) => {
        const { cwd, plain, scope, base } = await searchIn(ctx, where, toolCallId);
        const paths = [...(scope ? [scope] : []), ...(plain ? [":(exclude,glob)**/node_modules/**"] : [])];
        const args = ["grep", "-n", "-I", plain ? "--no-index" : "--untracked", "-E", ...(ignore_case ? ["-i"] : []), "-e", pattern, "--", ...paths];
        // git grep exits 1 when nothing matches; its reply stopped, it's stopped.
        const { stdout } = await exec("git", args, { cwd, maxBuffer: 32 * MB, signal: ctx.signal }).catch((err: unknown) => {
          if (err instanceof Error && "code" in err && err.code === 1) return { stdout: "" };
          throw new Error((err instanceof Error && "stderr" in err && typeof err.stderr === "string" && err.stderr.trim()) || String(err));
        });
        const lines = stdout.split("\n").filter(Boolean).map((line) => base + line);
        return { count: lines.length, matches: clip(lines.slice(0, 300).join("\n")), truncated: lines.length > 300 };
      },
    }),
  };
}
