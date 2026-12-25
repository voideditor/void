// A browser tab out of sight and unused a while has its page let go (main/browser.ts IDLE_MS, 1.5 s here), as a browser
// discards a tab long in the background: its process's memory freed, its address and title kept (its tab beside the chat as
// it was; browser_tabs lists it). Shown again, its page loads there again, its name and address not blinking meanwhile; an
// agent's tool on it brings it back too.
// Driven through the built app, hidden, with --mock-ai.
// Usage: node e2e/browser-idle.js
const { _electron: electron } = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "browser-idle");
const DATA = path.join(WORK, "data");
const HOME = path.join(WORK, "home");
const IDLE_MS = 1500;

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, timeout = 15000) {
  const end = Date.now() + timeout;
  for (;;) {
    const got = await fn();
    if (got) return got;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), path.join(DATA, "previews"), HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "chat", autoApprove: true }));
const CHAT = "00000000-0000-4000-8000-000000000001";
const at = Date.now() - 60_000;
fs.writeFileSync(path.join(DATA, "threads", `${CHAT}.json`), JSON.stringify({ id: CHAT, projectId: null, worktreePath: null, worktreeLabel: "", title: "Pages", mode: "chat", createdAt: at, updatedAt: at, readAt: at, messages: [] }));
const previews = ["First page", "Second page"].map((title, i) => {
  const id = `11111111-0000-4000-8000-00000000000${i}`;
  const file = path.join(DATA, "previews", `${id}.html`);
  fs.writeFileSync(file, `<!doctype html><title>${title}</title><h1>${title} heading</h1>`);
  return { id, threadId: CHAT, title, file, createdAt: at };
});
fs.writeFileSync(path.join(DATA, "previews.json"), JSON.stringify(previews));
const saved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${CHAT}.json`), "utf8"));

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...process.env, HOME, VOID_DATA_DIR: DATA, VOID_BROWSER_IDLE_MS: String(IDLE_MS) }, timeout: 30000 });
  const page = await app.firstWindow();
  const errors = [];
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && errors.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.waitForSelector(".sidebar .row");
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("No project")') }).click();
  await page.locator('.kanban .task-row[data-title="Pages"]').click();
  await page.locator(".thread-composer [role=textbox]").waitFor();

  /** The browser tabs' pages there now: each one's address. */
  const pages = () =>
    app.evaluate(({ webContents, session }) => {
      const browser = session.fromPartition("persist:browser");
      return webContents.getAllWebContents().filter((wc) => wc.session === browser && !wc.isDestroyed()).map((wc) => wc.getURL());
    });
  const shownAddress = () => page.locator(".side .browser-view .browser-address").inputValue().catch(() => "");
  const open = (preview) => page.evaluate(([id, chat]) => window.api.previewOpen(id, chat), [preview.id, CHAT]);

  // ---- both opened beside the chat, the second in front: the first out of sight
  const first = await open(previews[0]);
  await until(async () => (await shownAddress()) === first.url, "the first page beside the chat");
  const second = await open(previews[1]);
  await until(async () => (await shownAddress()) === second.url, "the second page in front");
  check((await pages()).length === 2, "each preview's page open", await pages());

  // ---- out of sight IDLE_MS: the first's page let go, the one shown kept
  await until(async () => (await pages()).length === 1, "the page out of sight let go", IDLE_MS * 4 + 5000);
  check(JSON.stringify(await pages()) === JSON.stringify([second.url]), "out of sight and unused, its page let go; the one shown kept", await pages());
  const tabs = await page.locator(".side .side-tab").allInnerTexts();
  check(tabs.some((t) => t.includes("First page")), "its tab beside the chat as it was, by its page's title", tabs);

  // ---- shown again: its page loads there again, its tab's name and address as they were all the while
  await page.evaluate(() => {
    window.said = new Set();
    (function look() {
      window.said.add(`${document.querySelector(".side .side-tab.selected").textContent} ${document.querySelector(".side .browser-address").value}`);
      requestAnimationFrame(look);
    })();
  });
  await page.locator(".side .side-tab", { hasText: "First page" }).locator(".side-tab-main").click();
  await until(async () => (await shownAddress()) === first.url && (await pages()).includes(first.url), "its page again");
  const title = await until(() => app.evaluate(({ webContents }, url) => webContents.getAllWebContents().find((wc) => wc.getURL() === url && !wc.isLoading())?.getTitle(), first.url), "its page loaded");
  check(title === "First page", "shown again, its page loads where it was", title);
  const said = await page.evaluate(() => [...window.said]);
  check(JSON.stringify(said) === JSON.stringify([`Second page ${second.url}`, `First page ${first.url}`]), "its tab's name and address stay as they were while it loads", said);

  // ---- the second, now out of sight, let go; an agent's tool on it brings it back
  await until(async () => !(await pages()).includes(second.url), "the second page let go", IDLE_MS * 4 + 5000);
  const ask = async (text) => {
    const before = saved().messages.length;
    await page.fill(".thread-composer [role=textbox]", text);
    await page.press(".thread-composer [role=textbox]", "Enter");
    return until(() => {
      const messages = saved().messages;
      return messages.length >= before + 2 && messages.at(-1).role === "assistant" && messages.at(-1);
    }, `the reply to ${text}`, 30000);
  };
  const outputOf = (reply, name) => reply.parts.findLast((p) => p.type === `tool-${name}`)?.output;
  const listed = outputOf(await ask("/tool browser_tabs {}"), "browser_tabs")?.tabs ?? [];
  const dropped = listed.find((t) => t.url === second.url);
  check(!!dropped && dropped.title === "Second page", "browser_tabs lists a tab let go, by its address and title", listed);
  const snapshot = outputOf(await ask(`/tool browser_snapshot ${JSON.stringify({ tab: dropped?.tab })}`), "browser_snapshot");
  check(JSON.stringify(snapshot ?? "").includes("Second page heading"), "an agent's tool on it brings its page back, and reads it", snapshot);

  await app.close();
  check(errors.length === 0, "no errors or warnings", errors);
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
