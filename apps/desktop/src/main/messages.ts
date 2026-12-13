import type { FileUIPart } from "ai";
import { randomBytes, randomUUID } from "node:crypto";
import { userMessage as saved } from "../shared/newChat";
import type { Message } from "../shared/types";

/** e.g. "Fix the login bug" -> "fix-the-login-bug-3f9a". */
export function branchName(text: string): string {
  const words = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").slice(0, 5);
  const slug = words.join("-").slice(0, 40).replace(/-+$/, "");
  return `${slug || "worktree"}-${randomBytes(2).toString("hex")}`;
}

/** The user's message as saved, numbered after `messages` (shared/newChat.ts). */
export const userMessage = (typed: string, files: FileUIPart[], createdAt: number, messages: { role: string; text: string }[]): Message => saved({ id: randomUUID(), typed, files, createdAt }, messages);
