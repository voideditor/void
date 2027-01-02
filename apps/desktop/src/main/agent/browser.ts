import { stat } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { agentTab, capture, closeTab, drawn, listTabs, navigate, normalizeUrl, openPage, ownTab, page, type Tab } from "../browser";
import { answered, type Request } from "../browserCdp";
import { fileOf, unkeyed, unkeyedIn, type Given } from "../browserFiles";
import { modifierBits } from "../browserKeys";
import { settle } from "../browserLoad";
import { FILE_INPUT, FOCUS, HAS_TEXT, POINT, SELECT, SNAPSHOT } from "../browserScripts";
import { emit } from "../ipc";
import { MAX_PAGE_S, PAGE_S, timeLimited } from "../timeLimit";
import { approve, approveOutside, ASKS, located, tool, type ToolContext } from "./context";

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
const MESSAGES_LISTED = 50;
/** The wheel's way for each direction: across, then down. */
const WHEEL = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] } as const;

const Snapshot = z.object({ url: z.string(), title: z.string(), page: z.number(), pages: z.number(), text: z.string(), elements: z.array(z.string()) });
const Found = z.object({ url: z.string(), title: z.string(), found: z.array(z.string()), more: z.number() });
const At = z.object({ x: z.number(), y: z.number() }).nullable();
const Size = z.object({ width: z.number(), height: z.number() });
const Scrolled = z.object({ scrollX: z.number(), scrollY: z.number() });
const Selected = z.union([z.null(), z.object({ selected: z.array(z.string()) }), z.object({ checked: z.boolean() }), z.object({ options: z.array(z.string()) }), z.object({ kind: z.string() })]);

