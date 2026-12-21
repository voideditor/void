import type { Api, AppState, ChatMessages, Holding, StateDelta, ThreadInfo } from "../shared/types";

const bridge = window.bridge;
export const platform = bridge.platform;
export const canDictate = bridge.dictation;
export const home = bridge.home;
export const pathOf = bridge.pathOf;
export const linkFile = bridge.linkFile;
export const on = bridge.on;
export const readChatNow = bridge.readChatNow;

/** This page, to the main process: what it was sent of each thread, so far (main/ipc.ts). */
const page = crypto.randomUUID();
/**
 * The threads the page has, as last sent. A state in an answer has only those that changed since: the others are these same
 * objects again, so nothing that shows them draws again either.
 */
const threads = new Map<string, ThreadInfo>();

/**
 * The messages of the chats the page holds (chatMessages.ts says which), as last sent: an answer has only those that changed
 * since, the others these same objects again.
 */
export const held = new Map<string, ChatMessages>();
/** The chats the page holds, or wants to (chatMessages.ts). */
let holds: () => ReadonlySet<string> = () => new Set();
export const holdWith = (chats: () => ReadonlySet<string>): void => void (holds = chats);

/** What the page holds, sent with each call: each chat it wants held, at the version it has (0: none yet). */
function holding(): Holding {
  const versions: Holding = {};
  for (const id of holds()) versions[id] = held.get(id)?.version ?? 0;
  return versions;
}

/** The messages held, as a state has them: those the page still wants, none it's let go meanwhile. */
export function heldNow(): Record<string, ChatMessages> {
  const wanted = holds();
  for (const id of held.keys()) if (!wanted.has(id)) held.delete(id);
  return Object.fromEntries(held);
}

/** Messages sent for a chat the page holds: kept, unless they're older than what it has (an answer made before another's). */
export function keepHeld(id: string, messages: ChatMessages): void {
  if (holds().has(id) && (held.get(id)?.version ?? 0) <= messages.version) held.set(id, messages);
}

const isDelta = (value: unknown): value is StateDelta => typeof value === "object" && value !== null && "delta" in value;

function whole({ delta: _, messages, ...state }: StateDelta): AppState {
  const list = state.threads.map((t) => {
    if (typeof t !== "string") {
      threads.set(t.id, t);
      return t;
    }
    const kept = threads.get(t);
    if (!kept) throw new Error(`Thread ${t} went missing.`);
    return kept;
  });
  if (threads.size > list.length) {
    const shown = new Set(list.map((t) => t.id));
    for (const id of threads.keys()) if (!shown.has(id)) threads.delete(id);
  }
  for (const [id, sent] of Object.entries(messages)) keepHeld(id, sent);
  return { ...state, threads: list, messages: heldNow() };
}

/** An answer with any state in it whole again. */
function restored(answer: unknown): unknown {
  if (isDelta(answer)) return whole(answer);
  if (typeof answer === "object" && answer !== null && "state" in answer && isDelta(answer.state)) return { ...answer, state: whole(answer.state) };
  return answer;
}

/** One function per method, made as it's first used, so each keeps its identity (as a hook's dependency, say). */
const methods = new Map<string, (...args: unknown[]) => Promise<unknown>>();
const method = (name: string) => {
  let made = methods.get(name);
  if (!made) methods.set(name, (made = async (...args: unknown[]) => restored(await bridge.invoke(name, args, { id: page, holding: holding() }))));
  return made;
};
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the IPC boundary: main's handlers implement Api (main/ipc.ts)
export const api = new Proxy({}, { get: (_, name) => (typeof name === "string" ? method(name) : undefined) }) as Api;
// For the checks, which drive the app through it.
window.api = api;

/** ipcRenderer.invoke reports errors as "Error invoking remote method 'x': Error: <message>". */
export function errorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "");
}
