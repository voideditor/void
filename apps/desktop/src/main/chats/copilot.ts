import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { AgentThread } from "../../shared/types";
import { each, editorUserDir, entries, gone, list, oneLine, opt, parseJson, Transcript, workspacesIn, type AgentSource } from "./shared";

const Uri = z.object({ path: opt(z.string()), fsPath: opt(z.string()), uri: opt(z.object({ path: opt(z.string()) })) });
const Markdown = opt(z.union([z.string(), z.object({ value: z.string() }).transform((m) => m.value)]));
/** A reply's item: Markdown (`value`, no `kind`), a tool call, a file edit, or something not shown (thinking, progress). */
const Item = z.object({
  kind: opt(z.string()), value: Markdown, toolCallId: opt(z.string()), toolId: opt(z.string()), invocationMessage: Markdown, pastTenseMessage: Markdown,
  toolSpecificData: opt(z.object({ commandLine: opt(z.object({ original: opt(z.string()) })) })), uri: opt(Uri), inlineReference: opt(Uri), name: opt(z.string()),
});
const Request = z.object({ requestId: opt(z.string()), timestamp: opt(z.number()), message: opt(z.object({ text: opt(z.string()) })), response: each(Item) });
type Request = z.infer<typeof Request>;
const Session = z.object({ sessionId: opt(z.string()), customTitle: opt(z.string()), creationDate: opt(z.number()), lastMessageDate: opt(z.number()), requests: each(Request) });
type Session = z.infer<typeof Session>;
const Change = z.object({ kind: opt(z.number()), k: opt(z.array(z.union([z.string(), z.number()]))), v: opt(z.unknown()), i: opt(z.number()) });

const EDITORS = ["Code", "Code - Insiders"];

const sessions = new Map<string, { size: number; mtimeMs: number; session: Session | null }>();
const files = new Map<string, string>();

/** GitHub Copilot Chat in VS Code: a file per chat in each workspace's chatSessions folder. */
export const copilot: AgentSource = {
  find: (worktrees) => chats(worktrees),
  everywhere: async ({ since, skip }) => (await chats(null, since)).filter((t) => !skip(t.worktreePath)),

  async read(id) {
    const file = files.get(id);
    const session = file && (await load(file))?.session;
    if (!session) throw gone();
    const transcript = new Transcript();
    session.requests.forEach((request, i) => addRequest(transcript, request, request.requestId ?? String(i)));
    return transcript.messages;
  },
};

/** The chats of the workspaces in `worktrees` (null: every one, in its own folder), their files changed since `since`. */
async function chats(worktrees: string[] | null, since = 0): Promise<AgentThread[]> {
  const found: AgentThread[] = [];
  for (const editor of EDITORS) {
    for (const { storage, worktreePath } of await workspacesIn(editorUserDir(editor), worktrees)) {
      const dir = path.join(storage, "chatSessions");
      for (const name of (await list(dir)).filter((n) => /\.jsonl?$/.test(n))) {
        const chat = await chatOf(path.join(dir, name), worktreePath, since);
        if (chat) found.push(chat);
      }
    }
  }
  return found;
}

/** A chat's file as the chat it is, in `worktreePath`: none if it was never sent, or (`since`) not written to since then. */
async function chatOf(file: string, worktreePath: string, since: number): Promise<AgentThread | null> {
  const loaded = since > 0 && (await stat(file).then((s) => s.mtimeMs, () => 0)) < since ? null : await load(file);
  const asked = loaded?.session.requests.find((r) => r.message?.text?.trim());
  if (!loaded || !asked) return null;
  const { session, mtimeMs } = loaded;
  const id = session.sessionId ?? path.basename(file).replace(/\.jsonl?$/, "");
  files.set(id, file);
  const updatedAt = Math.max(session.lastMessageDate ?? 0, mtimeMs);
  return { id, agent: "copilot", worktreePath, title: oneLine(session.customTitle || asked.message?.text), createdAt: session.creationDate ?? asked.timestamp ?? updatedAt, updatedAt };
}

