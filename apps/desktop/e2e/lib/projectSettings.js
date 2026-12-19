const { settingsAction } = require("./settingsMenu");

/** The board and sidebar menus highlight a project in Settings. Opening its details takes a second click. */
async function followProjectLink(page, name) {
  const list = page.locator('.page.settings [data-section="share"][data-state="active"] .team-projects[data-current]');
  const link = list.getByRole("button", { name: `Open ${name} settings`, exact: true });
  await link.and(page.locator("[data-project-id][data-linked]")).waitFor({ timeout: 5000 });
  await link.click();
  const project = page.locator(".page.project-settings");
  await project.waitFor({ timeout: 5000 });
  return project;
}

/** Ask for deletion through the project's own menu in Team. Leave the confirmation open. */
async function askDeleteProject(page, name) {
  const row = page.locator(".page.settings .team-projects[data-current] .team-project-row").filter({ has: page.getByRole("button", { name: `Open ${name} settings`, exact: true }) });
  await settingsAction(page, row, "Delete project");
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
  const settings = page.locator(".page.settings");
  await settings.waitFor();
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "detached" });
}

module.exports = { followProjectLink, askDeleteProject, askRemoveKey, closeSettingsAfterProject };
