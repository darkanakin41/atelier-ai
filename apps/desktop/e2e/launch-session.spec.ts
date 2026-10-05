import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { launchWorkspaceWithSession } from "./flows";

test("launches a session in a new workspace", async ({ page }) => {
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/launch-workspace" });
  await page.goto("/");

  const openFolder = page.getByRole("button", { name: /open a folder/i });
  await expect(openFolder).toBeVisible();

  await launchWorkspaceWithSession(page);

  // The new workspace becomes active: its name shows in the breadcrumb and
  // the first-run launcher is replaced by the workspace's pane area.
  await expect(page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("button", { name: "launch-workspace" })).toBeVisible();
  await expect(openFolder).not.toBeVisible();

  await page.getByRole("button", { name: "New agent session", exact: true }).click();
  await expect(page.getByText("2 sessions", { exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: /^Pane #02/ })).toBeVisible();
});
