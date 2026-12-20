const { settingsAction } = require("./settingsMenu");

/** The board and sidebar menus highlight a project in Settings. Opening its details takes a second click. */
async function followProjectLink(page, name) {
  const list = page.locator('.page.settings [data-section="share"][data-state="active"] .team-projects[data-current]');
  const link = list.getByRole("button", { name: `Open ${name} settings`, exact: true });
  // Its whole row lit (the user's call, Dec 20: "it should blink the whole row").
  await list.locator(".team-project-row[data-linked]").filter({ has: page.getByRole("button", { name: `Open ${name} settings`, exact: true }) }).waitFor({ timeout: 5000 });
  await link.click();
  const project = page.locator(".page.project-settings");
  await project.waitFor({ timeout: 5000 });
  return project;
}

/**
 * Ask for deletion with Delete… at the end of the project's own settings (the user's call, Dec 20: "it should be in that
 * project's settings and at the bottom"), opening them from Team's list if they aren't (its menu's Delete project… opens them
 * there, Delete project lit). Leave the confirmation open.
 */
async function askDeleteProject(page, name) {
  const project = page.locator(".page.project-settings");
  // Its menu's Delete project… opens them, just after Settings; from Team's list, they're opened here.
  const opened = await project.waitFor({ timeout: 3000 }).then(() => true, () => false);
  if (!opened) {
    await page.locator(".page.settings .team-projects[data-current]").getByRole("button", { name: `Open ${name} settings`, exact: true }).click();
    await project.waitFor({ timeout: 5000 });
  }
  await project.locator('[data-section="delete"]').getByRole("button", { name: "Delete…", exact: true }).click();
  await page.getByRole("alertdialog").waitFor();
}

/** Each saved variable has its own menu, including when local and shared copies have the same name. */
async function askRemoveKey(page, row) {
  await settingsAction(page, row, "Remove key");
  const dialog = page.getByRole("alertdialog");
  await dialog.waitFor();
  return dialog;
}

/** After Back, Escape, Close, or deleting the project, the global Settings page is still open. */
async function closeSettingsAfterProject(page) {
  await page.locator(".page.project-settings").waitFor({ state: "detached" });
  // Opened from a project's menu's Delete project…, its settings were alone: no Settings under them to close.
  const settings = page.locator(".page.settings");
  if (!(await settings.count())) return;
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "detached" });
}

module.exports = { followProjectLink, askDeleteProject, askRemoveKey, closeSettingsAfterProject };
