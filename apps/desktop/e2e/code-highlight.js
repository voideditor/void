// links.js checks a saved HTML reply in the app. Here, make the parser itself fail without breaking the app's installed languages.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { seed, launch } = require("./lib/world");

test("HTML preloads; a failed language load or parse leaves other blocks working", async (t) => {
  const { runnerImport } = await import("vite");
  const { languages } = await import("@codemirror/language-data");
  const html = languages.find((language) => language.name === "HTML");
  const preload = t.mock.method(html, "load");
  const { module: { load, colored } } = await runnerImport(path.resolve(__dirname, "../src/renderer/codeHighlight.ts"), { configFile: false });
  assert.ok(preload.mock.callCount(), "HTML starts loading before a block asks for it");
  await preload.mock.calls[0].result;

  const ruby = languages.find((language) => language.name === "Ruby");
  t.mock.method(ruby, "load", async () => { throw new Error("Missing language"); }, { times: 1 });
  assert.equal(await load("ruby"), false);
  assert.equal(await load("ruby"), true);

  t.mock.method(html.support.language.parser, "parse", () => { throw new Error("Broken parser"); }, { times: 1 });
  const code = '<img src="assets/logo.png">';
  assert.deepEqual(colored("html", code), [code]);
  assert.deepEqual(colored("html", code), [code], "drawing it again reuses the plain block");
  assert.ok(colored("html", "<p>Next</p>").some((token) => token.props?.className));
});

test("a saved block stays readable and copyable if the highlighter fails to import or returns too many tokens to spread", async (t) => {
  const world = seed("code-highlight");
  const file = path.join(world.DATA, "threads", `${world.ids.blog}.json`);
  const chat = JSON.parse(fs.readFileSync(file, "utf8"));
  const code = '<img src="assets/logo.png">';
  chat.messages.at(-1).parts = [{ type: "text", text: ["```html", code, "```"].join("\n") }];
  fs.writeFileSync(file, JSON.stringify(chat));

  // Only replace the chunk in this check's copy. Pad with empty tokens to hit the argument limit without 200,000 DOM nodes.
  const renderer = path.join(world.WORK, "renderer");
  fs.cpSync(path.join(__dirname, "../dist/renderer"), renderer, { recursive: true });
  const assets = path.join(renderer, "assets");
  const chunk = fs.readdirSync(assets).find((name) => /^codeHighlight-.*\.js$/.test(name));
  assert.ok(chunk, "built highlighter chunk");
  fs.writeFileSync(path.join(assets, chunk), `
    if (location.search === "?missing") {
      window.attempted = "missing";
      throw new Error("Unavailable highlighter");
    }
    export const load = async () => true;
    export function colored(language, text) {
      window.attempted = "many";
      return Array(200000).fill("").concat(text);
    }
  `);

  const { app, page, errors } = await launch(world);
  t.after(() => app.close());
  await page.addInitScript(() => {
    window.rejections = [];
    addEventListener("unhandledrejection", (event) => window.rejections.push(String(event.reason)));
    navigator.clipboard.writeText = async (text) => { window.copied = text; };
  });
  for (const mode of ["missing", "many"]) {
    await app.evaluate(({ BrowserWindow }, [index, search]) => BrowserWindow.getAllWindows()[0].loadFile(index, { search }), [path.join(renderer, "index.html"), mode]);
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("blog")') }).click();
    await page.locator('.kanban .task-row[data-title="Draft the launch post"]').click();
    const block = page.locator(".reply .code-block");
    await page.waitForFunction((mode) => window.attempted === mode, mode);
    await block.locator('button[aria-label="Copy"]').click();
    assert.equal(await page.evaluate(() => window.copied), code);
    assert.equal(await block.locator("pre code").textContent(), `${code}\n`);
    assert.equal(await block.locator("pre code span").count(), 0);
    assert.deepEqual(await page.evaluate(() => window.rejections), []);
    assert.deepEqual(errors, []);
  }
});
