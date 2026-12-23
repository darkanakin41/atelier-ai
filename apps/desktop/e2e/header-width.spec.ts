import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

test("the header settles on one layout at every width near the breakpoint", async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/");
  await expect(page.locator("header")).toBeVisible();
  for (const width of [1190, 1200, 1216, 1231, 1240]) {
    await page.setViewportSize({ width, height: 800 });
    const heights = await page.locator("header").evaluate(async (header) => {
      const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      for (let i = 0; i < 5; i++) await nextFrame();
      const seen = new Set<number>();
      for (let i = 0; i < 10; i++) {
        await nextFrame();
        seen.add(header.getBoundingClientRect().height);
      }
      return [...seen];
    });
    expect(heights, `at ${width}px`).toHaveLength(1);
  }
});
