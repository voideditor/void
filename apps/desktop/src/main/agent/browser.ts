import { stat } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { agentTab, closeTab, listTabs, navigate, normalizeUrl, openPage, ownTab, page, settle, type Tab } from "../browser";
import { answered, type Request } from "../browserCdp";
import { fileOf, unkeyed, unkeyedIn, type Given } from "../browserFiles";
import { modifierBits } from "../browserKeys";
import { FILE_INPUT, FOCUS, HAS_TEXT, POINT, SELECT, SNAPSHOT } from "../browserScripts";
import { emit } from "../ipc";
import { MAX_PAGE_S, PAGE_S, timeLimited } from "../timeLimit";
import { approve, approveOutside, located, tool, type ToolContext } from "./context";

/**
 * Browser tabs beside the chat, which the user sees and can use too: one per page the agent opens; each tool works in the tab it
 * names, else the one it last used. Claude's browser tools are their model.
 */

const SHOT_WIDTH = 1280;
const WHEEL_PX = 100;
const SCROLLED_MS = 250;
const POLL_MS = 200;
const MAX_WAIT_S = 60;
const OUTPUT_CHARS = 20_000;
const REQUESTS_LISTED = 100;
/** The wheel's way for each direction: across, then down. */
const WHEEL = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] } as const;

const Snapshot = z.object({ url: z.string(), title: z.string(), page: z.number(), pages: z.number(), text: z.string(), elements: z.array(z.string()) });
const Found = z.object({ url: z.string(), title: z.string(), found: z.array(z.string()), more: z.number() });
const At = z.object({ x: z.number(), y: z.number() }).nullable();
const Size = z.object({ width: z.number(), height: z.number() });
const Scrolled = z.object({ scrollX: z.number(), scrollY: z.number() });
const Selected = z.union([z.null(), z.object({ selected: z.array(z.string()) }), z.object({ checked: z.boolean() }), z.object({ options: z.array(z.string()) }), z.object({ kind: z.string() })]);

const tab = z.string().optional().describe("Which tab (from browser_open or browser_tabs); the one you last used if not given");
const timeout_seconds = z.number().int().min(1).max(MAX_PAGE_S).optional().describe(`Default ${PAGE_S}`);
const ref = z.string().describe("Its ref from browser_snapshot or browser_find, like e3");
/** An element, or a point in the last screenshot. */
const target = {
  ref: ref.optional(),
  x: z.number().optional().describe("Instead of a ref: pixels from the left of the last browser_screenshot, with y"),
  y: z.number().optional().describe("Pixels from the top of the last browser_screenshot"),
  tab,
};
type Target = { ref?: string | undefined; x?: number | undefined; y?: number | undefined };

const clip = (text: string) => (text.length > OUTPUT_CHARS ? `${text.slice(0, OUTPUT_CHARS)}… (${text.length - OUTPUT_CHARS} more characters)` : text);
const noRef = (ref: string) => new Error(`There's no ${ref} on the page now; take a new browser_snapshot.`);

/** In the page, the element with this ref from the last snapshot or find. */
function byRef(ref: string): string {
  if (!/^e\d+$/.test(ref)) throw new Error(`${ref} isn't a ref from browser_snapshot or browser_find (like e3).`);
  return `document.querySelector('[data-agent-ref="${ref}"]')`;
}

const evaluate = (tab: Tab, code: string): Promise<unknown> => answered(() => tab.view.webContents.executeJavaScript(code));
const run = (tab: Tab, script: string, ...args: string[]) => evaluate(tab, `(${script})(${args.join(", ")})`);
const sizeOf = async (tab: Tab) => Size.parse(await evaluate(tab, "({ width: innerWidth, height: innerHeight })"));

/** Where to act: an element's middle (scrolled into view, unless `stay`), else a point in the last screenshot. */
async function pointOf(tab: Tab, { ref, x, y }: Target, stay = false) {
  if (ref !== undefined) {
    const point = At.parse(await run(tab, POINT, byRef(ref), String(stay)));
    if (!point) throw noRef(ref);
    return point;
  }
  if (x === undefined || y === undefined) throw new Error("Give a ref, or x and y in the last browser_screenshot's pixels.");
  return { x: x * tab.scale, y: y * tab.scale };
}

