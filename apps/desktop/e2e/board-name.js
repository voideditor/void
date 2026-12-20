const assert = require("node:assert/strict");
const { test } = require("node:test");
const { folderless } = require("./lib/folderless");

test("the expanded board's entire Name row focuses its field without moving the description", async (t) => {
  const { page, errors } = await folderless(t);
  const board = page.locator(".new-chat");
  const box = board.locator(".composer-box");
  const message = box.locator("textarea");
  const name = box.getByRole("textbox", { name: "Name", exact: true });
  const focused = (field) => field.evaluate((el) => el === document.activeElement);
  const appearance = () => box.locator(".composer-head").evaluate((el) => {
    const style = getComputedStyle(el);
    return [style.backgroundColor, style.boxShadow];
  });
  await message.fill("Write the release notes");
  await board.getByRole("button", { name: "Expand", exact: true }).click();
  await name.waitFor();
  await box.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  assert.ok(await focused(message));
  const frame = await box.boundingBox();
  const row = await name.boundingBox();
  const body = await message.boundingBox();
  const idle = await appearance();
  assert.deepEqual(idle, ["rgba(0, 0, 0, 0)", "none"]);
  assert.ok(row.height >= 32);
  assert.equal(row.x, body.x);
  assert.equal(row.width, body.width);
  for (const [x, y] of [
    [row.x + 10, frame.y + 2],
    [frame.x + 3, row.y + row.height / 2],
    [frame.x + frame.width - 3, row.y + row.height / 2],
    [row.x + 20, row.y + row.height + 3],
    [row.x + row.width / 2, body.y - 2],
  ]) {
    await page.mouse.click(x, y);
    assert.ok(await focused(name), `Name should own the click at ${x}, ${y}`);
    assert.equal(await name.evaluate((el) => getComputedStyle(el).outlineWidth), "0px");
    assert.deepEqual(await appearance(), idle);
    assert.deepEqual(await message.boundingBox(), body);
    await page.mouse.click(frame.x + 3, body.y + 4);
    assert.ok(await focused(message));
    assert.deepEqual(await appearance(), idle);
  }
  await name.fill("Release notes");
  await page.keyboard.press("Tab");
  assert.ok(await focused(box.locator(".composer-add")));
  await page.keyboard.press("Tab");
  assert.ok(await focused(message));
  assert.equal(await message.inputValue(), "Write the release notes");
  assert.equal(await name.inputValue(), "Release notes");
  assert.deepEqual(errors, []);
});
