import http from "node:http";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { text } from "node:stream/consumers";
import { z } from "zod";
import { agentIdentity, APP_WEBSITE } from "../identity";
import { parseAs } from "../json";
import { messageOf, type McpServer } from "./types";

/**
 * The app's tools for a turn, served to the agent as an MCP server (streamable HTTP, JSON responses) on localhost: one
 * server for the app, each turn its own token, so an agent reaches only its own chat's tools.
 */

export type McpContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

export interface Tool {
  description: string;
  inputSchema: object;
  call: (args: unknown, signal: AbortSignal) => Promise<McpContent[]>;
}

interface Served {
  tools: Map<string, Tool>;
  signal: AbortSignal;
  called: boolean;
}

const served = new Map<string, Served>();
let listening: Promise<number> | null = null;
const TOKEN_BYTES = 24;
const OK = 200;
const ACCEPTED = 202;
const UNAUTHORIZED = 401;
const NOT_ALLOWED = 405;
const METHOD_NOT_FOUND = -32601;
const Address = z.object({ port: z.number() });
const Rpc = z.object({ id: z.union([z.string(), z.number()]).optional(), method: z.string(), params: z.record(z.string(), z.unknown()).default({}) });
type Rpc = z.infer<typeof Rpc>;

function port(): Promise<number> {
  listening ??= new Promise<number>((resolve, reject) => {
    const server = http.createServer((req, res) => void respond(req, res));
    // A call can wait on the user (a question, an approval) for as long as they take.
    server.requestTimeout = 0;
    server.timeout = 0;
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(Address.parse(server.address()).port));
    server.unref();
  });
  return listening;
}

export async function serve(tools: Map<string, Tool>, signal: AbortSignal): Promise<{ mcp: McpServer; stop: () => void }> {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  served.set(token, { tools, signal, called: false });
  return { mcp: { name: "void", url: `http://127.0.0.1:${String(await port())}/mcp`, token }, stop: () => served.delete(token) };
}

/** A tool call this turn, even if the agent never reported it over ACP. */
export const calledTool = (mcp: McpServer | null) => mcp !== null && served.get(mcp.token)?.called === true;

async function respond(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const reply = await replyTo(req);
  res.writeHead(reply.status, reply.json ? { "Content-Type": "application/json" } : {});
  res.end(reply.json);
}

async function replyTo(req: http.IncomingMessage): Promise<{ status: number; json?: string }> {
  const entry = served.get(/^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "");
  if (!entry) return { status: UNAUTHORIZED };
  if (req.method !== "POST") return { status: req.method === "DELETE" ? OK : NOT_ALLOWED };
  const rpc = parseAs(await text(req), Rpc);
  // A notification, or what isn't a request: nothing to answer.
  if (rpc?.id === undefined) return { status: ACCEPTED };
  return { status: OK, json: JSON.stringify({ jsonrpc: "2.0", id: rpc.id, ...(await answer(rpc, entry)) }) };
}

async function answer(rpc: Rpc, entry: Served): Promise<object> {
  switch (rpc.method) {
    case "initialize": {
      const version = typeof rpc.params.protocolVersion === "string" ? rpc.params.protocolVersion : "2025-06-18";
      return { result: { protocolVersion: version, capabilities: { tools: { listChanged: false } }, serverInfo: { ...agentIdentity(), websiteUrl: APP_WEBSITE } } };
    }
    case "ping":
      return { result: {} };
    case "tools/list":
      return { result: { tools: [...entry.tools].map(([name, t]) => ({ name, description: t.description, inputSchema: { type: "object", ...t.inputSchema, $schema: undefined } })) } };
    case "tools/call":
      entry.called = true;
      return { result: await call(rpc.params, entry) };
    default:
      return { error: { code: METHOD_NOT_FOUND, message: `Method not found: ${rpc.method}` } };
  }
}

async function call(params: Rpc["params"], entry: Served): Promise<object> {
  const name = typeof params.name === "string" ? params.name : "";
  const called = entry.tools.get(name);
  try {
    if (!called) throw new Error(`No tool named ${name}.`);
    return { content: await called.call(params.arguments ?? {}, entry.signal) };
  } catch (error) {
    return { content: [{ type: "text", text: messageOf(error) }], isError: true };
  }
}

/** The MCP server for an agent that takes one only over stdio: a small program of the app's (mcp-stdio.js, run by its own Node) that carries each message. */
export function stdioServer(mcp: McpServer): { command: string; args: string[]; env: { name: string; value: string }[] } {
  return {
    command: process.execPath,
    args: [path.join(__dirname, "mcp-stdio.js")],
    env: [
      { name: "ELECTRON_RUN_AS_NODE", value: "1" },
      { name: "VOID_MCP_URL", value: mcp.url },
      { name: "VOID_MCP_AUTHORIZATION", value: `Bearer ${mcp.token}` },
    ],
  };
}
