const { settingsAction } = require("./settingsMenu");

/**
 * The board and sidebar menus' Project settings open that project's own settings at once, alone, no Settings under them (the
 * user's call, Dec 31: "project settings, that should link you to the project settings"; Settings › Team, its row lit, till
 * then). Their page, once it's that project's.
 */
async function followProjectLink(page, name) {
  const project = page.locator(".page.project-settings");
  await project.waitFor({ timeout: 5000 });
  await project.locator(".project-settings-title", { hasText: name }).waitFor({ timeout: 5000 });
  if (await page.locator(".page.settings").count()) throw new Error(`${name}'s settings opened over Settings, not alone`);
  return project;
}

/**
 * Ask for deletion at the end of the project's own settings (the user's call, Dec 20: "it should be in that project's settings
 * and at the bottom"): its menu's Delete project… opens them there, its question already open; opened from Team's list, its
 * Delete…. Leave the confirmation open.
 */
async function askDeleteProject(page, name) {
  const project = page.locator(".page.project-settings");
  const asked = page.getByRole("alertdialog");
  // Its menu's Delete project… opens them with the question; from Team's list, they're opened here and it's asked for.
  const opened = await project.waitFor({ timeout: 3000 }).then(() => true, () => false);
  if (!opened) {
    await page.locator(".page.settings .team-projects[data-current]").getByRole("button", { name: `Open ${name} settings`, exact: true }).click();
    await project.waitFor({ timeout: 5000 });
  }
  if (!(await asked.waitFor({ timeout: 1500 }).then(() => true, () => false))) await project.locator('[data-section="delete"]').getByRole("button", { name: "Delete…", exact: true }).click();
  await asked.waitFor();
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
