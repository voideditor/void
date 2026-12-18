import { createInterface } from "node:readline";

/**
 * Carries an agent's MCP messages from its stdin to the app's MCP server (bridge.ts) and the answers back to its stdout, a
 * message a line: for an agent that takes MCP servers only over stdio. Run by the app's own Node (ELECTRON_RUN_AS_NODE).
 */

const url = process.env.VOID_MCP_URL ?? "";
const authorization = process.env.VOID_MCP_AUTHORIZATION ?? "";

function idOf(line: string): unknown {
  try {
    const message: unknown = JSON.parse(line);
    return typeof message === "object" && message !== null && "id" in message ? message.id : undefined;
  } catch {
    return undefined;
  }
}

async function carry(line: string): Promise<void> {
  if (!line.trim()) return;
  try {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: authorization }, body: line });
    const text = await response.text();
    if (text.trim()) process.stdout.write(`${text.trim()}\n`);
  } catch (error) {
    const id = idOf(line);
    if (id !== undefined) process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32603, message: error instanceof Error ? error.message : String(error) } })}\n`);
  }
}

createInterface({ input: process.stdin }).on("line", (line) => void carry(line));
