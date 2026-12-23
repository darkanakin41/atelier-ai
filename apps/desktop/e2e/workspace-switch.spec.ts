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
