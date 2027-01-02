// What's slow to read says so, the rest of its page there meanwhile (docs/design.md, Page loading): the PR tab's list, the
// Files tab's tree, a file opened (its tab at once, not once it's read), the CI tab and Settings' plugins, each its loader,
// fading out over what it waited for; and another team picked, a spinner in the switcher till it's shown.
// Driven through the built app, hidden, --mock-ai, on lib/world.js's world, signed in to a stand-in cloud, each read held till
// its loader's been seen.
// Usage: node e2e/page-loading.js
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");
const { fadesOver } = require("./lib/fades");
const { launch, registry, seed } = require("./lib/world");

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ME, ACME, SIDE] = [id(1), id(100), id(101)];
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got)}`}`);
  if (!ok) failures++;
}

async function run(app, page) {
  /** The app's answers to `method` held, till what's returned is called. */
  const hold = async (method) => {
    const held = await app.evaluateHandle(({ ipcMain }, method) => {
      const answer = ipcMain._invokeHandlers.get(method);
      const { promise, resolve } = Promise.withResolvers();
      ipcMain.removeHandler(method);
      ipcMain.handle(method, (...asked) => promise.then(() => answer(...asked)));
      return resolve;
    }, method);
    return () => held.evaluate((go) => go());
  };
  const waits = async (what, method, act, where, content) => {
    const answer = await hold(method);
    await act();
    const loader = await page.locator(`${where} .page-loading`).elementHandle({ timeout: 5000 }).catch(() => null);
    const seen = !!loader && (await page.waitForFunction((el) => getComputedStyle(el).opacity === "1", loader, { timeout: 5000 }).then(() => true, () => false));
    const fades = fadesOver(page, content);
    await answer();
    check(seen && (await fades), `${what}, slow to read, says so, then fades out over it`, { seen, fades: await fades });
  };
  const newTab = async (kind) => {
    if (!(await page.locator(".side-new-option").count())) await page.click('.side-tabs button[aria-label="New tab"]');
    await page.locator(".side-new-option", { hasText: kind }).click();
  };

  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  await page.locator('.kanban .task-row[data-title="Add the checkout flow"]').click();
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await waits("the PR tab's list", "listPullRequests", () => newTab("PR"), ".side", ".side .pr-list-item");
  await waits("the CI tab", "ciConfigs", () => newTab("CI"), ".side", ".side .ci-item");
  await waits("the Files tab's tree", "listFiles", () => newTab("Files"), ".file-tree-pane", ".side .file-node");
  await waits("a file opened, its tab there", "fileContents", () => page.locator(".file-node", { hasText: "package.json" }).click(), ".file-editor-pane:has(.file-tab)", ".side .cm-line");

  // The team before stays, whole, till the one picked can be shown.
  const team = () => page.locator(".team-switcher .label").textContent();
  const answer = await hold("switchTeam");
  await page.click(".team-switcher");
  await page.locator(".team-menu .menu-item", { hasText: "Side project" }).click();
  const spins = await page.locator(".team-switcher .spin").waitFor({ timeout: 5000 }).then(() => true, () => false);
  const meanwhile = await team();
  await answer();
  const shown = await page.waitForFunction(() => document.querySelector(".team-switcher .label").textContent === "Side project" && !document.querySelector(".team-switcher .spin"), null, { timeout: 10000 }).then(() => true, () => false);
  check(spins && meanwhile === "Acme" && shown, "another team picked, slow to read: a spinner in the switcher, the team before there till it's shown", { spins, meanwhile, now: await team() });

  // Plugins, a page of its own in Settings: its loader seen where it's shown.
  const openPlugins = async () => {
    await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
    await page.locator(".page.settings .settings-nav-item", { hasText: /^Plugins$/ }).click();
  };
  await waits("Settings' plugins", "pluginRegistry", openPlugins, ".plugins-part", ".plugins-part > .plugins-list");
}

(async () => {
  const plugins = await registry();
  const cloud = await fakeCloud({
    profiles: [{ id: ME, display_name: "Andrew", email: "me@example.com" }],
    orgs: [{ id: ACME, name: "Acme" }, { id: SIDE, name: "Side project" }],
    org_members: [{ org_id: ACME, user_id: ME, role: "owner" }, { org_id: SIDE, user_id: ME, role: "owner" }],
  });
  const world = seed("page-loading");
  cloud.signIn(world.DATA, ME);
  fs.writeFileSync(path.join(world.DATA, "team.json"), JSON.stringify({ current: ACME }));
  const { app, page, errors } = await launch(world, { registryUrl: plugins.url, extra: { VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" } });
  try {
    await run(app, page);
  } finally {
    check(errors.length === 0, "no errors in the console", errors);
    await app.close();
    cloud.close();
  }
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
