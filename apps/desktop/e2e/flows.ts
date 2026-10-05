import { expect, type Page } from "@playwright/test";

/**
 * Picks the seeded folder, launches a new workbench, and starts an agent
 * session in it — the common setup shared by every flow that needs a running
 * pane to act on. Asserts the session is up ("1 session" / "working") before
 * returning control to the caller.
 */
export async function launchWorkspaceWithSession(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Pick folder…" }).click();
  await page.getByRole("button", { name: "LAUNCH", exact: true }).click();
  await page.getByRole("button", { name: "New agent session", exact: true }).click();
  await expect(page.getByText("1 session", { exact: true })).toBeVisible();
  await expect(page.getByText("working", { exact: true })).toBeVisible();
}