const kb = (bytes: number) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} kB`);
const requestLine = (r: Request) =>
  `[${r.id}] ${r.method} ${r.failed === null ? (r.status ?? "…") : `failed (${r.failed})`} ${r.type} ${r.url}${r.size === null ? "" : ` (${kb(r.size)})`}`;

export function browserTools(ctx: ToolContext) {
  return { ...pageTools(ctx), ...pointerTools(ctx), ...keyTools(ctx), ...devTools(ctx) };
}

/** A page the agent opens (`load`), for as long as it gives it: past that it's told, its tab left loading. Those the user opens have no limit. */
const loaded = <T>(url: string, load: () => Promise<T>, seconds = PAGE_S): Promise<T> => {
  const late = `${url} timed out after ${seconds} s. Its tab is still open, and may still be loading: look at it with browser_snapshot, or if it's just slow, go there again with browser_navigate and a longer timeout_seconds (${MAX_PAGE_S} at most).`;
  return timeLimited(seconds * 1000, late, load);
};

/**
 * What a page from this Mac's files gives its tab (main/browserFiles.ts), its file as it is on disk (located): the chat's
 * worktree, if it's in that; else the file alone, once the user allows it, as any use of a file outside it is (approveOutside;
 * Full access allows it unasked). Null for a web page.
 */
async function pageGiven(ctx: ToolContext, toolCallId: string, tool: string, url: string): Promise<Given | null> {
  const address = normalizeUrl(url);
  if (!/^file:/i.test(address)) return null;
  const file = fileOf(address);
  if (file === null) throw new Error(`${url} isn't a file on this computer.`);
  const { full, outside, failed } = await located({ cwd: ctx.cwd ?? path.parse(path.resolve(file)).root }, file);
  if (!outside && ctx.cwd !== null) return { folder: ctx.cwd };
  await approveOutside(ctx, toolCallId, tool, { verb: "Open", path: full });
  if (failed) throw failed;
  return { file: full };
}

/** What a tool did, or why it failed, with no page's key in it (unkeyed): it goes into the chat, which other chats' agents read. */
function unkeyedRun<T>(run: Promise<T>): Promise<T> {
  return run.then(unkeyedIn, (err: unknown) => {
    throw new Error(unkeyed(err instanceof Error ? err.message : "It failed."));
  });
}

/** Opening pages, reading them, and closing them. */
function pageTools(ctx: ToolContext) {
  const { threadId } = ctx;
  return {
    browser_open: tool({
      description:
        "Open a URL in a new browser tab beside this chat, e.g. a local dev server or a docs page; the user sees it and can use it too. Each page you open gets its own tab. Read it with browser_snapshot.",
      inputSchema: z.object({ url: z.string(), timeout_seconds }),
      execute: async ({ url, timeout_seconds }, { toolCallId }) => {
        const given = await pageGiven(ctx, toolCallId, "browser_open", url);
        return unkeyedRun(loaded(url, () => openPage(threadId, url, given), timeout_seconds));
      },
    }),
    browser_navigate: tool({
      description: "Go to a URL in a browser tab that's open (the one you last used if not given), or in a new one if none is.",
      inputSchema: z.object({ url: z.string(), tab, timeout_seconds }),
      execute: async ({ url, tab, timeout_seconds }, { toolCallId }) => {
        // Another chat's tab is refused before the user's asked anything for it.
        ownTab(threadId, tab);
        const given = await pageGiven(ctx, toolCallId, "browser_navigate", url);
        return unkeyedRun(loaded(url, () => navigate(threadId, url, tab, given), timeout_seconds));
      },
    }),
    browser_tabs: tool({
      description: "The browser tabs opened beside this chat that are still open, with their URLs and titles.",
      inputSchema: z.object({}),
      execute: async () => ({ tabs: listTabs(threadId) }),
    }),
    browser_close: tool({
      description: "Close a browser tab beside this chat (the one you last used if not given).",
      inputSchema: z.object({ tab }),
      execute: async ({ tab: id }) => {
        const tab = agentTab(threadId, id);
        closeTab(tab.id);
        emit("browser:closed", tab.id);
        return { closed: tab.id, tabs: listTabs(threadId) };
      },
    }),
    browser_snapshot: tool({
      description:
        "A tab's text, and its links, buttons and fields, each with a ref like e3 for the tools that act on them; a ref lasts while its element is on the page. A long page comes in parts: when pages is over 1, ask for page 2 and on.",
      inputSchema: z.object({ page: z.number().int().min(1).optional().describe("Which part of a long page; 1 if not given"), tab }),
      execute: async ({ page: n = 1, tab: id }): Promise<unknown> => {
        const tab = agentTab(threadId, id);
        return unkeyedRun(run(tab, SNAPSHOT, JSON.stringify({ page: n, query: null })).then((found) => ({ tab: tab.id, ...Snapshot.parse(found) })));
      },
    }),
    browser_find: tool({
      description:
        "Find what's on a page by its words: the links, buttons and fields whose names have them, and text that does, each with a ref (20 at most). Quicker than a snapshot on a long page.",
      inputSchema: z.object({ query: z.string(), tab }),
      execute: async ({ query, tab: id }): Promise<unknown> => {
        const tab = agentTab(threadId, id);
        return unkeyedRun(run(tab, SNAPSHOT, JSON.stringify({ page: 1, query })).then((found) => ({ tab: tab.id, ...Found.parse(found) })));
      },
    }),
    browser_screenshot: tool({
      description: "A screenshot of a tab's page, to check how it looks. Its pixels are the x and y that browser_click, browser_hover, browser_drag and browser_scroll take.",
      inputSchema: z.object({ tab }),
      // A JPEG in the page's pixels, at most 1280 wide: the agent's x and y are its own.
      execute: async ({ tab: id }) => {
        const tab = agentTab(threadId, id);
        const image = await answered(() => tab.view.webContents.capturePage());
        if (image.isEmpty()) throw new Error("The page hasn't drawn anything yet.");
        const size = await sizeOf(tab);
        const width = Math.min(size.width, SHOT_WIDTH);
        tab.scale = size.width / width;
        const height = Math.round(size.height / tab.scale);
        return { mediaType: "image/jpeg", image: image.resize({ width, height, quality: "good" }).toJPEG(70).toString("base64"), width, height };
      },
      toModelOutput: ({ output }) => ({
        type: "content",
        value: [{ type: "text", text: `${output.width}×${output.height}` }, { type: "file", data: { type: "data", data: output.image }, mediaType: output.mediaType }],
      }),
    }),
  };
}

