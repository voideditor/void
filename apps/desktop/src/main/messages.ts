import type { FileUIPart } from "ai";
import { randomBytes, randomUUID } from "node:crypto";
import { savedFiles, userMessage } from "../shared/newChat";
import type { Message } from "../shared/types";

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

/** The app's own prompts and agent reports use the user role too. Keep them distinct from human messages. */
export const appMessage = (typed: string, files: FileUIPart[], createdAt: number): Message => userMessage({ id: randomUUID(), typed, files, createdAt, app: true });