function addRequest(transcript: Transcript, request: Request, key: string): void {
  const at = request.timestamp ?? 0;
  const asked = request.message?.text?.trim();
  if (asked) transcript.user(`${key}:asked`, asked, at);
  const reply = `${key}:reply`;
  // Markdown comes in pieces; each run of them is one text.
  let text = "";
  const flush = () => {
    if (text.trim()) transcript.text(reply, text, at);
    text = "";
  };
  for (const item of request.response) {
    const shown = shownOf(item, key);
    if (typeof shown === "string") text += shown;
    else {
      flush();
      transcript.call(reply, at, { ...shown, toolCallId: shown.toolCallId ?? `${key}:${transcript.messages.length}` });
    }
  }
  flush();
}

/** What a response item shows: text (markdown, or a file it refers to), or a call (a tool's, or a file's edit); "" for what isn't shown. */
function shownOf(item: z.infer<typeof Item>, key: string): string | { toolCallId: string | undefined; toolName: string | undefined; input: unknown; title: string } {
  if (item.kind === undefined || item.kind === "markdownContent") return item.value ?? "";
  if (item.kind === "inlineReference") return `\`${item.name ?? path.basename(uriPath(item.inlineReference) ?? "")}\``;
  if (item.kind === "toolInvocationSerialized") {
    const command = item.toolSpecificData?.commandLine?.original;
    return { toolCallId: item.toolCallId, toolName: item.toolId, input: command ? { command } : {}, title: plain(item.pastTenseMessage || item.invocationMessage || "") };
  }
  if (item.kind !== "textEditGroup") return "";
  const file = uriPath(item.uri);
  return { toolCallId: `${key}:edit:${file}`, toolName: "edit", input: { path: file }, title: `Edit ${path.basename(file ?? "")}` };
}

/** A session file as the chat is now: the whole session (.json), or a first state and changes to it (.jsonl). */
async function load(file: string): Promise<{ session: Session; mtimeMs: number } | null> {
  const info = await stat(file).catch(() => null);
  if (!info) return null;
  let cached = sessions.get(file);
  if (cached?.size !== info.size || cached.mtimeMs !== info.mtimeMs) {
    const text = await readFile(file, "utf8").catch(() => "");
    cached = { size: info.size, mtimeMs: info.mtimeMs, session: Session.safeParse(file.endsWith(".jsonl") ? replay(text) : parseJson(text)).data ?? null };
    sessions.set(file, cached);
  }
  return cached.session && { session: cached.session, mtimeMs: info.mtimeMs };
}

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;
const isList = (value: unknown): value is unknown[] => Array.isArray(value);
const get = (value: unknown, key: string | number): unknown => (isObject(value) ? Reflect.get(value, key) : undefined);

/** The changes after the first state (kind 0), at a path: set a value (kind 1), add to a list (kind 2, from index `i` on replacing it), remove (kind 3). */
function replay(text: string): unknown {
  let state: unknown = null;
  for (const { kind, k = [], v, i } of entries(text, Change)) {
    if (kind === 0) {
      state = v;
      continue;
    }
    const key = k.at(-1);
    const parent = k.slice(0, -1).reduce(get, state);
    if (key === undefined || !isObject(parent)) continue;
    if (kind === 1) Reflect.set(parent, key, v);
    else if (kind === 3) Reflect.deleteProperty(parent, key);
    else if (kind === 2) {
      const existing = get(parent, key);
      const items = isList(existing) ? existing : [];
      if (items !== existing) Reflect.set(parent, key, items);
      if (i !== undefined) items.length = Math.min(items.length, i);
      items.push(...(isList(v) ? v : []));
    }
  }
  return state;
}

/** Markdown links as their text, or a linked file's name. */
const plain = (text: string) => text.replace(/\[([^\]]*)\]\(([^)]*)\)/g, (_, label: string, url: string) => label || path.basename(decodeURIComponent(url.replace(/#.*$/, ""))));

const uriPath = (uri: z.infer<typeof Uri> | undefined) => uri?.fsPath ?? uri?.path ?? uri?.uri?.path;