/** The mouse, as a person uses it on the page. */
function pointerTools({ threadId }: ToolContext) {
  return {
    browser_click: tool({
      description:
        "Click an element, by its ref, or a point in the last browser_screenshot (x and y). The right or middle button, a double or triple click, and keys held while clicking are options.",
      inputSchema: z.object({
        ...target,
        button: z.enum(["left", "right", "middle"]).optional(),
        clicks: z.number().int().min(1).max(3).optional().describe("2 for a double click, 3 for a triple one"),
        modifiers: z.string().optional().describe('Keys held while clicking: "shift", "cmd", "ctrl" or "alt", or several, as "cmd+shift"'),
      }),
      execute: async ({ button = "left", clicks = 1, modifiers, tab: id, ...at }) => {
        const tab = agentTab(threadId, id);
        const bits = modifierBits(modifiers);
        await tab.cdp.click(await pointOf(tab, at), { button, clicks, modifiers: bits });
        await settle(tab.view.webContents);
        return page(tab);
      },
    }),
    browser_hover: tool({
      description: "Move the mouse over an element (by its ref) or a point (x and y), for what hovering shows: menus, tooltips.",
      inputSchema: z.object(target),
      execute: async ({ tab: id, ...at }) => {
        const tab = agentTab(threadId, id);
        await tab.cdp.hover(await pointOf(tab, at));
        return page(tab);
      },
    }),
    browser_drag: tool({
      description: "Drag from an element or point (ref, or x and y) to another (to_ref, or to_x and to_y): a slider's handle, a card to a list, a file onto a drop zone.",
      inputSchema: z.object({ ...target, to_ref: ref.optional(), to_x: z.number().optional(), to_y: z.number().optional() }),
      // The start's scrolled into view, the end's where it is then.
      execute: async ({ to_ref, to_x, to_y, tab: id, ...at }) => {
        const tab = agentTab(threadId, id);
        const from = await pointOf(tab, at);
        await tab.cdp.drag(from, await pointOf(tab, { ref: to_ref, x: to_x, y: to_y }, true));
        await settle(tab.view.webContents);
        return page(tab);
      },
    }),
    browser_scroll: tool({
      description:
        "Scroll an element into view (by its ref), or scroll with the wheel where x and y are (the page's middle if not given). Returns where the page is scrolled to.",
      inputSchema: z.object({
        ...target,
        direction: z.enum(["up", "down", "left", "right"]).optional().describe("down if not given"),
        amount: z.number().int().min(1).max(30).optional().describe("Notches of the wheel, 100 pixels each; 3 if not given"),
      }),
      execute: async ({ ref, x, y, direction = "down", amount = 3, tab: id }) => {
        const tab = agentTab(threadId, id);
        if (ref !== undefined) await pointOf(tab, { ref });
        else {
          const size = await sizeOf(tab);
          const at = x !== undefined && y !== undefined ? { x: x * tab.scale, y: y * tab.scale } : { x: size.width / 2, y: size.height / 2 };
          const [across, down] = WHEEL[direction];
          await tab.cdp.wheel(at, across * amount * WHEEL_PX, down * amount * WHEEL_PX);
          await sleep(SCROLLED_MS);
        }
        const scrolled = Scrolled.parse(await evaluate(tab, "({ scrollX: Math.round(scrollX), scrollY: Math.round(scrollY) })"));
        return { ...page(tab), ...scrolled };
      },
    }),
  };
}