const tab = z.string().optional().describe("The tab's id, from browser_open or browser_tabs. Leave it out to use the tab you last used.");
const timeout_seconds = z.number().int().min(1).max(MAX_PAGE_S).optional().describe(`How long to wait for the page to load, in seconds (${PAGE_S} by default).`);
const ref = z.string().describe("The element's ref, like e3, from browser_snapshot or browser_find.");
const FROM_TOP = "How many pixels from the top edge of that screenshot.";
/** An element, or a point in the last screenshot. */
const target = {
  ref: ref.optional(),
  x: z.number().optional().describe("Instead of a ref, a point in your last screenshot: how many pixels from its left edge. Give y too."),
  y: z.number().optional().describe(FROM_TOP),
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

/** The tab to use the mouse or the keys in, its page drawn: till then they don't reach it (browser.ts). */
async function drawnTab(threadId: string, id: string | undefined): Promise<Tab> {
  const tab = agentTab(threadId, id);
  await answered(() => drawn(tab));
  return tab;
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
        "Open a page in a new browser tab beside this chat, like a local dev server or a docs page. The user can see the tab and use it too. To read the page, use browser_snapshot. To go somewhere else in a tab you already have open, use browser_navigate.",
      inputSchema: z.object({ url: z.string().describe("The address to open."), timeout_seconds }),
      execute: async ({ url, timeout_seconds }, { toolCallId }) => {
        const given = await pageGiven(ctx, toolCallId, "browser_open", url);
        return unkeyedRun(loaded(url, () => openPage(threadId, url, given), timeout_seconds));
      },
    }),
    browser_navigate: tool({
      description: "Go to another address in a browser tab you already have open. If there isn't one, this opens a new tab.",
      inputSchema: z.object({ url: z.string().describe("The address to go to."), tab, timeout_seconds }),
      execute: async ({ url, tab, timeout_seconds }, { toolCallId }) => {
        // Another chat's tab is refused before the user's asked anything for it.
        ownTab(threadId, tab);
        const given = await pageGiven(ctx, toolCallId, "browser_navigate", url);
        return unkeyedRun(loaded(url, () => navigate(threadId, url, tab, given), timeout_seconds));
      },
    }),
    browser_tabs: tool({
      description: "List the browser tabs that are open beside this chat, with each one's id, address and title.",
      inputSchema: z.object({}),
      execute: async () => ({ tabs: listTabs(threadId) }),
    }),
    browser_close: tool({
      description: "Close a browser tab beside this chat.",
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
        "Read the page in a browser tab. You get its text, and a list of its links, buttons and fields. Each of those has a ref, like e3, which you give to the other browser tools to act on it. A ref works for as long as that element is on the page. A long page comes in parts: if pages is more than 1, ask for the next one with page.",
      inputSchema: z.object({ page: z.number().int().min(1).optional().describe("Which part of a long page to read (1 by default)."), tab }),
      execute: async ({ page: n = 1, tab: id }): Promise<unknown> => {
        const tab = agentTab(threadId, id);
        return unkeyedRun(run(tab, SNAPSHOT, JSON.stringify({ page: n, query: null })).then((found) => ({ tab: tab.id, ...Snapshot.parse(found) })));
      },
    }),
    browser_find: tool({
      description:
        "Find something on the page by its words. You get up to 20 links, buttons, fields and pieces of text that contain them, each with a ref you can act on. On a long page, this saves reading the whole thing.",
      inputSchema: z.object({ query: z.string().describe("The words to look for."), tab }),
      execute: async ({ query, tab: id }): Promise<unknown> => {
        const tab = agentTab(threadId, id);
        return unkeyedRun(run(tab, SNAPSHOT, JSON.stringify({ page: 1, query })).then((found) => ({ tab: tab.id, ...Found.parse(found) })));
      },
    }),
    browser_screenshot: tool({
      description: "Take a screenshot of the page to see how it looks. You can use points in the picture as x and y in browser_click, browser_hover, browser_drag and browser_scroll. If you only need to know what the page says, use browser_snapshot.",
      inputSchema: z.object({ tab }),
      // A JPEG in the page's pixels, at most 1280 wide: the agent's x and y are its own.
      execute: async ({ tab: id }) => {
        const tab = agentTab(threadId, id);
        const image = await answered(() => capture(tab));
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
        "Click something on the page. Say what with a ref, or with x and y for a point in your last screenshot. You can also right-click, double-click, or hold keys down while you click.",
      inputSchema: z.object({
        ...target,
        button: z.enum(["left", "right", "middle"]).optional().describe("Which mouse button to use (left by default)."),
        clicks: z.number().int().min(1).max(3).optional().describe("2 for a double-click, 3 for a triple-click."),
        modifiers: z.string().optional().describe('Keys to hold down: "shift", "cmd", "ctrl" or "alt", or a few together, like "cmd+shift".'),
      }),
      execute: async ({ button = "left", clicks = 1, modifiers, tab: id, ...at }) => {
        const bits = modifierBits(modifiers);
        const tab = await drawnTab(threadId, id);
        await tab.cdp.click(await pointOf(tab, at), { button, clicks, modifiers: bits });
        await settle(tab.view.webContents);
        return page(tab);
      },
    }),
    browser_hover: tool({
      description: "Move the mouse over something on the page to see what appears, like a menu or a tooltip. Say where with a ref, or with x and y for a point in your last screenshot.",
      inputSchema: z.object(target),
      execute: async ({ tab: id, ...at }) => {
        const tab = await drawnTab(threadId, id);
        await tab.cdp.hover(await pointOf(tab, at));
        return page(tab);
      },
    }),
    browser_drag: tool({
      description: "Drag something on the page to somewhere else, like a slider's handle, or a card into another list. Say where to start with ref, or x and y, and where to let go with to_ref, or to_x and to_y.",
      inputSchema: z.object({
        ...target,
        to_ref: z.string().optional().describe("The ref of the element to let go over."),
        to_x: z.number().optional().describe("Instead of to_ref, the point in your last screenshot to let go at: how many pixels from its left edge. Give to_y too."),
        to_y: z.number().optional().describe(FROM_TOP),
      }),
      // The start's scrolled into view, the end's where it is then.
      execute: async ({ to_ref, to_x, to_y, tab: id, ...at }) => {
        const tab = await drawnTab(threadId, id);
        const from = await pointOf(tab, at);
        await tab.cdp.drag(from, await pointOf(tab, { ref: to_ref, x: to_x, y: to_y }, true));
        await settle(tab.view.webContents);
        return page(tab);
      },
    }),
    browser_scroll: tool({
      description:
        "Scroll the page. Give a ref to bring that element into view, or a direction to scroll that way. To scroll a list or a panel inside the page, also give a point over it as x and y. You get back how far the page is scrolled.",
      inputSchema: z.object({
        ...target,
        direction: z.enum(["up", "down", "left", "right"]).optional().describe("Which way to scroll (down by default)."),
        amount: z.number().int().min(1).max(30).optional().describe(`How far, in steps of ${WHEEL_PX} pixels (3 by default).`),
      }),
      execute: async ({ ref, x, y, direction = "down", amount = 3, tab: id }) => {
        // An element's scrolled to by the page itself; the wheel is the mouse's.
        const tab = ref === undefined ? await drawnTab(threadId, id) : agentTab(threadId, id);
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
        'Press keys on the page, wherever its focus is. Give one key ("Escape", "ArrowDown", "a"), a shortcut ("cmd+a", "shift+Tab"), or several in a row with spaces between them ("cmd+a Backspace"). To type words, use browser_type.',
      inputSchema: z.object({ keys: z.string().describe("The keys to press."), repeat: z.number().int().min(1).max(50).optional().describe("How many times to press them (once by default)."), tab }),
      execute: async ({ keys, repeat = 1, tab: id }) => {
        const tab = await drawnTab(threadId, id);
        await tab.cdp.press(keys, repeat);
        await settle(tab.view.webContents);
        return page(tab);
      },
    }),
    browser_type: tool({
      description: "Type into the page. With a ref, your text replaces what's in that field. Without one, it's typed wherever the page's focus is, for example after a click.",
      inputSchema: z.object({ ref: ref.optional(), text: z.string().describe("What to type."), submit: z.boolean().optional().describe("Set this to press Enter afterwards."), tab }),
      execute: async ({ ref, text, submit, tab: id }) => {
        const tab = submit ? await drawnTab(threadId, id) : agentTab(threadId, id);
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
        "Pick an option in a dropdown, or turn a checkbox, radio button or switch on or off. This is for a page's built-in dropdowns. If one doesn't work with it, click it open and click the option.",
      inputSchema: z.object({
        ref,
        value: z.union([z.string(), z.array(z.string()), z.boolean()]).describe("For a dropdown, the option's words or value, or a list of them if it takes more than one. For a checkbox, radio button or switch, true or false."),
        tab,
      }),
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
      description: "Wait for the page. Give text to wait until it appears, or gone to wait until it goes away. With neither, this just waits for the seconds you set.",
      inputSchema: z.object({
        text: z.string().optional().describe("Wait until this is on the page."),
        gone: z.string().optional().describe("Wait until this isn't on the page any more."),
        timeout: z.number().min(0).optional().describe(`The longest to wait for text or gone, in seconds (10 by default, ${MAX_WAIT_S} at most).`),
        seconds: z.number().min(0).optional().describe(`How long to wait if you give neither, in seconds (1 by default, ${MAX_WAIT_S} at most).`),
        tab,
      }),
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
      description: "Run JavaScript in the page, the way its console would. You can use await, and you get back the value of the last expression as JSON.",
      inputSchema: z.object({ code: z.string().describe("The JavaScript to run."), tab }),
      execute: async ({ code, tab: id }): Promise<unknown> => {
        const tab = agentTab(threadId, id);
        const value = await unkeyedRun(tab.cdp.evaluate(code));
        const json = JSON.stringify(value);
        return unkeyedIn({ tab: tab.id, value: json.length > OUTPUT_CHARS ? clip(json) : value });
      },
    }),
    browser_console: tool({
      description: `See the last ${MESSAGES_LISTED} messages in the page's console, including warnings and errors.`,
      inputSchema: z.object({ tab }),
      execute: async ({ tab }) => unkeyedIn({ messages: agentTab(threadId, tab).console.slice(-MESSAGES_LISTED) }),
    }),
    browser_network: tool({
      description:
        `See the network requests the page has made since it loaded: the latest ${REQUESTS_LISTED}, with each one's id, method, status, type, address and size. To read a response, call this again with that request's id.`,
      inputSchema: z.object({
        filter: z.string().optional().describe("Only requests with this in their address."),
        request: z.string().optional().describe("The id of the request whose response you want to read."),
        tab,
      }),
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
      description: `Give files to an upload field on the page, as if you'd picked them in its file chooser. ${ASKS}`,
      inputSchema: z.object({
        ref: z.string().describe("The ref of the upload field, or of its label or button."),
        files: z.array(z.string()).min(1).describe("The files' paths, from the worktree or in full."),
        tab,
      }),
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
