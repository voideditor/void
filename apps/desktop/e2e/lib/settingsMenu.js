/**
 * A Settings row's action: its button beside what it's for, by its name (the user's call, Dec 20: "dont do ... just put the
 * delete right there"; a list's row's has the row's name after it, Delete Fix the bug); else, where one's left, from its More.
 */
async function settingsAction(page, row, name) {
  await row.hover();
  for (const exact of [true, false]) {
    const direct = row.getByRole("button", { name, exact });
    if (await direct.count()) return direct.first().click();
  }
  await row.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

function removeProvider(page, name) {
  const row = page.locator(".settings-page .setting:has(.provider-how)").filter({ has: page.getByText(name, { exact: true }) });
  return settingsAction(page, row, "Remove provider");
}

module.exports = { settingsAction, removeProvider };
