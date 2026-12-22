import { test, expect } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { launchWorkspaceWithSession } from "./flows";

for (const key of ["Enter", "Escape"]) {
  test(`${key} in a confirm dialog never reaches the terminal behind it`, async ({ page }) => {
    await installTauriMock(page, { folderPath: "C:/atelier-e2e/confirm-focus" });
    await page.goto("/");
    await launchWorkspaceWithSession(page);

    const terminal = page.locator(".xterm-helper-textarea");
    await terminal.focus();
    await page.keyboard.type("x");
    await expect.poll(() => page.evaluate(() => window.__mockPty.writes)).toContain("x");
    await page.evaluate(() => { window.__mockPty.writes.length = 0; });

    await page.keyboard.press("Control+Shift+W");
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();

    await page.keyboard.press(key);
    await expect(dialog).not.toBeVisible();
    await expect(terminal).toBeFocused();
    expect(await page.evaluate(() => window.__mockPty.writes)).toEqual([]);
  });
}
