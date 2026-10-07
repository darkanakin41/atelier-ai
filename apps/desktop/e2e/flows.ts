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
