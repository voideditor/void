/** The board and sidebar menus highlight a project in Settings. Opening its details takes a second click. */
async function followProjectLink(page, name) {
  const list = page.locator('.page.settings [data-section="project-settings"][data-state="active"]');
  const link = list.getByRole("button", { name, exact: true });
  await link.and(page.locator("[data-project-id][data-linked]")).waitFor({ timeout: 5000 });
  await link.click();
  const project = page.locator(".page.project-settings");
  await project.waitFor({ timeout: 5000 });
  return project;
}

/** After Back, Escape, Close, or removing the project, the global Settings page is still open. */
async function closeSettingsAfterProject(page) {
  await page.locator(".page.project-settings").waitFor({ state: "detached" });
  const settings = page.locator(".page.settings");
  await settings.waitFor();
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "detached" });
}

module.exports = { followProjectLink, closeSettingsAfterProject };
