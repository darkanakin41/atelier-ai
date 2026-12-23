import { expect, type Locator, type Page } from "@playwright/test";

/** The first-run launcher's "Open a folder…" button (outside the sidebar, which has its own entry points). */
export function firstRunOpenFolder(page: Page): Locator {
  return page.locator("button:not(aside *)", { hasText: /open a folder/i });
}

/**
 * Opens the seeded folder from the first-run launcher, which creates a
 * workspace and starts its first agent session — the common setup shared by
 * every flow that needs a running pane to act on. Asserts the session is up
 * before returning control to the caller.
 */
export async function launchWorkspaceWithSession(page: Page): Promise<void> {
  await firstRunOpenFolder(page).click();
  await expect(page.getByText("1 session", { exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: /^Pane #01/ })).toBeVisible();
}

/** Launches a further workspace from the sidebar; it becomes the active one. */
export async function launchAnotherWorkspace(page: Page): Promise<void> {
  const items = workspaceItems(page);
  const count = await items.count();
  await page.getByRole("navigation", { name: "Projects" }).getByRole("button", { name: "New workspace" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Launch", exact: true }).click();
  await expect(items).toHaveCount(count + 1);
}

function workspaceItems(page: Page): Locator {
  return page.getByRole("navigation", { name: "Projects" }).getByRole("listitem");
}

/** With two workspaces open, opens the one that is not active. */
export async function switchToOtherWorkspace(page: Page): Promise<void> {
  await workspaceItems(page).locator("button:not([aria-current])").first().click();
}

/** What Claude Code prints to ask for permission to run `command`. */
export function drawPrompt(command: string[]): string {
  const rows = [
    "─".repeat(40), " Bash command", "", ...command.map((row) => `   ${row}`), "",
    " Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, and don't ask again", "   3. No", "", " Esc to cancel · Tab to amend",
  ];
  return `\x1b[2J\x1b[H${rows.join("\r\n")}`;
}
