import { test, expect, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { launchWorkspaceWithSession } from "./flows";

const STARTED_SESSION = {
  kind: "fresh",
  version: "1",
  stats: {
    startedAt: "2026-01-01T10:00:00Z", lastPromptAt: "2026-01-01T10:00:00Z", lastTurnDurationMs: 1000,
    lastTurnEndedAt: "2026-01-01T10:00:01Z", latestModel: null, latestContextTokens: null, days: [],
  },
};

const panes = (page: Page) => page.getByRole("group", { name: /^Pane / });
const closedToast = (page: Page, label: string) => page.getByRole("listitem").filter({ hasText: `Closed ${label}` });
const commandLines = (page: Page) =>
  page.evaluate(() => window.__mockPty.startedIds.map((id) => window.__mockPty.startedWith[id]));

async function start(page: Page, replies: Record<string, unknown> = {}) {
  await installTauriMock(page, { folderPath: "C:/atelier-e2e/reopen", replies });
  await page.goto("/");
  await launchWorkspaceWithSession(page);
  await page.locator(".xterm-helper-textarea").focus();
}

async function closeFocusedPane(page: Page) {
  const count = await panes(page).count();
  await page.keyboard.press("Control+Shift+W");
  // A pane asks first only while its agent or shell is starting up or at work.
  const confirm = page.getByRole("alertdialog").getByRole("button", { name: "Close" });
  await expect(async () => {
    if (await confirm.isVisible()) await confirm.click({ timeout: 1000 });
    expect(await panes(page).count()).toBe(count - 1);
  }).toPass();
}

async function addTerminal(page: Page) {
  await page.keyboard.press("Control+Shift+S");
  await expect(panes(page)).toHaveCount(2);
  await panes(page).nth(1).locator(".xterm-helper-textarea").focus();
}

async function openPalette(page: Page) {
  await page.keyboard.press("Control+Shift+P");
  await expect(page.getByRole("dialog")).toBeVisible();
}

test("the command palette reopens a pane and gives it the focus", async ({ page }) => {
  await start(page);
  await addTerminal(page);
  await closeFocusedPane(page);
  await openPalette(page);
  await page.keyboard.type(">reopen shell");
  await expect(page.getByRole("option", { name: /Reopen SHELL.*closed/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(panes(page)).toHaveCount(2);
  await expect(panes(page).nth(1).locator(".xterm-helper-textarea")).toBeFocused();
});

test("Reopen in the toast resumes the closed agent in its place, with the focus", async ({ page }) => {
  await start(page, { read_local_session_stats: STARTED_SESSION });
  await addTerminal(page);
  await panes(page).nth(0).locator(".xterm-screen").click();
  await closeFocusedPane(page);

  await expect(panes(page)).toHaveCount(1);
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
  const toast = closedToast(page, "#01");
  await expect(toast).toContainText("Its conversation is kept.");
  expect(await page.evaluate(() => window.__mockPty.clearedScrollbacks)).toEqual([]);

  await toast.getByRole("button", { name: /^Reopen/ }).click();
  await expect(panes(page)).toHaveCount(2);
  await expect(panes(page).nth(0).locator(".xterm-helper-textarea")).toBeFocused();
  await expect(toast).toHaveCount(0);

  const claudeArgs = async () => (await commandLines(page)).flatMap((line) => line.match(/claude (--.*)$/)?.[1] ?? []);
  await expect.poll(async () => (await claudeArgs()).length).toBe(2);
  const [first, second] = await claudeArgs();
  expect(first).toMatch(/^--session-id [0-9a-f-]{36}$/);
  expect(second).toBe(first.replace("--session-id", "--resume"));
});

test("Ctrl+Shift+Z reopens the closed panes one by one, from inside a terminal too", async ({ page }) => {
  await start(page);
  await addTerminal(page);
  await closeFocusedPane(page);
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
  await closeFocusedPane(page);
  await expect(panes(page)).toHaveCount(0);
  await expect(closedToast(page, "SHELL")).toHaveCount(0);

  await page.keyboard.press("Control+Shift+Z");
  await expect(panes(page)).toHaveCount(1);
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
  await page.keyboard.press("Control+Shift+Z");
  await expect(panes(page)).toHaveCount(2);
  await expect(panes(page).nth(1).locator(".xterm-helper-textarea")).toBeFocused();

  await page.keyboard.press("Control+Shift+Z");
  await expect(page.getByText("No closed pane to reopen")).toBeVisible();
  await expect(panes(page)).toHaveCount(2);
  expect(await page.evaluate(() => window.__mockPty.writes)).toEqual([]);
});

test("a reopened terminal shows its old output and is not stuck in a full-screen program", async ({ page }) => {
  await start(page);
  await addTerminal(page);
  await page.evaluate(() => { window.__mockPty.recorded = "$ make\r\nold output\r\n\x1b[?1049h\x1b[?25l\x1b[Hinside vim"; });
  await closeFocusedPane(page);
  await expect(closedToast(page, "SHELL")).toContainText("Its output is kept. Reopen starts a new shell.");

  await page.keyboard.press("Control+Shift+Z");
  await expect(panes(page)).toHaveCount(2);
  await expect.poll(async () => (await commandLines(page)).length).toBe(3);
  await page.evaluate(() => window.__mockPty.emit("new shell $ "));
  const screen = panes(page).nth(1).locator(".xterm-accessibility-tree, .xterm-rows").first();
  await expect(screen).toContainText("old output");
  await expect(screen).toContainText("new shell $");
  await expect(screen).not.toContainText("inside vim");
});

test("a pane reopened behind a fullscreen one is shown", async ({ page }) => {
  await start(page);
  await addTerminal(page);
  await closeFocusedPane(page);
  await page.keyboard.press("Control+Shift+M");
  await page.keyboard.press("Control+Shift+Z");
  await expect(panes(page)).toHaveCount(2);
  await expect(panes(page).nth(1)).toBeVisible();
  await expect(panes(page).nth(1).locator(".xterm-helper-textarea")).toBeFocused();
});
