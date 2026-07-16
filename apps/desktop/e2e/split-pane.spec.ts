import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { launchWorkspaceWithSession } from "./flows";

test("splits a pane into two independent sessions", async ({ page }) => {
  await installTauriMock(page, { folderPath: "C:\\atelier-e2e\\split-workspace" });
  await page.goto("/");

  await launchWorkspaceWithSession(page);
  await expect(page.getByTitle("Split right")).toHaveCount(1);

  await page.getByTitle("Split right").click();

  // Two panes now exist side by side, each with its own header/controls.
  await expect(page.getByText("2 sessions", { exact: true })).toBeVisible();
  await expect(page.getByTitle("Split right")).toHaveCount(2);
  await expect(page.getByText("working", { exact: true })).toHaveCount(2);

  // Closing one leaves the other running — proving they're independent panes,
  // not a single session rendered twice. A "working" session prompts for
  // confirmation before it's torn down.
  await page.getByTitle("Close session").first().click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByText("1 session", { exact: true })).toBeVisible();
  await expect(page.getByTitle("Split right")).toHaveCount(1);
});
