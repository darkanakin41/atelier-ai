import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { firstRunOpenFolder } from "./flows";

test("app renders without crashing", async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/");
  // The ATELIER wordmark is always visible in the title bar
  await expect(page.locator("header").getByText("ATELIER", { exact: true })).toBeVisible({ timeout: 10000 });
  // The projects sidebar
  await expect(page.getByRole("complementary", { name: "Projects" })).toBeVisible();
  // The first-run launcher rendered instead of a crash page
  await expect(firstRunOpenFolder(page)).toBeVisible();
});
