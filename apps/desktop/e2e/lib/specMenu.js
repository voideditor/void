const assert = require("node:assert/strict");

/** Open the task's context menu. Timing checks start the clock only once the action is ready to click. */
async function specMenuItem(page, name) {
  await page.getByRole("tab", { name: "Main agent", exact: true }).click({ button: "right" });
  const item = page.getByRole("menuitem", { name, exact: true });
  await item.waitFor({ timeout: 5000 });
  assert.deepEqual(await page.getByRole("menuitem").allTextContents(), [name]);
  return item;
}

async function pickSpecView(page, name) {
  await (await specMenuItem(page, name)).click();
  await page.getByRole("menu").waitFor({ state: "hidden" });
}

/** A Chat task or an agent has no action for changing a Spec task's presentation. */
async function checkNoSpecMenu(page, tab) {
  await tab.click({ button: "right" });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.getByRole("menuitem", { name: /^(View hidden chat|Back to spec view)$/ }).count(), 0);
  if (await page.getByRole("menu").count()) await page.keyboard.press("Escape");
}

module.exports = { specMenuItem, pickSpecView, checkNoSpecMenu };
