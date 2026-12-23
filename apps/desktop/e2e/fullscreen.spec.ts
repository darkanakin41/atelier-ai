import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { launchWorkspaceWithSession } from "./flows";

test("a pane keeps its terminal size while another one is fullscreen", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/fullscreen" });
  await page.goto("/");
  await launchWorkspaceWithSession(page);
  await page.keyboard.press("Control+Shift+S");
  await expect(page.locator(".xterm")).toHaveCount(2);
  await page.waitForTimeout(300);
  const splitSizes = await page.evaluate(() => ({ ...window.__mockPty.sizes }));

  await page.keyboard.press("Control+Shift+M");
  await expect(page.locator(".xterm").first()).not.toBeVisible();
  await page.waitForTimeout(300);
  const sizes = await page.evaluate(() => window.__mockPty.sizes);
  const [hidden, fullscreen] = Object.keys(splitSizes);
  expect(sizes[hidden]).toEqual(splitSizes[hidden]);
  expect(sizes[fullscreen].cols).toBeGreaterThan(splitSizes[fullscreen].cols);
});
