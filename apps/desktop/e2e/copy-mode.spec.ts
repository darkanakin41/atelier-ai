import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { launchWorkspaceWithSession } from "./flows";

const numberedLines = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}.\r\n`).join("");

async function openPane(page: Page, folder: string) {
  await installTauriMock(page, { folderPath: `C:/atelier-e2e/${folder}` });
  await page.goto("/");
  await launchWorkspaceWithSession(page);
  await page.waitForFunction(() => window.__mockPty.started);
  await page.locator(".xterm-helper-textarea").focus();
}

const enterCopyMode = async (page: Page) => {
  await page.keyboard.press("Control+Shift+Space");
  await expect(page.getByText(/COPY MODE/)).toBeVisible();
};

const typed = (page: Page) => page.evaluate(() => window.__mockPty.writes.join(""));

test("copy mode selects from the start of the history, and output meanwhile does not move the selection", async ({ page }) => {
  await openPane(page, "copy-history");
  await page.evaluate((text) => window.__mockPty.emit(text), numberedLines(1, 300));
  const slider = page.locator(".xterm-scrollable-element .scrollbar.vertical .slider");
  const scrolledTo = () => slider.evaluate((el) => parseFloat((el as HTMLElement).style.top) || 0);
  await expect.poll(scrolledTo).toBeGreaterThan(0);

  await enterCopyMode(page);
  await page.keyboard.press("g");
  await expect.poll(scrolledTo).toBe(0);
  await page.keyboard.press("v");
  await page.evaluate((text) => window.__mockPty.emit(text), numberedLines(301, 320));
  await page.waitForTimeout(200);
  await page.keyboard.press("j");
  await page.keyboard.press("$");
  await page.keyboard.press("y");
  await expect.poll(() => page.evaluate(() => window.__mockPty.copied)).toEqual(["line 1.\nline 2."]);

  await enterCopyMode(page);
  await page.keyboard.press("G");
  await expect.poll(scrolledTo).toBeGreaterThan(0);
});

test("copy mode stays on its line when a full history drops the oldest ones", async ({ page }) => {
  await openPane(page, "copy-full-history");
  await page.evaluate((text) => window.__mockPty.emit(text), numberedLines(1, 12_000));
  await expect(page.locator(".xterm-scrollable-element .scrollbar.vertical .slider")).toBeAttached();
  await page.waitForTimeout(1000);
  await enterCopyMode(page);
  await page.keyboard.press("k");
  await page.keyboard.press("v");
  await page.keyboard.press("$");
  await page.evaluate((text) => window.__mockPty.emit(text), numberedLines(12_001, 12_015));
  await page.waitForTimeout(300);
  await page.keyboard.press("h");
  await page.keyboard.press("y");
  await expect.poll(() => page.evaluate(() => window.__mockPty.copied)).toEqual(["line 12000."]);
});

test("copy mode copies what is left of a selection that a full history cuts", async ({ page }) => {
  await openPane(page, "copy-cut-selection");
  await page.evaluate((text) => window.__mockPty.emit(text), numberedLines(1, 12_000));
  await page.waitForTimeout(1000);
  await enterCopyMode(page);
  for (const key of ["g", "v", "j", "j", "j", "j", "j", "$"]) await page.keyboard.press(key);
  await page.evaluate((text) => window.__mockPty.emit(text), numberedLines(12_001, 12_003));
  await page.waitForTimeout(300);
  await page.keyboard.press("y");
  await expect.poll(() => page.evaluate(() => window.__mockPty.copied.length)).toBe(1);
  const lines = (await page.evaluate(() => window.__mockPty.copied[0])).split("\n");
  expect(lines).toHaveLength(3);
});

test("copy mode stays in place when the program redraws its screen", async ({ page }) => {
  await openPane(page, "copy-redraw");
  await page.evaluate((text) => window.__mockPty.emit(text), numberedLines(1, 300));
  await page.waitForTimeout(300);
  await enterCopyMode(page);
  await page.keyboard.press("k");
  await page.keyboard.press("v");
  await page.evaluate((text) => window.__mockPty.emit(text), `\x1b[H\x1b[J${"redrawn\r\n".repeat(80)}`);
  await page.waitForTimeout(300);
  await page.keyboard.press("k");
  await page.keyboard.press("y");
  await expect.poll(() => page.evaluate(() => window.__mockPty.copied.length)).toBe(1);
  const copied = await page.evaluate(() => window.__mockPty.copied[0]);
  expect(copied.split("\n")).toHaveLength(2);
  expect(copied).not.toContain("line 1.");
});

test("text composed with an input method stays out of the program in copy mode", async ({ page }) => {
  await openPane(page, "copy-composed");
  const input = await page.context().newCDPSession(page);
  const compose = async (text: string) => {
    await input.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    await input.send("Input.insertText", { text });
    await page.waitForTimeout(100);
  };

  await compose("日本");
  await expect.poll(() => typed(page)).toContain("日本");

  await enterCopyMode(page);
  await compose("漢字");
  await input.send("Input.insertText", { text: "é" });
  await page.waitForTimeout(100);
  await page.keyboard.press("Escape");
  await expect(page.getByText(/COPY MODE/)).not.toBeVisible();
  await compose("中文");
  await expect.poll(() => typed(page)).toContain("中文");
  expect(await typed(page)).not.toMatch(/漢|é/);
});
