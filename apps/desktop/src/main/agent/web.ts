import { z } from "zod";
import { normalizeUrl } from "../browser";
import { clip } from "../tasks";
import { tool, type ToolContext } from "./context";
import { asModelOutput, type FileOutput } from "./files";

const MAX_BYTES = 20 * 1024 * 1024;
/** Kinds of file that go to the model as files, not text. */
const AS_FILE = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);

/** The provider's own web search, run on its servers, and reading a page here (a local dev server's too). */
export function webTools(ctx: ToolContext) {
  return {
    ...(ctx.native.webSearch && { web_search: ctx.native.webSearch }),
    web_fetch: tool({
      description:
        "Read a web page as Markdown: its main text, with links, without opening a browser tab. Works for local dev servers too. A PDF or an image comes back as itself. Use it for docs, issues and pages from search results.",
      inputSchema: z.object({ url: z.string() }),
      execute: async ({ url }, { abortSignal }) => fetchPage(url, abortSignal ?? ctx.signal),
      toModelOutput: asModelOutput,
    }),
  };
}

/** Node's fetch, not Electron's net.fetch, which doesn't say where a redirect led (which links are made absolute from). */
async function fetchPage(input: string, signal: AbortSignal): Promise<FileOutput | { url: string; title?: string; content: string; truncated: boolean }> {
  const url = normalizeUrl(input);
  if (!/^https?:\/\//i.test(url)) throw new Error(`Can't fetch ${input}: only web pages (http or https) can be.`);
  const response = await fetch(url, { signal, headers: { accept: "text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.8" } }).catch((err: unknown) => {
    if (signal.aborted) throw err;
    // Why it failed (ECONNREFUSED: nothing is listening there), not just "fetch failed".
    const cause = err instanceof Error && err.cause instanceof Error ? err.cause : null;
    const why = cause && "code" in cause && typeof cause.code === "string" ? cause.code : cause?.message;
    throw new Error(`Couldn't reach ${url}: ${why ?? String(err)}.`);
  });
  if (!response.ok) throw new Error(`${response.url} answered ${response.status} ${response.statusText}.`);
  const bytes = await readUpTo(response, MAX_BYTES);
  if (!bytes) throw new Error(`${response.url} is more than ${MAX_BYTES / 1024 / 1024} MB, too big to read.`);
  const type = (response.headers.get("content-type") ?? "").replace(/;.*/, "").trim().toLowerCase();
  if (AS_FILE.has(type)) return { url: response.url, mediaType: type, data: bytes.toString("base64") };
  const text = bytes.toString("utf8");
  if (type !== "text/html" && type !== "application/xhtml+xml") return { url: response.url, content: clip(text, 60_000), truncated: text.length > 60_000 };
  const { title, markdown } = await htmlToMarkdown(text, response.url);
  return { url: response.url, title, content: clip(markdown, 60_000), truncated: markdown.length > 60_000 };
}

/** A response's body, unless it's more than `max` bytes: then null, having stopped reading. */
async function readUpTo(response: Response, max: number): Promise<Buffer | null> {
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const next = await reader?.read();
    if (!next || next.done) return Buffer.concat(chunks);
    size += next.value.length;
    if (size > max) {
      await reader?.cancel();
      return null;
    }
    chunks.push(next.value);
  }
}

/** A page's article (Mozilla's Readability), else its whole body, as Markdown (Turndown) with absolute links. */
async function htmlToMarkdown(html: string, base: string): Promise<{ title: string; markdown: string }> {
  const [{ parseHTML }, { Readability }, { default: TurndownService }] = await Promise.all([import("linkedom"), import("@mozilla/readability"), import("turndown")]);
  const { document } = parseHTML(html);
  for (const [selector, attribute] of [["a[href]", "href"], ["img[src]", "src"]] as const) {
    for (const element of document.querySelectorAll(selector)) {
      try {
        element.setAttribute(attribute, new URL(element.getAttribute(attribute) ?? "", base).href);
      } catch {
        // Not a URL: left as it is.
      }
    }
  }
  // Read before Readability, which changes the document.
  const title = document.title.trim();
  const body = document.body.innerHTML;
  const article = new Readability(document).parse();
  const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-" });
  turndown.remove(["script", "style", "noscript"]);
  return { title: article?.title?.trim() || title, markdown: turndown.turndown(article?.content || body).trim() };
}
