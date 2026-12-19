/** Settings rows share the same More button. Open the intended row before choosing its action from the portal. */
async function settingsAction(page, row, name) {
  await row.hover();
  await row.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

function removeProvider(page, name) {
  const row = page.locator(".settings-page .setting:has(.provider-how)").filter({ has: page.getByText(name, { exact: true }) });
  return settingsAction(page, row, "Remove provider");
}

module.exports = { settingsAction, removeProvider };
