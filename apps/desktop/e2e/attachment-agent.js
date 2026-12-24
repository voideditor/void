// A real drop and a file-only send through the CLI prompt and the app's MCP server.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { LINKED_FILE, MAX_SNAPSHOT_BYTES } = require("../dist/shared/attachmentTypes");
const { folderless } = require("./lib/folderless");
const { savedChats } = require("./lib/saved");
const { openSession } = require("./lib/open");

test("a CLI agent reads the exact binary and PDF snapshots without inline media", async (t) => {
  const { app, page, data, errors } = await folderless(t);
  const agent = await app.evaluateHandle(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const seen = { files: [] };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Inspect files");
      seen.prompt = turn.prompt;
      for (const [, json] of String(turn.prompt).matchAll(/read_attachment: (\{[^\n]+\})/g)) {
        const { id } = JSON.parse(json);
        const params = { name: "read_attachment", arguments: { id } };
        const response = await fetch(turn.mcp.url, {
          method: "POST", headers: { authorization: "Bearer " + turn.mcp.token },
          body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params }),
        });
        const { result } = await response.json();
        seen.files.push(result.isError ? result : JSON.parse(result.content[0].text));
      }
      say("Finished reading");
    };
    return seen;
  });

  const files = [
    { filename: "archive.zip", mediaType: "application/zip", bytes: [0x50, 0x4b, 3, 4, 0, 0xff, 0x80] },
    { filename: "notes.pdf", mediaType: "application/pdf", bytes: [...Buffer.from("%PDF-1.4\n%%EOF")] },
  ];
  const composer = page.locator(".new-chat .composer");
  await composer.locator("textarea").focus();
  await composer.evaluate((box, files) => {
    const dataTransfer = new DataTransfer();
    for (const { filename, mediaType, bytes } of files) dataTransfer.items.add(new File([new Uint8Array(bytes)], filename, { type: mediaType }));
    box.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  }, files);
  await composer.locator(".file-card").nth(1).waitFor();
  assert.equal(await page.locator(".error-popup").count(), 0);
  await composer.getByRole("button", { name: "Send", exact: true }).click();
  await page.locator(".thread .reply").getByText("Finished reading").waitFor();
  const message = savedChats(data)[0].messages[0];
  assert.equal(message.text, "");
  assert.equal(message.parts.length, files.length);
  const { prompt, files: received } = await agent.jsonValue();
  assert.equal(typeof prompt, "string");
  assert.equal(received.length, files.length);
  for (const [i, { filename, mediaType, bytes }] of files.entries()) {
    const base64 = Buffer.from(bytes).toString("base64");
    assert.equal(message.parts[i].url, `data:${mediaType};base64,${base64}`);
    assert.ok(prompt.includes(filename) && !prompt.includes(base64));
    assert.deepEqual(received[i], { id: `${message.id}/${i}`, filename, mediaType, size: bytes.length, offset: 0, base64, next: null });
  }
  assert.deepEqual(errors, []);
});

test("after restart a folderless agent can read only the linked file, without a shell or approval", async (t) => {
  const first = await folderless(t);
  const filename = "Large scene.blend";
  const file = path.join(first.data, "..", filename);
  const sibling = path.join(path.dirname(file), "Other scene.blend");
  const offset = MAX_SNAPSHOT_BYTES + 137;
  const tail = Buffer.from([0, 0xff, 0x42, 0x80, 0]);
  for (const name of [file, sibling]) {
    fs.writeFileSync(name, "BLENDER");
    fs.truncateSync(name, offset);
    fs.appendFileSync(name, name === file ? tail : "private");
  }
  await assert.rejects(first.page.evaluate((name) => window.bridge.invoke("attachment:link", name, "test"), sibling), /Invalid method/);
  await first.app.evaluate(({ app }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    load("./cli-agents/codex").codex.run = async (_, turn) => turn.emit({ type: "text", delta: "File received" });
  });
  await first.page.evaluate(() => document.body.append(Object.assign(document.createElement("input"), { type: "file", id: "disk", hidden: true })));
  await first.page.setInputFiles("#disk", file);
  await first.page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(document.querySelector("#disk").files[0]);
    window.dispatchEvent(new DragEvent("drop", { dataTransfer, cancelable: true }));
  });
  await first.page.locator(".composer .file-card").waitFor();
  await first.page.locator(".new-chat textarea").press("Enter");
  await first.page.locator(".thread .reply").getByText("File received").waitFor();
  await first.page.waitForFunction(async () => !(await window.api.getState()).replying.length);
  const [chat] = savedChats(first.data);
  assert.equal(chat.autoApprove, false);
  assert.equal(chat.messages[0].parts[0].mediaType, LINKED_FILE);
  assert.ok(JSON.stringify(chat).length < 100_000);
  await first.app.close();

  const { app, page, errors } = await first.relaunch();
  const agent = await app.evaluateHandle(({ app }, { offset, sibling }) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const seen = {};
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const rpc = async (method, params) => {
        const response = await fetch(turn.mcp.url, {
          method: "POST", headers: { authorization: "Bearer " + turn.mcp.token },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        return (await response.json()).result;
      };
      const read = (args) => rpc("tools/call", { name: "read_attachment", arguments: args });
      seen.tools = (await rpc("tools/list", {})).tools.map((tool) => tool.name);
      seen.list = JSON.parse((await read({})).content[0].text);
      seen.denied = (await read({ id: sibling, offset })).isError;
      seen.chunk = await read({ id: seen.list[0].id, offset });
      turn.emit({ type: "text", delta: "Checked the tail" });
    };
    return seen;
  }, { offset, sibling });
  await openSession(page);
  const box = page.locator(".thread-composer textarea");
  await box.fill("Read the end of the linked file");
  await box.press("Enter");
  await page.locator(".thread .reply").getByText("Checked the tail").waitFor();
  const { tools, list, denied, chunk } = await agent.jsonValue();
  const info = { id: `${chat.messages[0].id}/0`, filename, linked: true };
  assert.ok(!tools.includes("bash") && !tools.includes("read_file"));
  assert.deepEqual(list, [info]);
  assert.equal(denied, true);
  assert.ok(!chunk.isError, chunk.content[0].text);
  assert.deepEqual(JSON.parse(chunk.content[0].text), { ...info, size: offset + tail.length, offset, base64: tail.toString("base64"), next: null });
  assert.deepEqual([...first.errors, ...errors], []);
});
