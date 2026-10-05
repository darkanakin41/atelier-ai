import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

test("launches a session in a new workspace", async ({ page }) => {
  await installTauriMock(page, { folderPath: "C:\\atelier-e2e\\launch-workspace" });
  await page.goto("/");

  const launchButton = page.getByRole("button", { name: "LAUNCH", exact: true });
  await expect(launchButton).toBeVisible();

  await page.getByRole("button", { name: "Pick folder…" }).click();
  await expect(page.getByLabel("NAME")).toHaveValue("launch-workspace");

  await launchButton.click();

  // The new (empty) workspace becomes active: its name shows in the header and
  // the launcher screen is replaced by the workspace's pane area.
  await expect(page.locator("header").getByText("launch-workspace", { exact: true })).toBeVisible();
  await expect(launchButton).not.toBeVisible();
  await expect(page.getByText("No active sessions")).toBeVisible();

  // Launching a session starts an agent pane, "working" immediately.
  await page.getByRole("button", { name: "New agent session", exact: true }).click();
  await expect(page.getByText("1 session", { exact: true })).toBeVisible();
  await expect(page.getByText("working", { exact: true })).toBeVisible();
});
