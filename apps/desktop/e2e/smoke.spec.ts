import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

test("app renders without crashing", async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/");
  // The ATELIER wordmark is always visible in the title bar
  await expect(page.locator("header").getByText("ATELIER", { exact: true })).toBeVisible({ timeout: 10000 });
  // The workspaces sidebar
  await expect(page.getByRole("complementary", { name: "Workspaces" })).toBeVisible();
  // The first-run launcher rendered instead of a crash page
  await expect(page.getByRole("button", { name: /open a folder/i })).toBeVisible();
});