/** The keyboard, and the page's fields. */
function keyTools({ threadId, signal }: ToolContext) {
  return {
    browser_press: tool({
      description:
        'Press keys where the page\'s focus is: a key ("Escape", "Tab", "ArrowDown", "Enter", "F5", "a"), a shortcut ("cmd+a", "shift+Tab"), or several in turn, space-separated ("cmd+a Backspace").',
      inputSchema: z.object({ keys: z.string(), repeat: z.number().int().min(1).max(50).optional().describe("Presses them this many times"), tab }),
      execute: async ({ keys, repeat = 1, tab: id }) => {
        const tab = agentTab(threadId, id);
        await tab.cdp.press(keys, repeat);
        await settle(tab.view.webContents);
        return page(tab);
      },
    }),
    browser_type: tool({
      description: "Replace a field's text, by its ref from browser_snapshot; without a ref, type where the focus is (after a click, say). submit presses Enter after.",
      inputSchema: z.object({ ref: ref.optional(), text: z.string(), submit: z.boolean().optional(), tab }),
      execute: async ({ ref, text, submit, tab: id }) => {
        const tab = agentTab(threadId, id);
        if (ref !== undefined && (await run(tab, FOCUS, byRef(ref))) !== true) throw noRef(ref);
        await answered(() => tab.view.webContents.insertText(text));
        if (submit) {
          await tab.cdp.press("Enter");
          await settle(tab.view.webContents);
        }
        return page(tab);
      },
    }),
    browser_select: tool({
      description:
        "Choose a select's option, by its words or value (several, as a list, in a multiple select); or check or uncheck a checkbox, radio or switch (true or false). By its ref.",
      inputSchema: z.object({ ref, value: z.union([z.string(), z.array(z.string()), z.boolean()]), tab }),
      execute: async ({ ref, value, tab: id }) => {
        const tab = agentTab(threadId, id);
        const result = Selected.parse(await run(tab, SELECT, byRef(ref), JSON.stringify(value)));
        if (result === null) throw noRef(ref);
        if ("options" in result) throw new Error(`${ref} has no option ${JSON.stringify(value)}; its options: ${result.options.join(", ")}.`);
        if ("kind" in result) throw new Error(`${ref} is a ${result.kind}, not a select, checkbox or radio: type into a field with browser_type.`);
        await settle(tab.view.webContents);
        return { ...page(tab), ...result };
      },
    }),
    browser_wait: tool({
      description: "Wait until the page shows text, or until text is gone from it (timeout seconds at most: 10 if not given, 60 at most); with neither, wait seconds.",
      inputSchema: z.object({ text: z.string().optional(), gone: z.string().optional(), timeout: z.number().min(0).optional(), seconds: z.number().min(0).optional(), tab }),
      execute: async ({ text, gone, seconds = 1, timeout = 10, tab: id }) => {
        const tab = agentTab(threadId, id);
        const wanted = text ?? gone;
        // Its reply stopped, the wait's given up: the page isn't read again.
        if (wanted === undefined) {
          await sleep(Math.min(seconds, MAX_WAIT_S) * 1000, undefined, { signal });
          return page(tab);
        }
        const start = Date.now();
        for (;;) {
          // Mid-navigation, the page can't answer: not yet.
          const has = await run(tab, HAS_TEXT, JSON.stringify(wanted)).catch(() => null);
          if (has === (text !== undefined)) return { ...page(tab), waited: Math.round((Date.now() - start) / 100) / 10 };
          if (Date.now() - start > Math.min(timeout, MAX_WAIT_S) * 1000) throw new Error(text === undefined ? `"${gone}" was still there after ${timeout} s.` : `"${text}" didn't show in ${timeout} s.`);
          await sleep(POLL_MS, undefined, { signal });
        }
      },
    }),
  };
}

