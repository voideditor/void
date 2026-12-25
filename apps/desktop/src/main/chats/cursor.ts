import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { AgentThread } from "../../shared/types";
import { each, editorUserDir, gone, logOnce, oneLine, opt, outputText, parseJson, str, Transcript, withDatabase, workspacesIn, type AgentSource } from "./shared";

const Head = z.object({ composerId: opt(z.string()), name: opt(z.string()), createdAt: opt(z.number()), lastUpdatedAt: opt(z.number()), isArchived: opt(z.boolean()), isDraft: opt(z.boolean()) });
const Composers = z.object({ allComposers: each(Head) });
const ToolData = z.object({ toolCallId: opt(z.string()), name: opt(z.string()), params: opt(z.string()), rawArgs: opt(z.string()), result: opt(z.string()), status: opt(z.string()) });
/** A message: the user's (type 1) or a reply's text or tool call (type 2). */
const Bubble = z.object({ bubbleId: opt(z.string()), type: opt(z.number()), text: str, toolFormerData: opt(ToolData) });
const Chat = z.object({ conversation: opt(z.array(z.unknown())), fullConversationHeadersOnly: each(z.object({ bubbleId: z.string() })), createdAt: opt(z.number()) });

const userDir = () => editorUserDir("Cursor");

/** A stored value that `schema` takes: these databases keep JSON as text, or as bytes. */
function stored<T>(db: DatabaseSync, sql: string, key: string, schema: z.ZodType<T>): T | undefined {
  const value = db.prepare(sql).get(key)?.value;
  return schema.safeParse(parseJson(value instanceof Uint8Array ? Buffer.from(value).toString("utf8") : String(value ?? ""))).data;
}

/** Cursor's editor: each workspace's database lists its chats ("composers"); the global one has each chat and, in newer versions, each of its messages on its own. */
export const cursor: AgentSource = {
  find: (worktrees) => composers(worktrees),
  everywhere: async ({ since, skip }) => (await composers(null)).filter((t) => t.updatedAt >= since && !skip(t.worktreePath)),

  async read(id) {
    return withDatabase(path.join(userDir(), "globalStorage", "state.vscdb"), (db) => {
      const value = <T>(key: string, schema: z.ZodType<T>) => stored(db, "SELECT value FROM cursorDiskKV WHERE key = ?", key, schema);
      const chat = value(`composerData:${id}`, Chat);
      if (!chat) throw gone();
      // Older versions keep the messages in the chat; newer ones each under its own key.
      const bubbles =
        chat.conversation?.map((item) => Bubble.safeParse(item).data) ?? chat.fullConversationHeadersOnly.map((head) => value(`bubbleId:${id}:${head.bubbleId}`, Bubble));
      const transcript = new Transcript();
      bubbles.forEach((bubble, i) => bubble && addBubble(transcript, bubble, { key: bubble.bubbleId ?? String(i), at: chat.createdAt ?? 0 }));
      return transcript.messages;
    });
  },
};

/** The chats of the workspaces in `worktrees` (null: every workspace, each in its own folder). */
async function composers(worktrees: string[] | null): Promise<AgentThread[]> {
  const found: AgentThread[] = [];
  for (const { storage, worktreePath } of await workspacesIn(userDir(), worktrees)) {
    try {
      const heads = (await withDatabase(path.join(storage, "state.vscdb"), (db) => stored(db, "SELECT value FROM ItemTable WHERE key = ?", "composer.composerData", Composers)))?.allComposers ?? [];
      for (const head of heads) {
        // Untitled ones were never sent.
        const title = oneLine(head.name);
        if (!head.composerId || !title || head.isArchived || head.isDraft) continue;
        const updatedAt = head.lastUpdatedAt ?? head.createdAt ?? 0;
        found.push({ id: head.composerId, agent: "cursor", worktreePath, title, createdAt: head.createdAt ?? updatedAt, updatedAt });
      }
    } catch (err) {
      // One workspace's database that can't be read leaves the others.
      if (!/database is locked|SQLITE_BUSY|no such table/.test(String(err))) logOnce(`Cursor chats: ${String(err)}`);
    }
  }
  return found;
}

function addBubble(transcript: Transcript, bubble: z.infer<typeof Bubble>, { key, at }: { key: string; at: number }): void {
  const tool = bubble.toolFormerData;
  if (bubble.type === 1 && bubble.text.trim()) transcript.user(key, bubble.text.trim(), at);
  else if (bubble.type === 2 && tool) {
    const toolCallId = tool.toolCallId ?? key;
    transcript.call(key, at, { toolCallId, toolName: tool.name, input: parseJson(tool.params ?? tool.rawArgs ?? "") ?? {} });
    if (tool.result !== undefined) transcript.result(toolCallId, outputText(tool.result), tool.status === "error");
  } else if (bubble.type === 2 && bubble.text.trim()) transcript.text(key, bubble.text, at);
}
