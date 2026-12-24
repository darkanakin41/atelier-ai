import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { drawPrompt, launchAnotherWorkspace, launchWorkspaceWithSession, switchToOtherWorkspace } from "./flows";

const scrollTop = (page: Page) =>
  page.locator("[data-first] .xterm-scrollable-element .scrollbar.vertical .slider").evaluate((slider) => (slider as HTMLElement).style.top);

async function openFirstWorkspace(page: Page) {
  await page.setViewportSize({ width: 1400, height: 900 });
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/switch" });
  await page.goto("/");
  await launchWorkspaceWithSession(page);
  await page.waitForFunction(() => window.__mockPty.started);
  await page.evaluate(() => {
    document.querySelector(".xterm")!.parentElement!.setAttribute("data-first", "");
    (window as unknown as { emitFirst: (text: string) => void }).emitFirst = window.__mockPty.emit;
  });
}

const emitFirst = (page: Page, text: string) =>
  page.evaluate((t) => (window as unknown as { emitFirst: (text: string) => void }).emitFirst(t), text);

test("a recent workspace keeps its terminal and scroll position", async ({ page }) => {
  await openFirstWorkspace(page);
  await emitFirst(page, Array.from({ length: 400 }, (_, i) => `line ${i}`).join("\r\n"));
  const terminal = page.locator("[data-first]");
  await terminal.hover();
  await page.mouse.wheel(0, -2000);
  await expect.poll(() => scrollTop(page)).not.toBe("");
  await page.waitForTimeout(300);
  const before = await scrollTop(page);

  await launchAnotherWorkspace(page);
  await expect(terminal).not.toBeVisible();
  await switchToOtherWorkspace(page);
  await expect(terminal).toBeVisible();
  expect(await scrollTop(page)).toBe(before);
});

test("the queue shows and answers a prompt of a workspace that is out of view", async ({ page }) => {
  await openFirstWorkspace(page);
  await launchAnotherWorkspace(page);
  await emitFirst(page, drawPrompt(["./migrate --env=prod"]));
  await expect(page.getByRole("button", { name: /needs you|1 session needs/i }).first()).toBeVisible();
  await page.keyboard.press("Control+Shift+A");
  await expect(page.getByRole("region", { name: "Selected session" }).locator("pre")).toHaveText("./migrate --env=prod");

  await page.waitForTimeout(600);
  await page.keyboard.press("a");
  await expect(page.getByRole("group", { name: "Confirm approval" })).toBeVisible();
  await page.keyboard.press("a");
  await expect.poll(() => page.evaluate(() => window.__mockPty.writes.filter((data) => /^\d\r$/.test(data)))).toEqual(["1\r"]);
});

test("a pane opened from a page, or shown again when the page closes, takes the keyboard", async ({ page }) => {
  await openFirstWorkspace(page);
  await launchAnotherWorkspace(page);
  await emitFirst(page, drawPrompt(["./migrate --env=prod"]));
  const queue = page.getByRole("region", { name: "Selected session" });
  await page.keyboard.press("Control+Shift+A");
  await expect(queue).toBeVisible();
  await page.waitForTimeout(600);
  await page.keyboard.press("Enter");
  await expect(queue).toHaveCount(0);
  const input = page.locator("[data-first] textarea");
  await expect(input).toBeFocused();

  await page.keyboard.press("Control+Shift+A");
  await expect(queue).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(input).toBeFocused();

  await page.getByRole("button", { name: "Home", exact: true }).click();
  await page.getByRole("main").getByRole("row").filter({ hasText: "Needs you" }).first().click();
  await expect(input).toBeFocused();
  expect(await page.evaluate(() => window.__mockPty.writes.filter((data) => data === "\r" || data === "\x1b"))).toEqual([]);
});

test("the key that opens the queue from Home does nothing in the queue", async ({ page }) => {
  await openFirstWorkspace(page);
  await emitFirst(page, drawPrompt(["./migrate --env=prod"]));
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await page.getByRole("main").getByRole("row").filter({ hasText: "Needs you" }).first().focus();
  await page.keyboard.press("a");
  await expect(page.getByRole("region", { name: "Selected session" }).locator("pre")).toHaveText("./migrate --env=prod");
  await page.waitForTimeout(300);
  await expect(page.getByRole("group", { name: "Confirm approval" })).toHaveCount(0);
});

test("only the workspace that was active longest ago stops receiving output", async ({ page }) => {
  await openFirstWorkspace(page);
  const detached = () => page.evaluate(() => window.__mockPty.detached.length);
  await launchAnotherWorkspace(page);
  await launchAnotherWorkspace(page);
  expect(await detached()).toBe(0);
  await launchAnotherWorkspace(page);
  await expect.poll(detached).toBe(1);
  await expect(page.locator("[data-first]")).toHaveCount(0);
});

test("a key pressed after a keyboard switch does not reach the agent that was left", async ({ page }) => {
  await openFirstWorkspace(page);
  const firstId = await page.evaluate(() => window.__mockPty.startedIds[0]);
  await launchAnotherWorkspace(page);
  await switchToOtherWorkspace(page);
  await emitFirst(page, drawPrompt(["./migrate"]));
  await page.locator("[data-first] textarea").focus();

  await page.keyboard.press("Control+Tab");
  await expect(page.locator("[data-first]")).not.toBeVisible();
  await page.keyboard.press("1");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  expect(await page.evaluate((id) => window.__mockPty.writesTo[id] ?? [], firstId)).toEqual([]);
});

test("a question about a pane closes when its workspace is left", async ({ page }) => {
  await openFirstWorkspace(page);
  await launchAnotherWorkspace(page);
  await switchToOtherWorkspace(page);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Reset session" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();

  await page.keyboard.press("Control+Tab");
  await expect(page.locator("[data-first]")).not.toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("a detached workspace replays its output on return without touching the clipboard", async ({ page }) => {
  await openFirstWorkspace(page);
  const firstId = await page.evaluate(() => window.__mockPty.startedIds[0]);
  for (let i = 0; i < 3; i++) await launchAnotherWorkspace(page);
  await expect.poll(() => page.evaluate(() => window.__mockPty.startedIds.length)).toBe(4);
  await expect(page.locator("[data-first]")).toHaveCount(0);

  const copyRequest = (text: string) => `\x1b]52;c;${btoa(text)}\x07`;
  await page.evaluate((text) => { window.__mockPty.recorded = text; }, copyRequest("recorded"));
  await page.keyboard.press("Control+1");
  await expect.poll(() => page.evaluate(() => window.__mockPty.startedIds.slice(-1)[0])).toBe(firstId);
  await page.evaluate((text) => window.__mockPty.emit(text), copyRequest("live"));
  await expect.poll(() => page.evaluate(() => window.__mockPty.copied)).toEqual(["live"]);
});