/**
 * A file to upload, as it is on disk (located: each link followed, nothing on another computer looked at): what's asked of.
 * One whose way couldn't be found is asked of as it's given, and fails (`failed`) once the user's answered.
 */
async function toUpload(cwd: string | null, file: string) {
  if (cwd === null && !path.isAbsolute(file)) throw new Error(`${file}: give its full path.`);
  return located({ cwd: cwd ?? path.parse(path.resolve(file)).root }, file);
}

/** What a developer's tools show of the page, and files given to it. */
function devTools(ctx: ToolContext) {
  const { threadId } = ctx;
  return {
    browser_eval: tool({
      description: "Run JavaScript in a tab's page, as its console does (top-level await works), and get the value of its last expression, as JSON.",
      inputSchema: z.object({ code: z.string(), tab }),
      execute: async ({ code, tab: id }): Promise<unknown> => {
        const tab = agentTab(threadId, id);
        const value = await unkeyedRun(tab.cdp.evaluate(code));
        const json = JSON.stringify(value);
        return unkeyedIn({ tab: tab.id, value: json.length > OUTPUT_CHARS ? clip(json) : value });
      },
    }),
    browser_console: tool({
      description: "A tab's recent console messages: logs, warnings and errors.",
      inputSchema: z.object({ tab }),
      execute: async ({ tab }) => unkeyedIn({ messages: agentTab(threadId, tab).console.slice(-50) }),
    }),
    browser_network: tool({
      description:
        "A tab's network requests since its page loaded (with filter, those whose address has it): each one's id, method, status, type, address and size. Given a request's id, its response's body.",
      inputSchema: z.object({ filter: z.string().optional(), request: z.string().optional().describe("A request's id, for its response's body"), tab }),
      execute: async ({ filter, request, tab: id }) => {
        const tab = agentTab(threadId, id);
        if (request !== undefined) {
          const known = tab.cdp.requests.get(request);
          if (!known) throw new Error(`This tab has no request ${request} since its page loaded; see browser_network.`);
          const { body, base64Encoded } = await tab.cdp.body(request).catch(() => {
            throw new Error(`Request ${request}'s response isn't kept: it may not have come yet, or have no body.`);
          });
          return unkeyedIn({ request: requestLine(known), body: base64Encoded ? `[${Buffer.byteLength(body, "base64")} bytes, not text]` : clip(body) });
        }
        // Each address as the agent's shown it (unkeyed), what its filter's matched against too.
        const words = filter?.toLowerCase() ?? "";
        const all = [...tab.cdp.requests.values()].filter((r) => unkeyed(r.url).toLowerCase().includes(words));
        return unkeyedIn({ tab: tab.id, requests: all.slice(-REQUESTS_LISTED).map(requestLine), ...(all.length > REQUESTS_LISTED && { earlier: all.length - REQUESTS_LISTED }) });
      },
    }),
    browser_upload: tool({
      description: "Put files (paths in the worktree, or absolute) into a page's file input, by its ref (or a label or button with one), as choosing them would. The user is asked first.",
      inputSchema: z.object({ ref, files: z.array(z.string()).min(1), tab }),
      execute: async ({ ref, files, tab: id }, { toolCallId }) => {
        // Its tab first: another chat's is refused before the user's asked anything for it.
        const tab = agentTab(threadId, id);
        const found = await Promise.all(files.map((file) => toUpload(ctx.cwd, file)));
        const paths = found.map(({ full }) => full);
        await approve(ctx, toolCallId, "browser_upload", paths.join(", "));
        // Whether each is a file, only once the user's allowed it: nothing's told of what's on disk before.
        for (const { full, failed } of found) {
          if (failed) throw failed;
          if (!(await stat(full).catch(() => null))?.isFile()) throw new Error(`${full} isn't a file.`);
        }
        if ((await run(tab, "(el) => !!el", byRef(ref))) !== true) throw noRef(ref);
        if (!(await tab.cdp.setFiles(`(${FILE_INPUT})(${byRef(ref)})`, paths))) throw new Error(`${ref} isn't a file input, or a label or button with one.`);
        await settle(tab.view.webContents);
        return { ...page(tab), uploaded: paths.map((p) => path.basename(p)) };
      },
    }),
  };
}
