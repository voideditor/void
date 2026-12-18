import type { FileUIPart } from "ai";
import { randomBytes, randomUUID } from "node:crypto";
import { isSpecTask, savedFiles, userMessage as saved } from "../shared/newChat";
import type { Message, Thread } from "../shared/types";

/** e.g. "Fix the login bug" -> "fix-the-login-bug-3f9a". */
export function branchName(text: string): string {
  const words = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").slice(0, 5);
  const slug = words.join("-").slice(0, 40).replace(/-+$/, "");
  return `${slug || "worktree"}-${randomBytes(2).toString("hex")}`;
}

/** A message's text and files (data URLs only). With a file, the text can be empty. */
export function messageInput(value: string, given: FileUIPart[] = []) {
  const files = savedFiles(given);
  const text = value.trim();
  if (!text && files.length === 0) throw new Error("Message is empty.");
  return { text, files };
}

type Conversation = Pick<Thread, "messages"> & Parameters<typeof isSpecTask>[0];

/** The user's message as saved, numbered only for Spec (shared/newChat.ts). */
export const userMessage = (typed: string, files: FileUIPart[], createdAt: number, thread: Conversation): Message => saved({ id: randomUUID(), typed, files, createdAt }, thread.messages, isSpecTask(thread) ? "spec" : "chat");

/** The app's own prompts and agent reports use the user role too. Keep them distinct from human messages. */
export const appMessage = (typed: string, files: FileUIPart[], createdAt: number, thread: Conversation): Message => ({ ...userMessage(typed, files, createdAt, thread), app: true });
