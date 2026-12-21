import type { UIMessage } from "ai";
import { discardedText } from "./compacting";

/**
 * What the user sends the agent, as its message's text: "[text 3] …" is item 3 (or more about it, if there is one), "[revoke 3]",
 * "[unrevoke 3]", "[done 3]" and "[undone 3]" act on it, "[keep going]" goes on once stopped. The app's own: "[agent report] …",
 * an agent's report to the chat that set it working (agent/reports.ts), a branch's agent's to its Main agent as it ends a
 * turn, a subagent's in the background to its chat as it ends; "[terminal] …", what a command the user ran from a reply
 * printed. Both can start a reply without adding an item. Earlier versions' are read as
 * these: "[3] …", "[add to 3] …" and "[response 3] …" as "[text 3] …"; from before every message was numbered, a message with
 * no header (or "[question] …"), and "[response] …", a reply about the newest of those.
 */
type UserCall =
  | { name: "text"; id: number; text: string }
  | { name: Action; id: number }
  | { name: "keep going" }
  | { name: "message"; text: string }
  | { name: "reply"; text: string }
  | { name: "report"; text: string }
  | { name: "terminal"; text: string };

export type Action = "revoke" | "unrevoke" | "done" | "undone";
const ACTIONS: readonly string[] = ["revoke", "unrevoke", "done", "undone"] satisfies Action[];
const isAction = (name: string | undefined): name is Action => name !== undefined && ACTIONS.includes(name);

export function userCall(text: string): UserCall {
  const item = /^\[(?:text |add to |response )?(\d+)\](?: ([\s\S]*))?$/.exec(text);
  if (item) return { name: "text", id: Number(item[1]), text: item[2] ?? "" };
  const [, action, id] = /^\[(revoke|unrevoke|done|undone) (\d+)\]$/.exec(text.trim()) ?? [];
  if (isAction(action)) return { name: action, id: Number(id) };
  if (text.trim() === "[keep going]") return { name: "keep going" };
  const report = /^\[agent report\] ([\s\S]+)$/.exec(text)?.[1];
  if (report !== undefined) return { name: "report", text: report };
  const ran = /^\[terminal\] ([\s\S]+)$/.exec(text)?.[1];
  if (ran !== undefined) return { name: "terminal", text: ran };
  const reply = /^\[response(?: "[^"]*")?\] ([\s\S]+)$/.exec(text)?.[1];
  if (reply !== undefined) return { name: "reply", text: reply };
  return { name: "message", text: /^\[question\] ([\s\S]+)$/.exec(text)?.[1] ?? text };
}

export function callText(call: UserCall): string {
  switch (call.name) {
    case "text":
      return `[text ${call.id}]${call.text ? ` ${call.text}` : ""}`;
    case "revoke":
    case "unrevoke":
    case "done":
    case "undone":
      return `[${call.name} ${call.id}]`;
    case "keep going":
      return "[keep going]";
    case "message":
      return call.text;
    case "reply":
      return `[response] ${call.text}`;
    case "report":
      return `[agent report] ${call.text}`;
    case "terminal":
      return `[terminal] ${call.text}`;
  }
}

/** The app's, not the user's: an agent's report (a branch's agent's, a subagent's), a command's output. */
export const fromApp = (call: UserCall): call is Extract<UserCall, { name: "report" | "terminal" }> => call.name === "report" || call.name === "terminal";

/** Not about an item of the user's: going on once stopped, or the app's. */
export const itemless = (call: UserCall): call is Extract<UserCall, { name: "keep going" | "report" | "terminal" }> => call.name === "keep going" || fromApp(call);

/**
 * Not for the agent to reply to: taking an item out of its hands, a plain message (whose reply the page asks for), a revoke
 * taken back (see specSent).
 */
const NOT_FOR_AGENT = new Set<UserCall["name"]>(["message", "revoke", "unrevoke", "done"]);
export const forAgent = (call: UserCall): boolean => !NOT_FOR_AGENT.has(call.name);

/** The spec's items' numbers, in order: each the first text sent by it. */
export function itemIds(messages: { role: string; text: string }[]): number[] {
  const ids: number[] = [];
  for (const m of messages) {
    const call = m.role === "user" && !("fromAgent" in m) ? userCall(m.text) : null;
    if (call?.name === "text" && !ids.includes(call.id)) ids.push(call.id);
  }
  return ids;
}

/** The message for what the user typed: numbered after the last item, unless it has a number, acts on an item (which must be there), or is [keep going] or "[response] …". */
export function sentText(typed: string, messages: { role: string; text: string }[], literal = false): string {
  const ids = itemIds(messages);
  // A teammate may submit a new text item only. Even a leading "[done 1]" or "[agent report]" is their literal text.
  if (literal) return callText({ name: "text", id: Math.max(0, ...ids) + 1, text: typed });
  const call = userCall(typed.trim());
  if (call.name === "message") return callText({ name: "text", id: Math.max(0, ...ids) + 1, text: call.text });
  if (call.name !== "text" && "id" in call && !ids.includes(call.id)) throw new Error(`There's no item ${call.id}.`);
  return callText(call);
}

type Parts = UIMessage["parts"];

/** A reply in the order it went: the user messages saved while it ran (`arrived`) split it where it took them in (its steering-message parts), the rest after it. */
export function weave<M extends { id: string }>(arrived: M[], parts: Parts): ({ user: M } | { parts: Parts })[] {
  const waiting = new Map(arrived.map((m) => [m.id, m]));
  const out: ({ user: M } | { parts: Parts })[] = [];
  let run: Parts = [];
  const flush = () => {
    // An SDK step can start and end without output. Its marker alone doesn't answer a steer.
    if (run.some((part) => part.type !== "step-start")) out.push({ parts: run });
    run = [];
  };
  for (const part of parts) {
    const user = part.type === "steering-message" ? waiting.get(part.id) : undefined;
    if (!user) {
      if (part.type !== "steering-message" && !discardedText(part)) run.push(part);
      continue;
    }
    flush();
    out.push({ user });
    waiting.delete(user.id);
  }
  flush();
  return [...out, ...[...waiting.values()].map((user) => ({ user }))];
}
