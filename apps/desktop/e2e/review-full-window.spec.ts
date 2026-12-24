import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { launchWorkspaceWithSession } from "./flows";

test("a review over the panes leaves the terminal its size and output, and Escape never reaches it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/review" });
  await page.goto("/");
  await launchWorkspaceWithSession(page);
  await page.waitForFunction(() => window.__mockPty.started);
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => ({ sizes: { ...window.__mockPty.sizes }, writes: [...window.__mockPty.writes] }));

  await page.keyboard.press("Control+Shift+D");
  const back = page.getByRole("button", { name: "Back to panes" });
  await expect(back).toBeVisible();
  const panel = await page.getByRole("complementary", { name: "Workspace tools" }).boundingBox();
  expect(panel!.width).toBeGreaterThan(1300);

  await page.evaluate(() => window.__mockPty.emit("printed while covered\r\n".repeat(200)));
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__mockPty.sizes)).toEqual(before.sizes);

  await page.keyboard.press("Escape");
  await expect(back).not.toBeVisible();
  await page.keyboard.press("Escape");
  const slider = page.locator(".xterm-scrollable-element .scrollbar.vertical .slider");
  await expect.poll(() => slider.evaluate((el) => parseFloat((el as HTMLElement).style.top) || 0)).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => ({ sizes: window.__mockPty.sizes, writes: window.__mockPty.writes }));
  expect(after).toEqual(before);
});
