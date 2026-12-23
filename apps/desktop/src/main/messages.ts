import type { FileUIPart } from "ai";
import { randomUUID } from "node:crypto";
import { savedFiles, userMessage } from "../shared/newChat";
import type { Message } from "../shared/types";

export { branchName } from "../shared/newChat";

/** A message's text and files (data URLs only). With a file, the text can be empty. */
export function messageInput(value: string, given: FileUIPart[] = []) {
  const files = savedFiles(given);
  const text = value.trim();
  if (!text && files.length === 0) throw new Error("Message is empty.");
  return { text, files };
}

/** The app's own prompts and agent reports use the user role too. Keep them distinct from human messages. */
export const appMessage = (typed: string, files: FileUIPart[], createdAt: number): Message => userMessage({ id: randomUUID(), typed, files, createdAt, app: true });
