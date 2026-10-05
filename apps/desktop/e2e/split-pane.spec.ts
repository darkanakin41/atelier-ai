import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { launchWorkspaceWithSession } from "./flows";

test("splits a pane into two independent sessions", async ({ page }) => {
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/split-workspace" });
  await page.goto("/");

  await launchWorkspaceWithSession(page);
  const splitRight = page.getByRole("button", { name: "Split right" });
  await expect(splitRight).toHaveCount(1);

  await splitRight.click();

  // Two panes now exist side by side, each with its own header/controls.
  await expect(page.getByText("2 sessions", { exact: true })).toBeVisible();
  await expect(splitRight).toHaveCount(2);

  // Closing one leaves the other in place — proving they're independent
  // panes, not a single session rendered twice. A live session prompts for
  // confirmation before it's torn down.
  await page.getByRole("button", { name: "Close session" }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByText("1 session", { exact: true })).toBeVisible();
  await expect(splitRight).toHaveCount(1);
});
