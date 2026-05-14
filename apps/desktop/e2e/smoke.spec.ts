import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

test("app renders without crashing", async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/");
  // The ATELIER wordmark is always visible in the sidebar
  await expect(page.getByRole("complementary").getByText("ATELIER")).toBeVisible({ timeout: 10000 });
  // The "Workspaces" section header
  await expect(page.getByText("Workspaces", { exact: true })).toBeVisible();
  // No JS error dialog / crash page
  await expect(page.locator("main")).toBeVisible();
});
