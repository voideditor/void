// A board row's status is its own button, out of its ⋯ menu (the user's call, Dec 19: "remove the status from the dropdown
// menu, add it so you can click it (on the project board only)"): the row pointed at, its button, then its picker (Linear's
// keys 0-4 work there too). Its priority stays in its menu (the user's call, Dec 19: "priority should definitely live in
// the menu not be a button").

/** Opens a board row's Status picker (Backlog, Todo, In progress, Done, Canceled). */
async function openStatus(page, row) {
  await row.hover();
  await row.locator(".task-status").click();
  await page.locator(".menu .menu-item", { hasText: "Canceled" }).waitFor();
}

/** Moves a board row to `name` (Backlog, Todo, In progress, Done or Canceled) by its status button. */
async function pickStatus(page, row, name) {
  await openStatus(page, row);
  await page.locator(".menu .menu-item", { hasText: name }).last().click();
  await page.locator(".menu").first().waitFor({ state: "detached" });
}

/** Opens a board row's Priority submenu, from its right-click menu (priority lives in the menu: the user's call, Dec 19). */
async function openPriority(page, row) {
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Priority" }).hover();
  await page.locator(".menu .menu-item", { hasText: "Urgent" }).waitFor();
}

/** Gives a board row the priority `name` (No priority, Urgent, High, Medium or Low) from its menu's Priority. */
async function pickPriority(page, row, name) {
  await openPriority(page, row);
  // Into the submenu as a hand goes (a jump straight there closes it, as Radix reads it).
  const item = page.locator(".menu .menu-item", { hasText: name }).last();
  const at = await item.boundingBox();
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 12 });
  await item.click();
  await page.locator(".menu").first().waitFor({ state: "detached" });
}

module.exports = { openStatus, pickStatus, openPriority, pickPriority };
