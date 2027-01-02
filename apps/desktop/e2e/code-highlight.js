// links.js checks a saved HTML reply in the app. Here, make the parser itself fail without breaking the app's installed languages.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

test("a failed language load or parse leaves the code intact and other blocks still get colors", async (t) => {
  const { runnerImport } = await import("vite");
  const { module: { load, colored } } = await runnerImport(path.resolve(__dirname, "../src/renderer/codeHighlight.ts"), { configFile: false });
  const { languages } = await import("@codemirror/language-data");
  const html = languages.find((language) => language.name === "HTML");
  t.mock.method(html, "load", async () => { throw new Error("Missing language"); }, { times: 1 });
  assert.equal(await load("html"), false);
  assert.equal(await load("html"), true);

  t.mock.method(html.support.language.parser, "parse", () => { throw new Error("Broken parser"); }, { times: 1 });
  const code = '<img src="assets/logo.png">';
  assert.deepEqual(colored("html", code), [code]);
  assert.deepEqual(colored("html", code), [code], "drawing it again reuses the plain block");
  assert.ok(colored("html", "<p>Next</p>").some((token) => token.props?.className));
});
